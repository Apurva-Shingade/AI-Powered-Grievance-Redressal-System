"""Env-gated Sentry error monitoring with strict PII & credential scrubbing."""

from __future__ import annotations

from datetime import datetime, timezone
import logging
import re
import threading
import traceback
from typing import Any, Optional
from urllib.parse import urlparse
import uuid

from fastapi import Request
import httpx

from app import config

_monitor_logger = logging.getLogger("lokvani.monitoring")
_SENSITIVE_FIELD_RE = re.compile(
    r"(password|passwd|secret|token|cookie|authorization|auth|credential|api_key|dsn|"
    r"email|phone|mobile|address|description|complaint|resolution_note|raw_body|custom_fields)",
    re.IGNORECASE,
)
_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b")
_PHONE_RE = re.compile(r"(?:\+?91[\s\-]?)?[6-9]\d{4}[\s\-]?\d{5}\b")
_BEARER_RE = re.compile(r"(Bearer\s+)[A-Za-z0-9\-_=]+\.[A-Za-z0-9\-_=]+\.[A-Za-z0-9\-_=]+", re.IGNORECASE)
_DB_CRED_RE = re.compile(r"(postgres(?:ql)?(?:\+\w+)?://[^:/\s@]+:)([^@\s]+)(@)", re.IGNORECASE)
_KEY_RE = re.compile(r"\b(?:AIza[0-9A-Za-z_\-]{20,}|(?:sk|pk)-lf-[0-9A-Za-z_\-]{12,})\b")

_SENTRY_INIT_DONE = False
_USE_SENTRY_SDK = False


def scrub_pii_text(value: str) -> str:
    cleaned = _BEARER_RE.sub(r"\1[REDACTED_JWT]", value)
    cleaned = _DB_CRED_RE.sub(r"\1[REDACTED]\3", cleaned)
    cleaned = _KEY_RE.sub("[REDACTED_API_KEY]", cleaned)
    cleaned = _EMAIL_RE.sub("[REDACTED_EMAIL]", cleaned)
    cleaned = _PHONE_RE.sub("[REDACTED_PHONE]", cleaned)
    return cleaned[:1000]


def scrub_pii_recursive(data: Any, *, depth: int = 0) -> Any:
    if depth > 6:
        return "[TRUNCATED]"
    if data is None or isinstance(data, (bool, int, float)):
        return data
    if isinstance(data, str):
        return scrub_pii_text(data)
    if isinstance(data, dict):
        sanitized: dict[str, Any] = {}
        for k, v in list(data.items())[:50]:
            key_str = str(k)
            if _SENSITIVE_FIELD_RE.search(key_str):
                sanitized[key_str] = "[REDACTED]"
            else:
                sanitized[key_str] = scrub_pii_recursive(v, depth=depth + 1)
        return sanitized
    if isinstance(data, (list, tuple, set)):
        return [scrub_pii_recursive(item, depth=depth + 1) for item in list(data)[:50]]
    return scrub_pii_text(str(data))


def _sentry_before_send(event: dict[str, Any], _hint: dict[str, Any] | None = None) -> dict[str, Any]:
    return scrub_pii_recursive(event)


def init_error_monitoring() -> bool:
    """Initialize optional Sentry SDK if SENTRY_DSN is set and sentry_sdk is installed."""
    global _SENTRY_INIT_DONE, _USE_SENTRY_SDK
    if _SENTRY_INIT_DONE:
        return bool(config.SENTRY_DSN)
    _SENTRY_INIT_DONE = True

    if not config.SENTRY_DSN:
        return False

    try:
        import sentry_sdk  # type: ignore

        sentry_sdk.init(
            dsn=config.SENTRY_DSN,
            environment=config.SENTRY_ENVIRONMENT,
            traces_sample_rate=config.SENTRY_TRACES_SAMPLE_RATE,
            send_default_pii=False,
            before_send=_sentry_before_send,
        )
        _USE_SENTRY_SDK = True
        _monitor_logger.info("Sentry SDK initialized cleanly with strict PII scrubbing.")
    except ImportError:
        _USE_SENTRY_SDK = False
        _monitor_logger.info("Sentry HTTP store reporter active with strict PII scrubbing.")
    return True


def _post_sentry_store_payload(dsn: str, payload: dict[str, Any]) -> None:
    try:
        parsed = urlparse(dsn)
        public_key = parsed.username or ""
        project_id = parsed.path.strip("/").split("/")[-1]
        if not parsed.scheme or not parsed.netloc or not public_key or not project_id:
            return
        store_url = f"{parsed.scheme}://{parsed.netloc}/api/{project_id}/store/"
        auth_header = (
            f"Sentry sentry_version=7, sentry_client=lokvani-monitor/1.0, sentry_key={public_key}"
        )
        httpx.post(
            store_url,
            json=payload,
            headers={"X-Sentry-Auth": auth_header, "Content-Type": "application/json"},
            timeout=3.0,
        )
    except Exception:
        # Error reporting failures must never crash application handlers.
        pass


def capture_backend_exception(
    exc: BaseException,
    *,
    request: Optional[Request] = None,
    extra: Optional[dict[str, Any]] = None,
) -> Optional[dict[str, Any]]:
    """Scrub and emit an unhandled exception event when SENTRY_DSN is configured (returns scrubbed payload for tests)."""
    req_context = {
        "method": request.method if request else None,
        "url": scrub_pii_text(str(request.url.path)) if request else None,
        "query_string": scrub_pii_text(str(request.url.query)) if request and request.url.query else None,
    }
    frames = [
        {
            "filename": frame.filename,
            "lineno": frame.lineno,
            "function": frame.name,
        }
        for frame in traceback.extract_tb(exc.__traceback__)
    ]
    raw_event: dict[str, Any] = {
        "event_id": uuid.uuid4().hex,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "platform": "python",
        "level": "error",
        "environment": config.SENTRY_ENVIRONMENT,
        "exception": {
            "values": [
                {
                    "type": type(exc).__name__,
                    "value": str(exc),
                    "stacktrace": {"frames": frames},
                }
            ]
        },
        "request": req_context,
        "extra": extra or {},
    }
    scrubbed = scrub_pii_recursive(raw_event)

    if not config.SENTRY_DSN:
        return scrubbed

    if _USE_SENTRY_SDK:
        try:
            import sentry_sdk  # type: ignore

            sentry_sdk.capture_exception(exc)
            return scrubbed
        except Exception:
            pass

    threading.Thread(
        target=_post_sentry_store_payload,
        args=(config.SENTRY_DSN, scrubbed),
        daemon=True,
    ).start()
    return scrubbed
