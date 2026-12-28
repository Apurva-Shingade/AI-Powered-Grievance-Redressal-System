import logging
import os
import ssl
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker

from app.config import DATABASE_URL

_db_logger = logging.getLogger("lokvani.db")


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
        pool_recycle=int(os.getenv("DB_POOL_RECYCLE", "1800")),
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
        "grievances": (("root_incident_id", "INTEGER"),),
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
            if not inspector.has_table(table_name):
                continue
            existing = {col["name"] for col in inspector.get_columns(table_name)}
            for col_name, col_ddl in required_cols:
                if col_name not in existing:
                    conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_ddl}"))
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
        conn.execute(
            text(
                "CREATE UNIQUE INDEX IF NOT EXISTS ix_mock_grievance_history_grievance_id "
                "ON mock_grievance_history (grievance_id)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_ai_audit_logs_grievance_created "
                "ON ai_audit_logs (grievance_id, created_at)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_ai_audit_logs_tier_created "
                "ON ai_audit_logs (policy_tier, created_at)"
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
