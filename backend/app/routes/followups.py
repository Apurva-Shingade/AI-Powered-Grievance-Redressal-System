"""API routes for Extension 05 (Part C): Silent Citizen Reminders & Follow-up Checks."""

from __future__ import annotations

import re
from typing import Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query
from sqlalchemy.orm import Session, joinedload

from app.auth.dependencies import get_admin_authority, get_current_user, require_admin
from app.core.resilience import rate_limit
from app.db import models, schemas
from app.db.connection import get_db
from app.services.followup_service import (
    FollowupConflictError,
    FollowupNotFoundError,
    check_silent_citizens,
    mark_awaiting_reply,
    record_citizen_reply,
)


router = APIRouter(prefix="/api", tags=["Citizen Follow-ups & Silent Replies"])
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


def _load_grievance_for_admin(
    db: Session,
    raw_grievance_id: str,
    admin: models.User,
) -> models.Grievance:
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
    authority = get_admin_authority(db, admin)
    if authority.tier_level == "DISTRICT":
        return grievance
    allowed_auth_ids = {authority.id}
    if authority.tier_level == "TAHSIL":
        children = db.query(models.Authority.id).filter(
            models.Authority.parent_authority_id == authority.id,
            models.Authority.tier_level == "LOCAL_BODY",
        ).all()
        allowed_auth_ids.update(child_id for (child_id,) in children)
    assigned_auth = grievance.triage.assigned_authority_id if grievance.triage else None
    if assigned_auth not in allowed_auth_ids:
        raise HTTPException(status_code=404, detail="Grievance not found")
    return grievance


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
    "/grievances/{grievance_id}/mark-awaiting-reply",
    response_model=schemas.MarkAwaitingReplyResponse,
    dependencies=[Depends(rate_limit("followups-mark-waiting", max_requests=40, window_seconds=60))],
)
def mark_grievance_awaiting_reply(
    grievance_id: str,
    payload: Optional[schemas.MarkAwaitingReplyRequest] = Body(default=None),
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Mark an open grievance as waiting for citizen clarification or repair confirmation."""
    grievance = _load_grievance_for_admin(db, grievance_id, admin)
    try:
        return mark_awaiting_reply(
            db,
            grievance.id,
            actor_user=admin,
            note=payload.note if payload else None,
            awaiting_since=payload.awaiting_since if payload else None,
        )
    except FollowupNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except FollowupConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc))


@router.post(
    "/grievances/{grievance_id}/citizen-reply",
    dependencies=[Depends(rate_limit("followups-citizen-reply", max_requests=30, window_seconds=60))],
)
def submit_citizen_reply(
    grievance_id: str,
    payload: schemas.CitizenReplyRequest,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    """Allow the citizen owner to send a reply when an officer asked for details or confirmation."""
    numeric_id = _resolve_grievance_id(grievance_id)
    if numeric_id is None:
        raise HTTPException(status_code=404, detail="Grievance not found")
    grievance = db.query(models.Grievance).filter(models.Grievance.id == numeric_id).first()
    if not grievance:
        raise HTTPException(status_code=404, detail="Grievance not found")
    if current_user.role != models.UserRole.admin and grievance.user_id != current_user.id:
        raise HTTPException(status_code=404, detail="Grievance not found")
    try:
        was_resolved = grievance.status in {"Resolved", "RESOLVED", "CLOSED"}
        updated = record_citizen_reply(
            db,
            grievance.id,
            actor_user=current_user,
            message=payload.message,
            input_mode=payload.input_mode,
            language=payload.language,
        )
        reopened = was_resolved and updated.status not in {"Resolved", "RESOLVED", "CLOSED"}
        ticket_code = f"GRV-{updated.id:06d}"
        return {
            "grievance_db_id": updated.id,
            "status": updated.status,
            "citizen_reply_status": updated.citizen_reply_status,
            "reopened": reopened,
            "input_mode": payload.input_mode,
            "language": payload.language,
            "reply_message": " ".join((payload.message or "").split())[:1500],
            "message": (
                f"Your reply reopened and updated ticket {ticket_code} under the same reference number and escalated it to the District Authority."
                if reopened
                else (
                    "Your voice reply has been sent to the assigned officer."
                    if payload.input_mode == "VOICE"
                    else "Your reply has been sent to the assigned officer."
                )
            ),
        }
    except FollowupNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except FollowupConflictError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post(
    "/followups/check-silent",
    response_model=schemas.CheckSilentFollowupsResponse,
    dependencies=[Depends(rate_limit("followups-check-silent", max_requests=30, window_seconds=60))],
)
def check_silent_citizen_followups(
    simulate_timeout: bool = Query(default=False),
    grievance_id: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Check waiting grievances, send reminders or escalate urgent silent cases, and never auto-close."""
    scoped_ids = _scoped_authority_ids(db, admin)
    target_ids: Optional[list[int]] = None
    if grievance_id:
        resolved = _resolve_grievance_id(grievance_id)
        if resolved is None:
            raise HTTPException(status_code=404, detail="Grievance not found")
        target_ids = [resolved]

    return check_silent_citizens(
        db,
        simulate_timeout=simulate_timeout,
        authority_ids=scoped_ids,
        grievance_ids=target_ids,
        actor=admin.email,
    )
