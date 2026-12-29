import logging
import os
import re
import ssl
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker

from app.config import DATABASE_URL

_db_logger = logging.getLogger("lokvani.db")
_SAFE_SQL_IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,62}$")


def _safe_sql_ident(name: str) -> str:
    if not _SAFE_SQL_IDENT_RE.fullmatch(name):
        raise ValueError(f"Unsafe SQL identifier rejected: {name!r}")
    return name


def _pg8000_url_and_args(raw_url: str) -> tuple[str, dict]:
    parsed = urlparse(raw_url)
    # pg8000 rejects libpq query parameters like sslmode/channel_binding in the URL.
    filtered_query = [
        (k, v) for k, v in parse_qsl(parsed.query) if k.lower() not in {"sslmode", "channel_binding"}
    ]
    clean_url = urlunparse(parsed._replace(query=urlencode(filtered_query)))
    host = (parsed.hostname or "").lower()
    connect_args: dict = {"timeout": 10}
    if host not in {"localhost", "127.0.0.1", "::1"}:
        connect_args["ssl_context"] = ssl.create_default_context()
    return clean_url, connect_args


is_sqlite = DATABASE_URL.startswith("sqlite")
if is_sqlite:
    engine = create_engine(
        DATABASE_URL,
        connect_args={"check_same_thread": False, "timeout": 15},
        pool_pre_ping=True,
    )

    @event.listens_for(engine, "connect")
    def _configure_sqlite_pragmas(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA synchronous=NORMAL")
        cursor.execute("PRAGMA busy_timeout=5000")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()
else:
    effective_url = DATABASE_URL
    pg_connect_args: dict = {}
    if DATABASE_URL.startswith("postgresql+pg8000://"):
        effective_url, pg_connect_args = _pg8000_url_and_args(DATABASE_URL)
    elif DATABASE_URL.startswith("postgresql+psycopg2://"):
        pg_connect_args = {"connect_timeout": 10}

    engine = create_engine(
        effective_url,
        connect_args=pg_connect_args,
        pool_size=int(os.getenv("DB_POOL_SIZE", "10")),
        max_overflow=int(os.getenv("DB_MAX_OVERFLOW", "20")),
        pool_timeout=int(os.getenv("DB_POOL_TIMEOUT", "30")),
        pool_recycle=int(os.getenv("DB_POOL_RECYCLE", "300")),
        pool_pre_ping=True,
    )

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _redacted_db_target() -> str:
    if is_sqlite:
        return "sqlite"
    parsed = urlparse(DATABASE_URL)
    host = parsed.hostname or "<unknown-host>"
    port = f":{parsed.port}" if parsed.port else ""
    db_name = parsed.path.lstrip("/") or "<default>"
    return f"{parsed.scheme}://{host}{port}/{db_name}"


def _ensure_schema_columns() -> None:
    """Safely backfill newly added clustering columns/indexes on pre-existing DBs."""
    inspector = inspect(engine)
    table_columns: dict[str, tuple[tuple[str, str], ...]] = {
        "grievances": (
            ("root_incident_id", "INTEGER"),
            ("category_id", "VARCHAR(32)"),
            ("department_id", "VARCHAR(32)"),
            ("policy_version_applied", "INTEGER"),
            ("missing_fields_json", "JSON"),
            ("invalid_fields_json", "JSON"),
            ("custom_fields_json", "JSON"),
            ("sla_deadline", "TIMESTAMP"),
            ("taluka", "VARCHAR(120)"),
            ("identity_protected", "BOOLEAN NOT NULL DEFAULT FALSE"),
            ("human_review_required", "BOOLEAN NOT NULL DEFAULT FALSE"),
            ("evidence_mode", "VARCHAR(40) NOT NULL DEFAULT 'default'"),
            ("escalation_hours", "VARCHAR(32) NOT NULL DEFAULT '24|12'"),
            ("policy_escalation_level", "INTEGER NOT NULL DEFAULT 0"),
            ("escalation_timer_due_at", "TIMESTAMP"),
            ("escalation_triggers_json", "JSON"),
            ("overdue_flagged", "BOOLEAN NOT NULL DEFAULT FALSE"),
            ("escalation_level", "INTEGER NOT NULL DEFAULT 1"),
            ("owner_role", "VARCHAR(40) NOT NULL DEFAULT 'DUTY_OFFICER'"),
            ("current_owner_name", "VARCHAR(160)"),
            ("current_owner_email", "VARCHAR(180)"),
            ("original_created_at", "TIMESTAMP"),
            ("current_sla_deadline", "TIMESTAMP"),
            ("human_intervention_required", "BOOLEAN NOT NULL DEFAULT FALSE"),
            ("reopen_count", "INTEGER NOT NULL DEFAULT 0"),
            ("client_request_id", "VARCHAR(80)"),
            ("citizen_reply_status", "VARCHAR(40) NOT NULL DEFAULT 'NONE'"),
            ("awaiting_reply_since", "TIMESTAMP"),
            ("reminder_count", "INTEGER NOT NULL DEFAULT 0"),
            ("before_photo_url", "VARCHAR(500)"),
            ("before_photo_sha256", "VARCHAR(64)"),
            ("before_photo_phash", "VARCHAR(64)"),
            ("before_photo_bytes", "BYTEA" if "postgresql" in DATABASE_URL else "BLOB"),
            ("before_photo_mime", "VARCHAR(64)"),
            ("before_photo_filename", "VARCHAR(220)"),
            ("before_photo_lat", "FLOAT"),
            ("before_photo_lng", "FLOAT"),
            ("before_photo_timestamp", "TIMESTAMP"),
        ),
        "category_policy_rules": (
            ("subcategory", "VARCHAR(220)"),
            ("default_assignee", "VARCHAR(220)"),
            ("default_priority", "VARCHAR(40)"),
            ("auto_resolution_allowed", "BOOLEAN NOT NULL DEFAULT TRUE"),
            ("policy_note", "TEXT"),
            ("evidence_mode", "VARCHAR(40) NOT NULL DEFAULT 'default'"),
            ("supervisor_escalation_hours", "INTEGER NOT NULL DEFAULT 24"),
            ("senior_escalation_hours", "INTEGER NOT NULL DEFAULT 12"),
        ),
        "root_incidents": (
            ("incident_code", "VARCHAR(32)"),
            ("linked_count", "INTEGER NOT NULL DEFAULT 1"),
            ("work_order_id", "VARCHAR(40)"),
            ("category", "VARCHAR(100)"),
            ("ward", "VARCHAR(180)"),
            ("latitude", "FLOAT"),
            ("longitude", "FLOAT"),
        ),
        "incident_memberships": (
            ("semantic_score", "FLOAT"),
            ("distance_km", "FLOAT"),
            ("hours_apart", "FLOAT"),
            ("geo_match_mode", "VARCHAR(30)"),
        ),
        "grievance_triage": (
            ("assigned_officer_name", "VARCHAR(160)"),
            ("assigned_officer_role", "VARCHAR(160)"),
        ),
        "escalation_history": (
            ("notification_logged", "BOOLEAN NOT NULL DEFAULT TRUE"),
        ),
        "mock_grievance_history": (
            ("grievance_id", "VARCHAR(32)"),
            ("complaint_text", "TEXT"),
            ("category_id", "VARCHAR(32)"),
            ("subcategory", "VARCHAR(220)"),
            ("department_id", "VARCHAR(32)"),
            ("broad_location_taluka", "VARCHAR(120)"),
            ("broad_location_locality", "VARCHAR(180)"),
            ("submission_date", "DATE"),
            ("resolution_date", "DATE"),
            ("status", "VARCHAR(60)"),
            ("resolution_text", "TEXT"),
            ("citizen_feedback", "VARCHAR(120)"),
            ("priority", "VARCHAR(40)"),
            ("sla_days", "INTEGER"),
            ("sensitive", "BOOLEAN"),
            ("identity_hiding", "BOOLEAN"),
            ("resolution_actor", "VARCHAR(80)"),
            ("ai_auto_closed", "BOOLEAN"),
            ("data_origin", "VARCHAR(60)"),
        ),
    }
    with engine.begin() as conn:
        for table_name, required_cols in table_columns.items():
            safe_table = _safe_sql_ident(table_name)
            if not inspector.has_table(safe_table):
                continue
            existing = {col["name"] for col in inspector.get_columns(safe_table)}
            for col_name, col_ddl in required_cols:
                safe_col = _safe_sql_ident(col_name)
                if safe_col not in existing:
                    conn.execute(text(f"ALTER TABLE {safe_table} ADD COLUMN {safe_col} {col_ddl}"))
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_grievance_triage_assigned_authority_id "
                "ON grievance_triage (assigned_authority_id)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_grievance_triage_sla_due_at "
                "ON grievance_triage (sla_due_at)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_grievances_root_incident_id "
                "ON grievances (root_incident_id)"
            )
        )
        conn.execute(
            text(
                "CREATE UNIQUE INDEX IF NOT EXISTS ix_root_incidents_incident_code "
                "ON root_incidents (incident_code)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_root_incidents_work_order_id "
                "ON root_incidents (work_order_id)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_escalation_alerts_lookup "
                "ON escalation_alerts (grievance_id, alert_type, acknowledged_at)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_agent_action_logs_grievance_tool "
                "ON agent_action_logs (grievance_id, tool_name, created_at)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_notification_logs_grievance_channel "
                "ON notification_logs (grievance_id, channel, created_at)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_webhook_deliveries_event_status "
                "ON webhook_deliveries (event_type, status, created_at)"
            )
        )
        for table_name, index_name, cols, unique in (
            ("grievances", "ix_grievances_user_created", ("user_id", "created_at"), False),
            ("grievances", "ix_grievances_dept_status_created", ("department_id", "status", "created_at"), False),
            ("grievance_triage", "ix_grievance_triage_auth_resolved", ("assigned_authority_id", "resolved_at"), False),
            ("grievance_tasks", "ix_grievance_tasks_dept_status", ("owner_department_id", "status"), False),
            ("escalation_alerts", "ix_escalation_alerts_auth_ack_created", ("authority_id", "acknowledged_at", "created_at"), False),
            ("grievances", "ix_grievances_status_created", ("status", "created_at"), False),
            ("root_incidents", "ix_root_incidents_status_updated", ("status", "updated_at"), False),
            ("grievance_events", "ix_grievance_events_incident_created", ("root_incident_id", "created_at"), False),
            ("mock_grievance_history", "ix_mock_grievance_history_grievance_id", ("grievance_id",), True),
            ("mock_grievance_history", "ix_mock_grievance_history_dept_status", ("department_id", "status"), False),
            ("mock_grievance_history", "ix_mock_grievance_history_sub_date", ("submission_date",), False),
            ("ai_audit_logs", "ix_ai_audit_logs_grievance_created", ("grievance_id", "created_at"), False),
            ("ai_audit_logs", "ix_ai_audit_logs_tier_created", ("policy_tier", "created_at"), False),
            ("grievances", "ix_grievances_category_id", ("category_id",), False),
            ("grievances", "ix_grievances_department_id", ("department_id",), False),
            ("grievances", "ix_grievances_escalation_level", ("escalation_level", "human_intervention_required"), False),
            ("grievances", "ix_grievances_client_request_id", ("client_request_id",), True),
            ("grievances", "ix_grievances_citizen_reply_status", ("citizen_reply_status", "awaiting_reply_since"), False),
            ("grievances", "ix_grievances_taluka", ("taluka",), False),
            ("grievances", "ix_grievances_escalation_due", ("escalation_timer_due_at",), False),
            ("policy_versions", "ix_policy_versions_version_status", ("version", "status"), False),
            ("category_policy_rules", "ix_category_policy_rules_dept", ("department_id",), False),
            ("repair_verifications", "ix_repair_verifications_grievance_created", ("grievance_id", "created_at"), False),
            ("repair_verifications", "ix_repair_verifications_after_sha256", ("after_sha256",), False),
            ("repair_verifications", "ix_repair_verifications_verdict_decision", ("verdict", "human_decision"), False),
            ("policy_local_rules", "ix_policy_local_rules_cat_taluka", ("category_id", "taluka"), True),
            ("grievance_tasks", "ix_grievance_tasks_grievance_status", ("grievance_id", "status"), False),
            ("task_transfer_history", "ix_task_transfer_history_task_time", ("task_id", "transferred_at"), False),
            ("task_transfer_history", "ix_task_transfer_history_grievance_time", ("grievance_id", "transferred_at"), False),
            ("hotspot_inspections", "ix_hotspot_inspections_locality", ("locality", "status"), False),
            ("hotspot_reviews", "ix_hotspot_reviews_decision_at", ("decision", "reviewed_at"), False),
            ("escalation_history", "ix_escalation_history_trigger_key", ("trigger_key",), True),
            ("escalation_history", "ix_escalation_history_grievance", ("grievance_id", "triggered_at"), False),
            ("email_otp_challenges", "ix_email_otp_email_purpose_created", ("email", "purpose", "created_at"), False),
            ("email_otp_challenges", "ix_email_otp_verif_token_hash", ("verification_token_hash",), False),
        ):
            safe_table = _safe_sql_ident(table_name)
            safe_index = _safe_sql_ident(index_name)
            safe_cols = [_safe_sql_ident(col) for col in cols]
            if not inspector.has_table(safe_table):
                continue
            refreshed_cols = {col["name"] for col in inspect(conn).get_columns(safe_table)}
            if all(col in refreshed_cols for col in safe_cols):
                kw = "UNIQUE INDEX" if unique else "INDEX"
                conn.execute(text(f"CREATE {kw} IF NOT EXISTS {safe_index} ON {safe_table} ({', '.join(safe_cols)})"))
        if inspector.has_table("grievances"):
            g_cols = {col["name"] for col in inspect(conn).get_columns("grievances")}
            if "created_at" in g_cols and "original_created_at" in g_cols:
                conn.execute(
                    text(
                        "UPDATE grievances SET original_created_at = created_at "
                        "WHERE original_created_at IS NULL"
                    )
                )


def initialize_database():
    # Import model definitions before asking SQLAlchemy to create their tables.
    from app.db import models  # noqa: F401

    try:
        Base.metadata.create_all(bind=engine)
        _ensure_schema_columns()
    except Exception as exc:
        _db_logger.error(
            "Database initialization failed for %s (%s): %s",
            _redacted_db_target(),
            type(exc).__name__,
            exc,
        )
        raise
