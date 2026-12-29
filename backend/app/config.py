import logging
import os
from pathlib import Path
from secrets import token_urlsafe

from dotenv import load_dotenv


BACKEND_DIR = Path(__file__).resolve().parents[1]
load_dotenv(BACKEND_DIR / ".env")

_config_logger = logging.getLogger("lokvani.config")


def _env_bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _env_int(name: str, default: int, minimum: int) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        return max(minimum, int(raw))
    except ValueError:
        return default


def _env_float(name: str, default: float, minimum: float) -> float:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        return max(minimum, float(raw))
    except ValueError:
        return default


DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
if not DATABASE_URL:
    DATABASE_URL = f"sqlite:///{(BACKEND_DIR / 'igrs.db').as_posix()}"
elif DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = "postgresql+psycopg2://" + DATABASE_URL.removeprefix("postgres://")
elif DATABASE_URL.startswith("postgresql://"):
    # SQLAlchemy 2.1 defaults bare postgresql:// to psycopg (v3), while psycopg2-binary is installed.
    DATABASE_URL = "postgresql+psycopg2://" + DATABASE_URL.removeprefix("postgresql://")

_raw_jwt_secret = os.getenv("JWT_SECRET", "").strip()
if not _raw_jwt_secret:
    _config_logger.warning(
        "JWT_SECRET is not set; using an ephemeral per-process secret (tokens will invalidate on restart or across workers)."
    )
JWT_SECRET = _raw_jwt_secret or token_urlsafe(48)
JWT_ALGORITHM = os.getenv("JWT_ALGORITHM", "HS256")
ACCESS_TOKEN_EXPIRE_MINUTES = _env_int("ACCESS_TOKEN_EXPIRE_MINUTES", 1440, 5)

_configured_origins = os.getenv("CORS_ORIGINS", "").strip()
_frontend_url = os.getenv("FRONTEND_URL", "").strip().rstrip("/")
_raw_origins = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    *(
        [origin.strip().rstrip("/") for origin in _configured_origins.split(",") if origin.strip()]
        if _configured_origins
        else []
    ),
    *([_frontend_url] if _frontend_url else []),
]
ALLOWED_ORIGINS = list(dict.fromkeys(origin for origin in _raw_origins if origin))
ALLOWED_ORIGIN_REGEX = (
    os.getenv("CORS_ORIGIN_REGEX", r"https://.*\.vercel\.app").strip() or r"https://.*\.vercel\.app"
)

RATE_LIMIT_ENABLED = _env_bool("RATE_LIMIT_ENABLED", True)
RATE_LIMIT_SCALE = _env_float("RATE_LIMIT_SCALE", 1.0, 0.1)
TRUST_PROXY_HEADERS = _env_bool("TRUST_PROXY_HEADERS", False)
TRUSTED_PROXY_IPS = {
    ip.strip()
    for ip in os.getenv("TRUSTED_PROXY_IPS", "127.0.0.1,::1").split(",")
    if ip.strip()
}
MAX_REQUEST_BODY_BYTES = _env_int("MAX_REQUEST_BODY_BYTES", 1_048_576, 16_384)
EXPOSE_API_DOCS = _env_bool("EXPOSE_API_DOCS", True)

# Multi-factor duplicate incident clustering thresholds
TIME_WINDOW_HOURS = _env_float("TIME_WINDOW_HOURS", 72.0, 1.0)
GEO_RADIUS_KM = _env_float("GEO_RADIUS_KM", 1.0, 0.01)
SIMILARITY_THRESHOLD = min(1.0, _env_float("SIMILARITY_THRESHOLD", 0.80, 0.0))

# Proactive SLA breach prediction & recurrence detection thresholds
SLA_ALERT_THRESHOLD = min(1.0, _env_float("SLA_ALERT_THRESHOLD", 0.75, 0.05))
RECURRENCE_THRESHOLD = _env_int("RECURRENCE_THRESHOLD", 3, 2)
RECURRENCE_WINDOW_DAYS = _env_int("RECURRENCE_WINDOW_DAYS", 30, 1)
PROACTIVE_SLA_AUTO_EVALUATE = _env_bool("PROACTIVE_SLA_AUTO_EVALUATE", True)

# Autonomous tool execution, external webhook relay & simulated notifications
WEBHOOK_URL = (
    os.getenv("WEBHOOK_URL", "").strip()
    or os.getenv("DISPATCH_WEBHOOK_URL", "").strip()
)
WEBHOOK_SECRET = (
    os.getenv("WEBHOOK_SECRET", "").strip()
    or os.getenv("DISPATCH_WEBHOOK_SECRET", "").strip()
)
WEBHOOK_TIMEOUT_SECONDS = min(
    5.0,
    _env_float(
        "WEBHOOK_TIMEOUT_SECONDS",
        _env_float("DISPATCH_WEBHOOK_TIMEOUT_SECONDS", 5.0, 0.5),
        0.5,
    ),
)
SIMULATE_NOTIFICATIONS = _env_bool("SIMULATE_NOTIFICATIONS", True)

# LLM & Langfuse public observability configuration
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
LANGFUSE_HOST = (
    os.getenv("LANGFUSE_HOST", "").strip()
    or os.getenv("LANGFUSE_BASE_URL", "").strip()
    or "https://cloud.langfuse.com"
)
LANGFUSE_MAKE_TRACES_PUBLIC = _env_bool("LANGFUSE_MAKE_TRACES_PUBLIC", False)

# HackFusion 4.0 Live Policy Update Lab snapshots directory (read-only)
POLICY_UPDATES_DIR = Path(
    os.getenv("POLICY_UPDATES_DIR", "").strip()
    or (BACKEND_DIR.parent / "HackFusion_Policy_Updates")
)
DEFAULT_ESCALATION_HOURS = "24|12"

