import logging
import os
import ssl
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from sqlalchemy import create_engine, event, text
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


def initialize_database():
    # Import model definitions before asking SQLAlchemy to create their tables.
    from app.db import models  # noqa: F401

    try:
        Base.metadata.create_all(bind=engine)
        # Ensure query-path indexes exist even on previously initialized DBs.
        with engine.begin() as conn:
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
    except Exception as exc:
        _db_logger.error(
            "Database initialization failed for %s (%s): %s",
            _redacted_db_target(),
            type(exc).__name__,
            exc,
        )
        raise
