"""Field Verification & Anti-Spoofing API routes (before/after proof analysis and human approval)."""

from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Response, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session, joinedload

from app.auth.dependencies import get_admin_authority, get_current_user, require_admin
from app.core.resilience import rate_limit
from app.db import models, schemas
from app.db.connection import SessionLocal, get_db
from app.routes.grievance import (
    _ensure_admin_scope,
    _ensure_owner_or_admin,
    _post_mutation_dispatch,
    _resolve_grievance_numeric_id,
)
from app.services.analytics_service import invalidate_analytics_cache
from app.services.field_verification import (
    format_verification_code,
    review_repair_verification,
    run_repair_verification,
    verification_to_payload,
)
from app.services.incident_service import format_ticket_code
from app.services.task_orchestrator import ParentClosureBlockedError


router = APIRouter(tags=["Field Verification & Anti-Spoofing"])


def _load_grievance_for_verification(db: Session, grievance_id: int) -> models.Grievance:
    grievance = (
        db.query(models.Grievance)
        .options(
            joinedload(models.Grievance.triage).joinedload(models.GrievanceTriage.authority),
            joinedload(models.Grievance.incident_membership).joinedload(
                models.IncidentMembership.root_incident
            ),
        )
        .filter(models.Grievance.id == grievance_id)
        .first()
    )
    if not grievance:
        raise HTTPException(status_code=404, detail="Grievance not found")
    return grievance


def _resolve_verification(db: Session, verification_ref: str) -> models.RepairVerification:
    cleaned = (verification_ref or "").strip()
    if not cleaned:
        raise HTTPException(status_code=404, detail="Verification record not found")

    query = db.query(models.RepairVerification).options(
        joinedload(models.RepairVerification.grievance)
        .joinedload(models.Grievance.triage)
        .joinedload(models.GrievanceTriage.authority),
        joinedload(models.RepairVerification.grievance)
        .joinedload(models.Grievance.incident_membership)
        .joinedload(models.IncidentMembership.root_incident),
    )
    row = query.filter(models.RepairVerification.verification_id.ilike(cleaned)).first()
    if not row and cleaned.isdigit():
        row = query.filter(models.RepairVerification.id == int(cleaned)).first()
    if not row and cleaned.upper().startswith("VER-") and cleaned[4:].isdigit():
        formatted = format_verification_code(int(cleaned[4:]))
        row = query.filter(models.RepairVerification.verification_id.ilike(formatted)).first()
    if not row or not row.grievance:
        raise HTTPException(status_code=404, detail="Verification record not found")
    return row


@router.post(
    "/api/grievances/{grievance_ref}/verify-repair",
    response_model=schemas.RepairVerificationResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("repair-verify", max_requests=20, window_seconds=60))],
)
async def verify_repair_proof(
    grievance_ref: str,
    after_photo: UploadFile = File(...),
    before_photo: Optional[UploadFile] = File(default=None),
    lat: Optional[float] = Form(default=None),
    lng: Optional[float] = Form(default=None),
    captured_at: Optional[str] = Form(default=None),
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Analyze officer repair proof photo against complaint, before photo, EXIF GPS/time, hashes, and Gemini Vision."""
    numeric_id = _resolve_grievance_numeric_id(grievance_ref)
    grievance_check = _load_grievance_for_verification(db, numeric_id)
    _ensure_admin_scope(grievance_check, admin, db)

    after_bytes = await after_photo.read()
    before_bytes = (await before_photo.read()) if before_photo is not None else None
    admin_id = admin.id
    admin_email = admin.email

    def _execute_sync() -> dict:
        with SessionLocal() as work_db:
            g = _load_grievance_for_verification(work_db, numeric_id)
            row = run_repair_verification(
                work_db,
                grievance=g,
                after_photo_bytes=after_bytes,
                before_photo_bytes=before_bytes,
                fallback_lat=lat,
                fallback_lng=lng,
                fallback_captured_at=captured_at,
                actor_email=admin_email,
                actor_user_id=admin_id,
            )
            return verification_to_payload(row)

    result = await run_in_threadpool(_execute_sync)
    invalidate_analytics_cache()
    return result


@router.get(
    "/api/grievances/{grievance_ref}/verifications",
    response_model=list[schemas.RepairVerificationResponse],
)
def list_grievance_verifications(
    grievance_ref: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    numeric_id = _resolve_grievance_numeric_id(grievance_ref)
    grievance = _load_grievance_for_verification(db, numeric_id)
    if current_user.role == models.UserRole.admin:
        _ensure_admin_scope(grievance, current_user, db)
    else:
        _ensure_owner_or_admin(grievance, current_user)

    rows = (
        db.query(models.RepairVerification)
        .options(joinedload(models.RepairVerification.grievance))
        .filter(models.RepairVerification.grievance_id == numeric_id)
        .order_by(models.RepairVerification.created_at.desc(), models.RepairVerification.id.desc())
        .all()
    )
    return [verification_to_payload(row) for row in rows]


@router.patch(
    "/api/verifications/{verification_ref}/review",
    response_model=schemas.RepairVerificationResponse,
    dependencies=[Depends(rate_limit("repair-review", max_requests=30, window_seconds=60))],
)
def human_review_verification(
    verification_ref: str,
    payload: schemas.VerificationReviewRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Sole human reviewer gate: only District Authority may approve repair closure (`CLOSED`)."""
    verification = _resolve_verification(db, verification_ref)
    _ensure_admin_scope(verification.grievance, admin, db)
    if payload.human_decision == "APPROVED":
        authority = get_admin_authority(db, admin)
        if authority.tier_level != "DISTRICT" and not authority.is_apex:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only the District Authority (Rank #1) can approve repair verification and close a case.",
            )
    try:
        updated = review_repair_verification(
            db,
            verification=verification,
            human_decision=payload.human_decision,
            reviewer_note=payload.reviewer_note,
            reviewer_email=admin.email,
            reviewer_user_id=admin.id,
        )
    except ParentClosureBlockedError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    invalidate_analytics_cache()
    ticket_code = format_ticket_code(updated.grievance_id)
    authority_id = (
        updated.grievance.triage.assigned_authority_id
        if updated.grievance and updated.grievance.triage
        else None
    )
    background_tasks.add_task(_post_mutation_dispatch, "STATUS_UPDATED", ticket_code, authority_id)
    return verification_to_payload(updated)


@router.get("/api/verifications/{verification_ref}/photo/{slot}")
def fetch_verification_photo(
    verification_ref: str,
    slot: Literal["before", "after"],
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    verification = _resolve_verification(db, verification_ref)
    if current_user.role == models.UserRole.admin:
        _ensure_admin_scope(verification.grievance, current_user, db)
    else:
        _ensure_owner_or_admin(verification.grievance, current_user)

    if slot == "before":
        raw_bytes = verification.before_photo_bytes
        mime = verification.before_mime_type or "image/jpeg"
    else:
        raw_bytes = verification.after_photo_bytes
        mime = verification.after_mime_type or "image/jpeg"

    if not raw_bytes:
        raise HTTPException(status_code=404, detail=f"No {slot} photo recorded for this verification")

    return Response(
        content=raw_bytes,
        media_type=mime,
        headers={"Cache-Control": "private, no-store"},
    )
