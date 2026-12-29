from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from app.auth.dependencies import get_admin_authority, require_admin
from app.core.resilience import rate_limit
from app.db import models, schemas
from app.db.connection import get_db
from app.services.incident_service import format_incident_code, format_ticket_code
from app.services.sla_predictor import (
    acknowledge_escalation_alert,
    compute_sla_bottlenecks,
    evaluate_sla_risks,
)

router = APIRouter(prefix="/api/sla", tags=["Proactive SLA & Escalations"])
_SEVERITY_ORDER = {"CRITICAL": 0, "HIGH": 1, "MEDIUM": 2}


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


def _alert_payload(alert: models.EscalationAlert) -> dict:
    grievance = alert.grievance
    triage = grievance.triage if grievance else None
    root_inc = alert.root_incident
    root_code = None
    if root_inc:
        root_code = root_inc.incident_code or format_incident_code(root_inc.id)
    elif alert.root_incident_id:
        root_code = format_incident_code(alert.root_incident_id)
    return {
        "id": alert.id,
        "grievance_db_id": alert.grievance_id,
        "grievance_id": format_ticket_code(alert.grievance_id),
        "root_incident_id": root_code,
        "authority_id": alert.authority_id,
        "department": alert.department,
        "category": grievance.category if grievance else None,
        "ward": (triage.ward if triage else None) or (grievance.region if grievance else None),
        "alert_type": alert.alert_type,
        "severity": alert.severity,
        "message": alert.message,
        "metadata": alert.alert_metadata or {},
        "created_at": alert.created_at,
        "acknowledged_by": alert.acknowledged_by,
        "acknowledged_at": alert.acknowledged_at,
    }


@router.post(
    "/evaluate",
    response_model=schemas.SlaEvaluateResponse,
    dependencies=[Depends(rate_limit("sla-evaluate", max_requests=20, window_seconds=60))],
)
def run_sla_evaluation(
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Run proactive SLA breach, overrun, and chronic recurrence sweep and persist new alerts."""
    scoped_ids = _scoped_authority_ids(db, admin)
    _, counts = evaluate_sla_risks(db, authority_ids=scoped_ids, create_alerts=True)
    return {
        **counts,
        "evaluated_at": datetime.utcnow(),
    }


@router.get(
    "/at-risk",
    response_model=list[schemas.SlaAtRiskItemResponse],
    dependencies=[Depends(rate_limit("sla-read", max_requests=60, window_seconds=60))],
)
def list_at_risk_grievances(
    response: Response,
    include_low: bool = Query(default=False),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Return open grievances ranked by risk (BREACHED, HIGH, MEDIUM)."""
    safe_offset = max(0, int(offset)) if isinstance(offset, int) else 0
    safe_limit = min(100, max(1, int(limit))) if isinstance(limit, int) else 25
    scoped_ids = _scoped_authority_ids(db, admin)
    items, _ = evaluate_sla_risks(db, authority_ids=scoped_ids, create_alerts=False)
    if not include_low:
        items = [item for item in items if item["risk_level"] in {"BREACHED", "HIGH", "MEDIUM"}]
    response.headers["X-Total-Count"] = str(len(items))
    return items[safe_offset : safe_offset + safe_limit]


@router.get(
    "/alerts",
    response_model=list[schemas.EscalationAlertResponse],
    dependencies=[Depends(rate_limit("sla-read", max_requests=60, window_seconds=60))],
)
def list_escalation_alerts(
    response: Response,
    department: Optional[str] = Query(default=None),
    severity: Optional[str] = Query(default=None),
    alert_type: Optional[str] = Query(default=None),
    include_acknowledged: bool = Query(default=False),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """List proactive escalation alerts filterable by department and severity."""
    scoped_ids = _scoped_authority_ids(db, admin)
    query = db.query(models.EscalationAlert).options(
        joinedload(models.EscalationAlert.grievance).joinedload(models.Grievance.triage),
        joinedload(models.EscalationAlert.root_incident),
    )
    if scoped_ids is not None:
        query = query.filter(models.EscalationAlert.authority_id.in_(list(scoped_ids)))
    if not include_acknowledged:
        query = query.filter(models.EscalationAlert.acknowledged_at.is_(None))
    if department and department.strip() and department.strip().upper() != "ALL":
        dept_term = department.strip()
        query = query.filter(
            or_(
                models.EscalationAlert.department.ilike(f"%{dept_term}%"),
                models.EscalationAlert.authority_id == dept_term,
            )
        )
    if severity and severity.strip() and severity.strip().upper() != "ALL":
        query = query.filter(models.EscalationAlert.severity == severity.strip().upper())
    if alert_type and alert_type.strip() and alert_type.strip().upper() != "ALL":
        query = query.filter(models.EscalationAlert.alert_type == alert_type.strip().upper())

    rows = query.order_by(models.EscalationAlert.created_at.desc()).all()
    rows.sort(
        key=lambda row: (
            row.acknowledged_at is not None,
            _SEVERITY_ORDER.get((row.severity or "").upper(), 9),
            -row.created_at.timestamp(),
        )
    )
    safe_offset = max(0, int(offset)) if isinstance(offset, int) else 0
    safe_limit = min(100, max(1, int(limit))) if isinstance(limit, int) else 25
    limited = rows[safe_offset : safe_offset + safe_limit]
    response.headers["X-Total-Count"] = str(len(rows))
    return [_alert_payload(item) for item in limited]


@router.patch(
    "/alerts/{alert_id}/acknowledge",
    response_model=schemas.EscalationAlertResponse,
    dependencies=[Depends(rate_limit("sla-ack", max_requests=60, window_seconds=60))],
)
def acknowledge_alert(
    alert_id: int,
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Acknowledge an active escalation alert and append audit records."""
    alert = (
        db.query(models.EscalationAlert)
        .options(
            joinedload(models.EscalationAlert.grievance).joinedload(models.Grievance.triage),
            joinedload(models.EscalationAlert.root_incident),
        )
        .filter(models.EscalationAlert.id == alert_id)
        .first()
    )
    if not alert:
        raise HTTPException(status_code=404, detail="Escalation alert not found")

    scoped_ids = _scoped_authority_ids(db, admin)
    if scoped_ids is not None:
        g_auth = alert.grievance.triage.assigned_authority_id if alert.grievance and alert.grievance.triage else None
        if alert.authority_id not in scoped_ids and g_auth not in scoped_ids:
            raise HTTPException(status_code=404, detail="Escalation alert not found")

    updated = acknowledge_escalation_alert(db, alert, admin=admin)
    return _alert_payload(updated)


@router.get(
    "/bottlenecks",
    response_model=schemas.SlaBottlenecksResponse,
    dependencies=[Depends(rate_limit("sla-read", max_requests=60, window_seconds=60))],
)
def get_sla_bottlenecks(
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Return historical breach rates, avg resolution times, chronic wards, and Prophet surges."""
    scoped_ids = _scoped_authority_ids(db, admin)
    return compute_sla_bottlenecks(db, authority_ids=scoped_ids)
