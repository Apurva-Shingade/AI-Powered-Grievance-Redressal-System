from contextlib import asynccontextmanager
import asyncio
import json
import logging
import re
import threading
import time

from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from starlette.middleware.gzip import GZipMiddleware
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.auth.routes import router as auth_router
from app.config import (
    ALLOWED_ORIGINS,
    ALLOWED_ORIGIN_REGEX,
    EXPOSE_API_DOCS,
    MAX_REQUEST_BODY_BYTES,
)
from app.core.monitoring import capture_backend_exception, init_error_monitoring
from app.core.resilience import (
    analytics_bulkhead,
    app_cache,
    external_ai_bulkhead,
    get_circuit_breaker_snapshots,
)
from app.db.connection import SessionLocal, initialize_database
from app.routes import actions, ai_router, analytics, authorities, escalations, followups, grievance, hotspots, incidents, intake, observability, policy, sla, tasks, verification
from app.services.agent_tools import seed_department_assignees_if_empty
from app.services.analytics_service import load_forecast_models
from app.services.authority_service import (
    seed_configured_admins,
    seed_default_authorities,
    seed_demo_grievances_if_empty,
    seed_department_directory_if_empty,
)
from app.services.case_memory_service import case_memory_status, rebuild_case_index
from app.services.incident_service import sync_missing_root_incidents
from app.services.live_policy_manager import seed_policy_catalog_if_empty
from app.services.policy_gate import close_policy_gate, configure_policy_gate, policy_gate_status
from app.services.sla_predictor import seed_mock_grievance_history_if_empty
from app.services.webhook_service import run_sla_worker

_app_logger = logging.getLogger("lokvani.api")

_SECRET_LOG_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"(Bearer\s+)[A-Za-z0-9\-_=]+\.[A-Za-z0-9\-_=]+\.[A-Za-z0-9\-_=]+", re.IGNORECASE), r"\1[REDACTED_JWT]"),
    (re.compile(r"(postgres(?:ql)?(?:\+\w+)?://[^:/\s@]+:)([^@\s]+)(@)", re.IGNORECASE), r"\1[REDACTED]\3"),
    (re.compile(r"\bAIza[0-9A-Za-z_\-]{20,}\b"), "[REDACTED_GEMINI_KEY]"),
    (re.compile(r"\b(?:sk|pk)-lf-[0-9A-Za-z_\-]{12,}\b"), "[REDACTED_LANGFUSE_KEY]"),
    (re.compile(r'("?(?:password|current_password|new_password|otp_code|jwt_secret|secret)"?\s*[:=]\s*"?)([^"\s,}]+)', re.IGNORECASE), r"\1[REDACTED]"),
)


class _SensitiveDataLogFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        try:
            rendered = record.getMessage()
            redacted = rendered
            for pattern, repl in _SECRET_LOG_PATTERNS:
                redacted = pattern.sub(repl, redacted)
            if redacted != rendered:
                record.msg = redacted
                record.args = ()
        except Exception:
            pass
        return True


def _install_secret_log_filter() -> None:
    log_filter = _SensitiveDataLogFilter()
    for logger_name in ("", "lokvani.api", "lokvani.auth", "lokvani.db", "lokvani.turnstile", "uvicorn.error", "uvicorn.access"):
        target_logger = logging.getLogger(logger_name)
        if not any(isinstance(existing, _SensitiveDataLogFilter) for existing in target_logger.filters):
            target_logger.addFilter(log_filter)


_install_secret_log_filter()
init_error_monitoring()
_DOCS_PATHS = {"/docs", "/docs/oauth2-redirect", "/redoc", "/openapi.json"}
_NO_STORE_PREFIXES = (
    "/auth/",
    "/grievance",
    "/grievances",
    "/api/grievances",
    "/api/followups",
    "/api/verifications",
    "/api/tasks",
    "/api/hotspots",
    "/api/escalations",
    "/incidents",
    "/policy/",
    "/api/policy",
    "/api/sla",
    "/api/actions",
    "/api/observability",
)
_JSON_NUL_ESCAPE_RE = re.compile(rb"(?<!\\)(?:\\\\)*\\u0000", re.IGNORECASE)


