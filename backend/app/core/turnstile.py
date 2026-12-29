"""Cloudflare Turnstile server-side verification helper (env-gated for local dev/tests)."""

from __future__ import annotations

import logging
from typing import Optional

from fastapi import HTTPException, Request, status
import httpx

from app import config
from app.core.resilience import _resolve_client_ip

_turnstile_logger = logging.getLogger("lokvani.turnstile")


def verify_turnstile_token(
    token: Optional[str],
    *,
    request: Optional[Request] = None,
    remote_ip: Optional[str] = None,
    required: Optional[bool] = None,
) -> None:
    """Validate a Cloudflare Turnstile token when Turnstile enforcement is enabled."""
    is_required = config.REQUIRE_TURNSTILE if required is None else bool(required)
    secret = config.TURNSTILE_SECRET_KEY.strip()
    if not is_required or not secret:
        return

    candidate = (token or "").strip()
    if not candidate and request is not None:
        candidate = (request.headers.get("x-turnstile-token") or "").strip()

    if not candidate or len(candidate) > 4096:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bot verification failed. Please complete the Cloudflare security challenge.",
        )

    client_ip = remote_ip
    if not client_ip and request is not None:
        client_ip = _resolve_client_ip(request)

    form_data = {
        "secret": secret,
        "response": candidate,
    }
    if client_ip and client_ip != "unknown":
        form_data["remoteip"] = client_ip

    try:
        res = httpx.post(config.TURNSTILE_VERIFY_URL, data=form_data, timeout=4.0)
        res.raise_for_status()
        body = res.json()
    except Exception as exc:
        _turnstile_logger.warning("Turnstile verification request failed: %s", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Security challenge verification is temporarily unavailable. Please retry.",
        ) from exc

    if not isinstance(body, dict) or not body.get("success"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bot verification failed. Please complete the Cloudflare security challenge.",
        )
