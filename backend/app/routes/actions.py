from __future__ import annotations

from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from app import config
from app.auth.dependencies import get_admin_authority, require_admin, require_district_admin
from app.core.resilience import rate_limit
from app.db import models, schemas
from app.db.connection import get_db
from app.services.agent_tools import (
    _validate_external_webhook_url,
    dispatch_webhook,
    list_registered_tools,
    redact_webhook_url,
)
from app.services.incident_service import format_ticket_code


router = APIRouter(prefix="/api/actions", tags=["Autonomous Agent Actions"])


def _scoped_authority_ids(db: Session, admin: models.User) -> Optional[set[str]]:
    authority = get_admin_authority(db, admin)
    if authority.tier_level == "DISTRICT":
        return None
    if authority.tier_level == "TAHSIL":
        child_ids = [
            child_id
            for (child_id,) in db.query(models.Authority.id).filter(
                models.Authority.parent_authority_id == authority.id,
                models.Authority.tier_level == "LOCAL_BODY",
            ).all()
        ]
        return {authority.id, *child_ids}
    return {authority.id}


def _parse_grievance_filter(raw: Optional[str]) -> Optional[int]:
    if raw is None:
        return None
    cleaned = raw.strip().upper()
    if not cleaned:
        return None
    if cleaned.startswith("GRV-"):
        cleaned = cleaned.removeprefix("GRV-")
    try:
        num = int(cleaned)
        return num if num > 0 else -1
    except ValueError:
        return -1


def _filter_by_scope(rows: list[Any], scoped_ids: Optional[set[str]], include_unscoped: bool = False) -> list[Any]:
    if scoped_ids is None:
        return rows
    filtered = []
    for row in rows:
        grievance = getattr(row, "grievance", None)
        if not grievance:
            if include_unscoped:
                filtered.append(row)
            continue
        triage = grievance.triage
        if triage and triage.assigned_authority_id in scoped_ids:
            filtered.append(row)
    return filtered


def _action_log_payload(row: models.AgentActionLog) -> dict[str, Any]:
    grievance = row.grievance
    triage = grievance.triage if grievance else None
    args = row.arguments_json or {}
    wo = (triage.work_order_id if triage else None) or args.get("work_order_id")
    return {
        "id": row.id,
        "grievance_db_id": row.grievance_id,
        "grievance_id": format_ticket_code(row.grievance_id) if row.grievance_id else args.get("ticket_id"),
        "work_order_id": wo,
        "tool_name": row.tool_name,
        "arguments_json": args,
        "result_status": row.result_status,
        "result_summary": row.result_summary,
        "execution_ms": round(float(row.execution_ms or 0.0), 2),
        "actor": row.actor,
        "trace_id": row.trace_id,
        "created_at": row.created_at,
    }


def _notification_payload(row: models.NotificationLog) -> dict[str, Any]:
    return {
        "id": row.id,
        "grievance_db_id": row.grievance_id,
        "grievance_id": format_ticket_code(row.grievance_id) if row.grievance_id else None,
        "recipient": row.recipient,
        "recipient_role": row.recipient_role,
        "channel": row.channel,
        "delivery_status": row.delivery_status,
        "subject": row.subject,
        "message_preview": row.message_preview,
        "execution_ms": round(float(row.execution_ms or 0.0), 2),
        "created_at": row.created_at,
    }


def _webhook_payload(row: models.WebhookDelivery) -> dict[str, Any]:
    return {
        "id": row.id,
        "grievance_db_id": row.grievance_id,
        "grievance_id": format_ticket_code(row.grievance_id) if row.grievance_id else None,
        "event_type": row.event_type,
        "target_url": redact_webhook_url(row.target_url) or row.target_url,
        "payload_json": row.payload_json or {},
        "status": row.status,
        "http_status_code": row.http_status_code,
        "response_preview": row.response_preview,
        "execution_ms": round(float(row.execution_ms or 0.0), 2),
        "created_at": row.created_at,
    }