def _warm_case_memory_in_background() -> None:
    """Populate ChromaDB vector index outside blocking startup so `/healthz` responds quickly."""
    try:
        memory_state = case_memory_status()
        if memory_state["ready"] and memory_state["indexed_cases"] == 0:
            with SessionLocal() as bg_db:
                rebuild_case_index(bg_db)
    except Exception:
        _app_logger.exception("background_case_memory_warmup_failed")


@asynccontextmanager
async def lifespan(app: FastAPI):
    initialize_database()
    with SessionLocal() as db:
        seed_default_authorities(db)
        seed_department_directory_if_empty(db)
        seed_configured_admins(db)
        seed_demo_grievances_if_empty(db)
        seed_mock_grievance_history_if_empty(db)
        seed_department_assignees_if_empty(db)
        seed_policy_catalog_if_empty(db)
        sync_missing_root_incidents(db)
    threading.Thread(
        target=_warm_case_memory_in_background,
        name="lokvani-chroma-warmup",
        daemon=True,
    ).start()
    configure_policy_gate()
    load_forecast_models()
    stop_event = asyncio.Event()
    worker = asyncio.create_task(run_sla_worker(SessionLocal, stop_event))
    try:
        yield
    finally:
        stop_event.set()
        await worker
        close_policy_gate()
        external_ai_bulkhead.shutdown()
        analytics_bulkhead.shutdown()


class SecurityAndHardeningMiddleware:
    """Enforces body-size caps, NUL-byte rejection, response timing, and security headers."""

    def __init__(self, app: ASGIApp, max_body_bytes: int = MAX_REQUEST_BODY_BYTES) -> None:
        self.app = app
        self.max_body_bytes = max_body_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        headers = {k.lower(): v for k, v in scope.get("headers", [])}
        content_type = headers.get(b"content-type", b"").decode("latin-1").lower()
        is_binary_photo_upload = (
            "multipart/form-data" in content_type
            and (
                path.endswith("/verify-repair")
                or path.endswith("/submit-with-photo")
                or path.endswith("/grievances/with-photo")
            )
        )
        is_grievance_photo_json = (
            path == "/grievances"
            and self.max_body_bytes >= 1_048_576
            and "application/json" in content_type
        )
        effective_max_bytes = (
            max(self.max_body_bytes, 12 * 1024 * 1024)
            if (is_binary_photo_upload or is_grievance_photo_json)
            else self.max_body_bytes
        )
        content_length_raw = headers.get(b"content-length")
        if content_length_raw is not None:
            try:
                if int(content_length_raw.decode("ascii")) > effective_max_bytes:
                    await self._send_json(send, 413, "Request payload exceeds maximum allowed size.")
                    return
            except ValueError:
                await self._send_json(send, 400, "Invalid Content-Length header.")
                return

        started = time.perf_counter()
        next_receive = receive
        method = scope.get("method", "GET").upper()
        if method in {"POST", "PUT", "PATCH"}:
            chunks: list[bytes] = []
            bytes_seen = 0
            while True:
                message = await receive()
                if message["type"] != "http.request":
                    break
                chunk = message.get("body", b"")
                bytes_seen += len(chunk)
                if bytes_seen > effective_max_bytes:
                    await self._send_json(send, 413, "Request payload exceeds maximum allowed size.")
                    return
                if not is_binary_photo_upload and (
                    b"\x00" in chunk or _JSON_NUL_ESCAPE_RE.search(chunk)
                ):
                    await self._send_json(send, 400, "Request body contains invalid NUL bytes.")
                    return
                chunks.append(chunk)
                if not message.get("more_body", False):
                    break

            full_body = b"".join(chunks)
            if not is_binary_photo_upload and _JSON_NUL_ESCAPE_RE.search(full_body):
                await self._send_json(send, 400, "Request body contains invalid NUL bytes.")
                return
            consumed = False

            async def replay_receive() -> Message:
                nonlocal consumed
                if not consumed:
                    consumed = True
                    return {"type": "http.request", "body": full_body, "more_body": False}
                return await receive()

            next_receive = replay_receive

        async def hardened_send(message: Message) -> None:
            if message["type"] == "http.response.start":
                elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
                raw_headers = list(message.get("headers", []))
                existing = {k.lower() for k, _ in raw_headers}
                defaults = [
                    (b"x-content-type-options", b"nosniff"),
                    (b"x-frame-options", b"DENY"),
                    (b"referrer-policy", b"strict-origin-when-cross-origin"),
                    (b"permissions-policy", b"camera=(), geolocation=(self), microphone=(self)"),
                    (b"x-process-time", f"{elapsed_ms}ms".encode("ascii")),
                    (b"x-process-time-ms", f"{elapsed_ms}".encode("ascii")),
                ]
                if path not in _DOCS_PATHS:
                    defaults.append(
                        (b"content-security-policy", b"default-src 'none'; frame-ancestors 'none'")
                    )
                if path == "/authorities" or any(path.startswith(prefix) for prefix in _NO_STORE_PREFIXES):
                    defaults.extend(
                        [
                            (b"cache-control", b"no-store, max-age=0"),
                            (b"pragma", b"no-cache"),
                        ]
                    )
                for key, val in defaults:
                    if key not in existing:
                        raw_headers.append((key, val))
                        existing.add(key)
                message["headers"] = raw_headers
            await send(message)

        await self.app(scope, next_receive, hardened_send)

    @staticmethod
    async def _send_json(send: Send, status_code: int, detail: str) -> None:
        payload = json.dumps({"detail": detail}).encode("utf-8")
        await send(
            {
                "type": "http.response.start",
                "status": status_code,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(payload)).encode("ascii")),
                    (b"x-content-type-options", b"nosniff"),
                    (b"x-frame-options", b"DENY"),
                ],
            }
        )
        await send({"type": "http.response.body", "body": payload})


