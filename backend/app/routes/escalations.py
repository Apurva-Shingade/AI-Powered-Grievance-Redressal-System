"""API endpoints for Extension 07: Dispute Reopening, Escalation Ladder & Simulated SLA Clock."""

from __future__ import annotations

from datetime import datetime
import re
from typing import Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query
from sqlalchemy.orm import Session, joinedload

from app.auth.dependencies import get_admin_authority, get_current_user, require_admin
from app.core.resilience import rate_limit
from app.db import models, schemas
from app.db.connection import get_db
from app.services.escalation_engine import (
    EscalationConflictError,
    EscalationNotFoundError,
    EscalationValidationError,
    dispute_resolution,
    evaluate_sla_escalations,
    get_unified_grievance_timeline,
)


router = APIRouter(prefix="/api", tags=["Escalation Ladder & Simulated SLA Clock"])
_GRV_CODE_RE = re.compile(r"^GRV-?(\d+)$", re.IGNORECASE)


def _resolve_grievance_id(raw_grievance_id: str) -> Optional[int]:
    cleaned = (raw_grievance_id or "").strip()
    if cleaned.isdigit():
        num = int(cleaned)
        return num if num > 0 else None
    match = _GRV_CODE_RE.match(cleaned)
    if match:
        num = int(match.group(1))
        return num if num > 0 else None
    return None


def _load_grievance(db: Session, raw_grievance_id: str) -> models.Grievance:
    numeric_id = _resolve_grievance_id(raw_grievance_id)
    if numeric_id is None:
        raise HTTPException(status_code=404, detail="Grievance not found")
    grievance = (
        db.query(models.Grievance)
        .options(joinedload(models.Grievance.triage))
        .filter(models.Grievance.id == numeric_id)
        .first()
    )
    if not grievance:
        raise HTTPException(status_code=404, detail="Grievance not found")
    return grievance


def _ensure_case_access(
    db: Session,
    user: models.User,
    grievance: models.Grievance,
) -> None:
    if user.role != models.UserRole.admin:
        if grievance.user_id != user.id:
            raise HTTPException(status_code=404, detail="Grievance not found")
        return

    authority = get_admin_authority(db, user)
    if authority.tier_level == "DISTRICT":
        return

    allowed_auth_ids = {authority.id}
    if authority.tier_level == "TAHSIL":
        children = db.query(models.Authority.id).filter(
            models.Authority.parent_authority_id == authority.id,
            models.Authority.tier_level == "LOCAL_BODY",
        ).all()
        allowed_auth_ids.update(child_id for (child_id,) in children)

    assigned_auth = grievance.triage.assigned_authority_id if grievance.triage else None
    if assigned_auth in allowed_auth_ids:
        return
    raise HTTPException(status_code=404, detail="Grievance not found")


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


@router.post(
    "/grievances/{grievance_id}/dispute",
    response_model=schemas.DisputeGrievanceResponse,
    dependencies=[Depends(rate_limit("grievance-dispute", max_requests=30, window_seconds=60))],
)
def dispute_grievance_resolution(
    grievance_id: str,
    payload: schemas.DisputeGrievanceRequest,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    """Reopen a resolved/closed grievance under the same GRV-XXXX ID and escalate one level."""
    grievance = _load_grievance(db, grievance_id)
    _ensure_case_access(db, current_user, grievance)
    try:
        return dispute_resolution(
            db,
            grievance.id,
            reason=payload.reason,
            actor_user=current_user,
            actor_label=current_user.email,
            simulated_now=payload.simulated_now,
            client_trigger_id=payload.client_trigger_id,
        )
    except EscalationNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except EscalationConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except EscalationValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post(
    "/escalations/evaluate-sla",
    response_model=schemas.EvaluateSlaEscalationsResponse,
    dependencies=[Depends(rate_limit("escalations-evaluate", max_requests=30, window_seconds=60))],
)
@router.post(
    "/escalations/check-deadlines",
    response_model=schemas.EvaluateSlaEscalationsResponse,
    dependencies=[Depends(rate_limit("escalations-evaluate", max_requests=30, window_seconds=60))],
)
def evaluate_sla_escalation_ladder(
    payload: Optional[schemas.EvaluateSlaEscalationsRequest] = Body(default=None),
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Evaluate open grievances against real or simulated SLA clock with exact-once trigger enforcement."""
    scoped_ids = _scoped_authority_ids(db, admin)
    target_ids: Optional[list[int]] = None
    if payload and payload.grievance_id:
        resolved = _resolve_grievance_id(payload.grievance_id)
        if resolved is None:
            raise HTTPException(status_code=404, detail="Grievance not found")
        target_ids = [resolved]

    return evaluate_sla_escalations(
        db,
        simulated_now=payload.simulated_now if payload else None,
        grievance_ids=target_ids,
        authority_ids=scoped_ids,
        actor=admin.email,
    )


@router.get(
    "/grievances/{grievance_id}/timeline",
    response_model=schemas.UnifiedCaseTimelineResponse,
    dependencies=[Depends(rate_limit("grievance-timeline", max_requests=90, window_seconds=60))],
)
def get_grievance_unified_timeline(
    grievance_id: str,
    simulated_now: Optional[datetime] = Query(default=None),
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    """Return complete unified timeline (submission, original age, evidence, deadlines, escalations, notifications)."""
    grievance = _load_grievance(db, grievance_id)
    _ensure_case_access(db, current_user, grievance)
    try:
        return get_unified_grievance_timeline(
            db,
            grievance.id,
            simulated_now=simulated_now,
        )
    except EscalationNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
