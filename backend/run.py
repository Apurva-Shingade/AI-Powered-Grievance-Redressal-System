"""Launch LokVani AI FastAPI server via Python module execution (avoids blocked uvicorn.exe shims)."""

import os
from pathlib import Path
import socket
import sys
from urllib.parse import urlparse

from dotenv import load_dotenv
import uvicorn

BACKEND_DIR = Path(__file__).resolve().parent
os.chdir(BACKEND_DIR)
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def _ensure_local_database_reachable() -> None:
    """Fall back cleanly to local SQLite during local `run.py` launch if remote Postgres is unreachable."""
    is_cloud = bool(os.getenv("RENDER")) or os.getenv("APP_ENV", "").strip().lower() in {
        "production",
        "staging",
    }
    if is_cloud or os.getenv("REQUIRE_REMOTE_DB", "").strip().lower() in {"1", "true", "yes"}:
        return

    raw_url = os.getenv("DATABASE_URL", "").strip()
    if not raw_url.lower().startswith(("postgres://", "postgresql://", "postgresql+")):
        return

    parsed = urlparse(raw_url)
    host = parsed.hostname
    if not host or host.lower() in {"localhost", "127.0.0.1", "::1"}:
        return

    port = parsed.port or 5432
    try:
        with socket.create_connection((host, port), timeout=2.5):
            return
    except OSError as exc:
        fallback_path = (BACKEND_DIR / "grievance.db").as_posix()
        os.environ["DATABASE_URL"] = f"sqlite:///{fallback_path}"
        print(
            f"[LokVani run.py] Warning: Remote Postgres host '{host}:{port}' is unreachable locally "
            f"({type(exc).__name__}: {exc}). Falling back to local SQLite '{fallback_path}'. "
            "Set REQUIRE_REMOTE_DB=1 to abort on remote DB errors instead.",
            file=sys.stderr,
        )


def _ensure_port_available(host: str, port: int) -> None:
    """Fail fast if host:port is already bound (prevents hanging reloader processes)."""
    family = socket.AF_INET6 if ":" in host else socket.AF_INET
    bind_host = host or "127.0.0.1"
    try:
        with socket.socket(family, socket.SOCK_STREAM) as probe:
            probe.bind((bind_host, port))
    except OSError as exc:
        print(
            f"[LokVani run.py] Error: {bind_host}:{port} is already in use ({exc}). "
            f"Stop the existing process holding port {port} or set PORT to another port before retrying.",
            file=sys.stderr,
        )
        raise SystemExit(1) from exc


if __name__ == "__main__":
    load_dotenv(BACKEND_DIR / ".env")
    _ensure_local_database_reachable()
    host = os.getenv("HOST", "127.0.0.1")
    port = int(os.getenv("PORT", "8000"))
    _ensure_port_available(host, port)
    uvicorn.run(
        "app.main:app",
        host=host,
        port=port,
        reload=os.getenv("UVICORN_RELOAD", "1") == "1",
    )
