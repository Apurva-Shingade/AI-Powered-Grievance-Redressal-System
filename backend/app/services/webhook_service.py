import asyncio
import hashlib
import hmac
import json
import logging
import os
from datetime import datetime, timedelta
from urllib.parse import urlparse

from sqlalchemy import or_

from app.db import models


logger = logging.getLogger(__name__)
DEFAULT_WEBHOOK_TIMEOUT = 5.0
MAX_ATTEMPTS = 8


def _safe_webhook_url() -> str | None:
    value = os.getenv("DISPATCH_WEBHOOK_URL", "").strip()
    if not value:
        return None
    if not os.getenv("DISPATCH_WEBHOOK_SECRET", "").strip():
        logger.error("dispatch_webhook_secret_missing")
        return None
    parsed = urlparse(value)
    local_http = parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1", "::1"}
    if parsed.scheme != "https" and not local_http:
        logger.error("dispatch_webhook_not_https")
        return None
    return value


def enqueue_webhook(db, *, idempotency_key: str, event_type: str, payload: dict) -> None:
    if db.query(models.WebhookOutbox.id).filter_by(idempotency_key=idempotency_key).first():
        return
    db.add(models.WebhookOutbox(
        idempotency_key=idempotency_key[:100],
        event_type=event_type[:80],
        payload=payload,
        status="PENDING",
        next_attempt_at=datetime.utcnow(),
    ))


def _alert_event(db, grievance: models.Grievance, threshold_percent: float = 75.0) -> None:
    triage = grievance.triage
    due = triage.sla_due_at if triage else None
    if not due or grievance.status in {"Resolved", "RESOLVED"}:
        return
    start = triage.transferred_at or grievance.created_at
    duration = (due - start).total_seconds()
    if duration <= 0:
        return
    now = datetime.utcnow()
    threshold_time = start + timedelta(seconds=duration * threshold_percent / 100.0)
    if now < threshold_time:
        return
    due_key = due.isoformat(timespec="seconds")
    event_key = f"sla75-{grievance.id}-{hashlib.sha256(due_key.encode()).hexdigest()[:14]}"
    if db.query(models.SupervisorAlert.id).filter_by(event_key=event_key).first():
        return
    authority_id = triage.assigned_authority_id if triage else None
    alert = models.SupervisorAlert(
        event_key=event_key,
        grievance_id=grievance.id,
        authority_id=authority_id,
        alert_type="SLA_75_PERCENT",
        threshold_percent=threshold_percent,
    )
    db.add(alert)
    db.flush()
    payload = {
        "event": "SLA_PREBREACH",
        "ticket_id": f"GRV-{grievance.id:06d}",
        "grievance_id": grievance.id,
        "authority_id": authority_id,
        "category": grievance.category,
        "priority": grievance.priority,
        "threshold_percent": threshold_percent,
        "sla_due_at": due.isoformat() + "Z",
        "audit_url": f"/grievance/{grievance.id}/actions",
    }
    enqueue_webhook(db, idempotency_key=event_key, event_type="SLA_PREBREACH", payload=payload)


def scan_sla_prebreaches(db) -> int:
    rows = (
        db.query(models.Grievance)
        .join(models.GrievanceTriage, models.GrievanceTriage.grievance_id == models.Grievance.id)
        .filter(
            models.Grievance.status.notin_(["Resolved", "RESOLVED"]),
            models.GrievanceTriage.sla_due_at.is_not(None),
        )
        .all()
    )
    before = db.query(models.SupervisorAlert.id).count()
    for grievance in rows:
        _alert_event(db, grievance)
    db.commit()
    after = db.query(models.SupervisorAlert.id).count()
    return max(0, after - before)


def deliver_pending_webhooks(db) -> int:
    url = _safe_webhook_url()
    if not url:
        return 0
    try:
        import httpx
    except ImportError:
        logger.error("dispatch_webhook_transport_unavailable_install_httpx")
        return 0
    secret = os.getenv("DISPATCH_WEBHOOK_SECRET", "").encode("utf-8")
    now = datetime.utcnow()
    stale_sending = (models.WebhookOutbox.status == "SENDING") & (
        models.WebhookOutbox.created_at <= now - timedelta(minutes=5)
    )
    retryable = or_(
        models.WebhookOutbox.status.in_(["PENDING", "RETRY"]),
        stale_sending,
    )
    query = (
        db.query(models.WebhookOutbox)
        .filter(
            retryable,
            (models.WebhookOutbox.next_attempt_at.is_(None) | (models.WebhookOutbox.next_attempt_at <= now)),
        )
        .order_by(models.WebhookOutbox.created_at.asc())
    )
    dialect_name = db.bind.dialect.name if db.bind is not None else ""
    if dialect_name != "sqlite":
        query = query.with_for_update(skip_locked=True)
    rows = query.limit(20).all()
    for row in rows:
        row.status = "SENDING"
        row.attempts += 1
    db.commit()
    sent = 0
    for row in rows:
        body = json.dumps(row.payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
        signature = hmac.new(secret, body, hashlib.sha256).hexdigest() if secret else ""
        try:
            response = httpx.post(
                url,
                content=body,
                headers={
                    "Content-Type": "application/json",
                    "Idempotency-Key": row.idempotency_key,
                    "X-Event-Type": row.event_type,
                    **({"X-Signature-SHA256": f"sha256={signature}"} if signature else {}),
                },
                timeout=float(os.getenv("DISPATCH_WEBHOOK_TIMEOUT_SECONDS", str(DEFAULT_WEBHOOK_TIMEOUT))),
                follow_redirects=False,
            )
            row.last_status_code = response.status_code
            if 200 <= response.status_code < 300:
                row.status = "DELIVERED"
                row.delivered_at = datetime.utcnow()
                row.last_error = None
                sent += 1
            else:
                _schedule_retry(row, f"HTTP {response.status_code}")
        except Exception as exc:
            _schedule_retry(row, type(exc).__name__)
        db.commit()
    return sent


def _schedule_retry(row: models.WebhookOutbox, error: str) -> None:
    row.last_error = error[:300]
    if row.attempts >= MAX_ATTEMPTS:
        row.status = "FAILED"
        row.next_attempt_at = None
        return
    row.status = "RETRY"
    delay = min(3600, 2 ** min(row.attempts, 10) * 5)
    row.next_attempt_at = datetime.utcnow() + timedelta(seconds=delay)


def run_sla_worker_cycle(session_factory) -> None:
    with session_factory() as db:
        scan_sla_prebreaches(db)
        from app import config

        if config.PROACTIVE_SLA_AUTO_EVALUATE:
            from app.services.sla_predictor import evaluate_sla_risks

            evaluate_sla_risks(db, create_alerts=True)
        deliver_pending_webhooks(db)


async def run_sla_worker(session_factory, stop_event: asyncio.Event) -> None:
    interval = max(15, int(os.getenv("SLA_SCAN_INTERVAL_SECONDS", "60")))
    while not stop_event.is_set():
        try:
            await asyncio.to_thread(run_sla_worker_cycle, session_factory)
        except Exception:
            logger.exception("sla_worker_cycle_failed")
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=interval)
        except asyncio.TimeoutError:
            pass