app = FastAPI(
    title="LokVani AI — IGRS 2.0",
    description="Three-tier grievance triage and District Authority command APIs.",
    version="2.0.0",
    lifespan=lifespan,
    docs_url="/docs" if EXPOSE_API_DOCS else None,
    redoc_url="/redoc" if EXPOSE_API_DOCS else None,
    openapi_url="/openapi.json" if EXPOSE_API_DOCS else None,
)


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    _app_logger.exception("Unhandled API exception: %s", type(exc).__name__)
    capture_backend_exception(exc, request=request)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "Internal server error"},
    )


app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(SecurityAndHardeningMiddleware, max_body_bytes=MAX_REQUEST_BODY_BYTES)
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_origin_regex=ALLOWED_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Turnstile-Token", "X-Requested-With"],
    expose_headers=[
        "X-Total-Count",
        "X-RateLimit-Limit",
        "X-RateLimit-Remaining",
        "Retry-After",
        "X-Process-Time",
        "X-Process-Time-Ms",
    ],
)

app.include_router(auth_router)
app.include_router(grievance.router)
app.include_router(grievance.grievances_router)
app.include_router(incidents.router)
app.include_router(authorities.router)
app.include_router(analytics.router)
app.include_router(ai_router.router)
app.include_router(intake.router)
app.include_router(policy.router)
app.include_router(policy.api_router)
app.include_router(sla.router)
app.include_router(actions.router)
app.include_router(observability.router)
app.include_router(verification.router)
app.include_router(tasks.router)
app.include_router(hotspots.router)
app.include_router(escalations.router)
app.include_router(followups.router)


@app.get("/")
def root():
    return {"message": "LokVani AI IGRS 2.0 backend is running"}


@app.get("/health")
@app.get("/healthz")
def health():
    return {"status": "ok"}


@app.get("/health/ready")
@app.get("/readyz")
def health_ready():
    db_ok = True
    try:
        with SessionLocal() as db:
            db.execute(text("SELECT 1"))
    except Exception:
        db_ok = False

    chroma_state = case_memory_status()
    payload = {
        "status": "ready" if db_ok else "degraded",
        "database": "ok" if db_ok else "unavailable",
        "chromadb": "ok" if chroma_state.get("ready") else "degraded_sql_fallback",
        "chromadb_indexed_cases": chroma_state.get("indexed_cases", 0),
        "cache": app_cache.stats(),
        "bulkheads": {
            "external_ai": external_ai_bulkhead.snapshot(),
            "analytics": analytics_bulkhead.snapshot(),
        },
        "circuit_breakers": get_circuit_breaker_snapshots(),
        "policy_gate": {"ready": bool(policy_gate_status().get("ready"))},
    }
    if not db_ok:
        return JSONResponse(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, content=payload)
    return payload