@router.get(
    "/logs",
    response_model=list[schemas.AgentActionLogResponse],
    dependencies=[Depends(rate_limit("actions-read", max_requests=60, window_seconds=60))],
)
def list_action_logs(
    response: Response,
    grievance_id: Optional[str] = Query(default=None),
    tool_name: Optional[str] = Query(default=None),
    result_status: Optional[str] = Query(default=None),
    limit: int = Query(default=25, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Return recent autonomous backend tool executions (`agent_action_logs`)."""
    scoped_ids = _scoped_authority_ids(db, admin)
    query = db.query(models.AgentActionLog).options(
        joinedload(models.AgentActionLog.grievance).joinedload(models.Grievance.triage)
    )
    gid = _parse_grievance_filter(grievance_id)
    if gid is not None:
        if gid < 0:
            response.headers["X-Total-Count"] = "0"
            return []
        query = query.filter(models.AgentActionLog.grievance_id == gid)
    if tool_name and tool_name.strip() and tool_name.strip().upper() != "ALL":
        query = query.filter(models.AgentActionLog.tool_name == tool_name.strip())
    if result_status and result_status.strip() and result_status.strip().upper() != "ALL":
        query = query.filter(models.AgentActionLog.result_status == result_status.strip().upper())

    rows = query.order_by(models.AgentActionLog.created_at.desc(), models.AgentActionLog.id.desc()).limit((offset + limit) * 3).all()
    scoped_rows = _filter_by_scope(rows, scoped_ids, include_unscoped=False)
    limited = scoped_rows[offset : offset + limit]
    response.headers["X-Total-Count"] = str(len(scoped_rows))
    return [_action_log_payload(row) for row in limited]


@router.get(
    "/notifications",
    response_model=list[schemas.NotificationLogResponse],
    dependencies=[Depends(rate_limit("actions-read", max_requests=60, window_seconds=60))],
)
def list_notification_logs(
    response: Response,
    grievance_id: Optional[str] = Query(default=None),
    channel: Optional[str] = Query(default=None),
    delivery_status: Optional[str] = Query(default=None),
    limit: int = Query(default=25, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Return Email & WhatsApp notification logs dispatched by the AI agent."""
    scoped_ids = _scoped_authority_ids(db, admin)
    query = db.query(models.NotificationLog).options(
        joinedload(models.NotificationLog.grievance).joinedload(models.Grievance.triage)
    )
    gid = _parse_grievance_filter(grievance_id)
    if gid is not None:
        if gid < 0:
            response.headers["X-Total-Count"] = "0"
            return []
        query = query.filter(models.NotificationLog.grievance_id == gid)
    if channel and channel.strip() and channel.strip().upper() != "ALL":
        query = query.filter(models.NotificationLog.channel == channel.strip().upper())
    if delivery_status and delivery_status.strip() and delivery_status.strip().upper() != "ALL":
        query = query.filter(models.NotificationLog.delivery_status == delivery_status.strip().upper())

    rows = query.order_by(models.NotificationLog.created_at.desc(), models.NotificationLog.id.desc()).limit((offset + limit) * 3).all()
    scoped_rows = _filter_by_scope(rows, scoped_ids, include_unscoped=False)
    limited = scoped_rows[offset : offset + limit]
    response.headers["X-Total-Count"] = str(len(scoped_rows))
    return [_notification_payload(row) for row in limited]


@router.get(
    "/webhooks",
    response_model=list[schemas.WebhookDeliveryResponse],
    dependencies=[Depends(rate_limit("actions-read", max_requests=60, window_seconds=60))],
)
def list_webhook_deliveries(
    response: Response,
    grievance_id: Optional[str] = Query(default=None),
    event_type: Optional[str] = Query(default=None),
    status_filter: Optional[str] = Query(default=None, alias="status"),
    limit: int = Query(default=25, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Return outbound webhook delivery receipts (HTTP status codes & JSON payloads)."""
    scoped_ids = _scoped_authority_ids(db, admin)
    query = db.query(models.WebhookDelivery).options(
        joinedload(models.WebhookDelivery.grievance).joinedload(models.Grievance.triage)
    )
    gid = _parse_grievance_filter(grievance_id)
    if gid is not None:
        if gid < 0:
            response.headers["X-Total-Count"] = "0"
            return []
        query = query.filter(models.WebhookDelivery.grievance_id == gid)
    if event_type and event_type.strip() and event_type.strip().upper() != "ALL":
        query = query.filter(models.WebhookDelivery.event_type == event_type.strip())
    if status_filter and status_filter.strip() and status_filter.strip().upper() != "ALL":
        query = query.filter(models.WebhookDelivery.status == status_filter.strip().upper())

    rows = query.order_by(models.WebhookDelivery.created_at.desc(), models.WebhookDelivery.id.desc()).limit((offset + limit) * 3).all()
    scoped_rows = _filter_by_scope(rows, scoped_ids, include_unscoped=False)
    limited = scoped_rows[offset : offset + limit]
    response.headers["X-Total-Count"] = str(len(scoped_rows))
    return [_webhook_payload(row) for row in limited]


@router.get(
    "/summary",
    response_model=schemas.ActionSummaryResponse,
    dependencies=[Depends(rate_limit("actions-read", max_requests=60, window_seconds=60))],
)
def get_actions_summary(
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Return aggregate counters & webhook connectivity state for the Autonomous Actions tab."""
    scoped_ids = _scoped_authority_ids(db, admin)
    logs_q = db.query(models.AgentActionLog).options(
        joinedload(models.AgentActionLog.grievance).joinedload(models.Grievance.triage)
    )
    notif_q = db.query(models.NotificationLog).options(
        joinedload(models.NotificationLog.grievance).joinedload(models.Grievance.triage)
    )
    webhook_q = db.query(models.WebhookDelivery).options(
        joinedload(models.WebhookDelivery.grievance).joinedload(models.Grievance.triage)
    )

    logs = _filter_by_scope(logs_q.all(), scoped_ids, include_unscoped=False)
    notifs = _filter_by_scope(notif_q.all(), scoped_ids, include_unscoped=False)
    webhooks = _filter_by_scope(webhook_q.all(), scoped_ids, include_unscoped=False)

    avg_ms = (
        round(sum(float(item.execution_ms or 0.0) for item in logs) / len(logs), 2)
        if logs
        else 0.0
    )
    delivered = sum(1 for w in webhooks if w.status == "DELIVERED")
    simulated = sum(1 for w in webhooks if w.status == "SIMULATED")
    assignee_count = db.query(func.count(models.DepartmentAssignee.id)).filter(
        models.DepartmentAssignee.active.is_(True)
    ).scalar() or 0

    return {
        "total_tool_executions": len(logs),
        "total_notifications": len(notifs),
        "total_webhooks": len(webhooks),
        "delivered_webhooks": delivered,
        "simulated_webhooks": simulated,
        "avg_execution_ms": avg_ms,
        "webhook_configured": bool(config.WEBHOOK_URL),
        "webhook_target_preview": redact_webhook_url(config.WEBHOOK_URL),
        "simulate_notifications": bool(config.SIMULATE_NOTIFICATIONS),
        "assignee_directory_count": int(assignee_count),
        "registered_tools": list_registered_tools(),
    }


@router.post(
    "/test-webhook",
    response_model=schemas.TestWebhookResponse,
    dependencies=[Depends(rate_limit("actions-webhook-test", max_requests=15, window_seconds=60))],
)
async def trigger_test_webhook(
    payload: Optional[schemas.TestWebhookRequest] = None,
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Fire an async test webhook (`httpx`) to verify n8n/Zapier/webhook.site connectivity live."""
    req = payload or schemas.TestWebhookRequest()
    override_url: Optional[str] = None
    if req.target_url and req.target_url.strip():
        require_district_admin(db, admin)
        ok, validated_url, reason = _validate_external_webhook_url(req.target_url.strip())
        if not ok or not validated_url:
            raise HTTPException(status_code=422, detail=reason or "Invalid target webhook URL")
        override_url = validated_url

    sample_payload = {
        "event": req.event_type,
        "source": "LokVani AI (IGRS 2.0) Live Webhook Probe",
        "actor": admin.email,
        "message": (req.message or "").strip()
        or "Connectivity probe from Autonomous Actions & Dispatch Monitor.",
        "environment": "webhook-probe",
    }
    receipt = await dispatch_webhook(
        req.event_type,
        sample_payload,
        grievance_id=None,
        target_url=override_url,
        db=db,
        actor=admin.email,
        auto_commit=True,
    )
    data = receipt.get("data") or {}
    delivery_id = data.get("delivery_id")
    delivery_row = (
        db.query(models.WebhookDelivery).filter(models.WebhookDelivery.id == delivery_id).first()
        if delivery_id
        else None
    )
    if not delivery_row:
        raise HTTPException(status_code=500, detail="Could not record webhook test delivery")

    return {
        "delivery": _webhook_payload(delivery_row),
        "action_log_id": receipt.get("action_log_id"),
        "execution_ms": receipt.get("execution_ms", 0.0),
        "message": receipt.get("result_summary", "Test webhook completed."),
    }
