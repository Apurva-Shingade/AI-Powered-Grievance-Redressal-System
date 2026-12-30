"""API endpoints for multi-department child tasks, dependency rules, and hand-off loop detection."""

from __future__ import annotations

import re
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, joinedload

from app.auth.dependencies import get_admin_authority, get_current_user, require_admin
from app.core.resilience import rate_limit
from app.db import models, schemas
from app.db.connection import get_db
from app.services.task_orchestrator import (
    TaskConflictError,
    TaskDependencyBlockedError,
    TaskNotFoundError,
    TaskValidationError,
    authority_to_department_ids,
    create_linked_tasks,
    get_grievance_tasks_bundle,
    transfer_task,
    update_task_status,
)


router = APIRouter(prefix="/api", tags=["Department Tasks & Dependencies"])
_GRV_CODE_RE = re.compile(r"^GRV-?(\d+)$", re.IGNORECASE)


def _resolve_grievance(db: Session, raw_grievance_id: str) -> models.Grievance:
    cleaned = (raw_grievance_id or "").strip()
    numeric_id: Optional[int] = None
    if cleaned.isdigit():
        numeric_id = int(cleaned)
    else:
        match = _GRV_CODE_RE.match(cleaned)
        if match:
            numeric_id = int(match.group(1))
    if numeric_id is None or numeric_id <= 0:
        raise HTTPException(status_code=404, detail="Grievance not found")

    grievance = (
        db.query(models.Grievance)
        .options(
            joinedload(models.Grievance.triage),
            joinedload(models.Grievance.tasks),
        )
        .filter(models.Grievance.id == numeric_id)
        .first()
    )
    if not grievance:
        raise HTTPException(status_code=404, detail="Grievance not found")
    return grievance


def _ensure_task_access(
    db: Session,
    user: models.User,
    grievance: models.Grievance,
    *,
    allow_citizen_read: bool = False,
) -> None:
    if user.role != models.UserRole.admin:
        if not allow_citizen_read:
            raise HTTPException(status_code=403, detail="Admin access required")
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

    allowed_dept_ids: set[str] = set()
    for auth_id in allowed_auth_ids:
        allowed_dept_ids.update(authority_to_department_ids(auth_id))

    if any(task.owner_department_id in allowed_dept_ids for task in (grievance.tasks or [])):
        return

    raise HTTPException(status_code=404, detail="Grievance not found")


@router.get(
    "/grievances/{grievance_id}/tasks",
    response_model=schemas.GrievanceTasksBundleResponse,
    dependencies=[Depends(rate_limit("tasks-read", max_requests=90, window_seconds=60))],
)
def list_grievance_tasks(
    grievance_id: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    """Return all linked child tasks, dependency readiness, and transfer history for a grievance."""
    grievance = _resolve_grievance(db, grievance_id)
    _ensure_task_access(db, current_user, grievance, allow_citizen_read=True)
    try:
        return get_grievance_tasks_bundle(db, grievance.id)
    except TaskNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post(
    "/grievances/{grievance_id}/tasks/decompose",
    response_model=schemas.GrievanceTasksBundleResponse,
    dependencies=[Depends(rate_limit("tasks-write", max_requests=30, window_seconds=60))],
)
def decompose_grievance_tasks(
    grievance_id: str,
    payload: Optional[schemas.TaskDecomposeRequest] = None,
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Decompose a multi-department grievance into linked READY/BLOCKED child tasks."""
    grievance = _resolve_grievance(db, grievance_id)
    _ensure_task_access(db, admin, grievance, allow_citizen_read=False)
    req = payload or schemas.TaskDecomposeRequest()
    task_items = [item.model_dump() for item in req.tasks] if req.tasks else None
    try:
        return create_linked_tasks(
            db,
            grievance.id,
            preset=req.preset,
            tasks=task_items,
            actor=admin.email,
            actor_user_id=admin.id,
        )
    except TaskNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except TaskValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


def _ensure_task_mutation_scope(db: Session, admin: models.User, task_row: models.GrievanceTask) -> None:
    authority = get_admin_authority(db, admin)
    if authority.tier_level in {"DISTRICT", "TAHSIL"}:
        return
    allowed_dept_ids = authority_to_department_ids(authority.id)
    if task_row.owner_department_id not in allowed_dept_ids:
        raise HTTPException(
            status_code=403,
            detail=f"Task {task_row.task_id} is owned by department {task_row.owner_department_id}, not {authority.name}.",
        )


def _handle_task_status_update(
    task_id: str,
    payload: schemas.TaskStatusUpdateRequest,
    db: Session,
    admin: models.User,
    *,
    blocked_status_code: int,
):
    cleaned_tid = (task_id or "").strip().upper()
    if cleaned_tid.isdigit():
        cleaned_tid = f"TSK-{int(cleaned_tid):04d}"
    task_row = db.query(models.GrievanceTask).filter(models.GrievanceTask.task_id == cleaned_tid).first()
    if not task_row:
        raise HTTPException(status_code=404, detail=f"Task {cleaned_tid} not found")
    grievance = _resolve_grievance(db, str(task_row.grievance_id))
    _ensure_task_access(db, admin, grievance, allow_citizen_read=False)
    _ensure_task_mutation_scope(db, admin, task_row)

    effective_note = payload.progress_note or payload.work_note
    try:
        return update_task_status(
            db,
            cleaned_tid,
            status=payload.status,
            progress_note=effective_note,
            evidence_note=payload.evidence_note,
            actor=admin.email,
            actor_user_id=admin.id,
        )
    except TaskNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except TaskDependencyBlockedError as exc:
        raise HTTPException(status_code=blocked_status_code, detail=str(exc))
    except TaskValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except TaskConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc))


@router.patch(
    "/tasks/{task_id}/status",
    response_model=schemas.TaskStatusUpdateResponse,
    dependencies=[Depends(rate_limit("tasks-write", max_requests=60, window_seconds=60))],
)
def patch_task_status(
    task_id: str,
    payload: schemas.TaskStatusUpdateRequest,
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Update child task status/progress, enforcing dependency blocks and auto-unblocking downstream tasks."""
    return _handle_task_status_update(task_id, payload, db, admin, blocked_status_code=400)


@router.post(
    "/tasks/{task_id}/status",
    response_model=schemas.TaskStatusUpdateResponse,
    dependencies=[Depends(rate_limit("tasks-write", max_requests=60, window_seconds=60))],
)
def post_task_status(
    task_id: str,
    payload: schemas.TaskStatusUpdateRequest,
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """POST alias for child task status updates (returns 409 Conflict when blocked by prerequisites)."""
    return _handle_task_status_update(task_id, payload, db, admin, blocked_status_code=409)


@router.post(
    "/tasks/{task_id}/transfer",
    response_model=schemas.TaskTransferResponse,
    dependencies=[Depends(rate_limit("tasks-write", max_requests=40, window_seconds=60))],
)
def post_task_transfer(
    task_id: str,
    payload: schemas.TaskTransferRequest,
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Transfer a child task between departments with A -> B -> A loop detection & senior escalation."""
    cleaned_tid = (task_id or "").strip().upper()
    if cleaned_tid.isdigit():
        cleaned_tid = f"TSK-{int(cleaned_tid):04d}"
    task_row = db.query(models.GrievanceTask).filter(models.GrievanceTask.task_id == cleaned_tid).first()
    if not task_row:
        raise HTTPException(status_code=404, detail=f"Task {cleaned_tid} not found")
    grievance = _resolve_grievance(db, str(task_row.grievance_id))
    _ensure_task_access(db, admin, grievance, allow_citizen_read=False)
    _ensure_task_mutation_scope(db, admin, task_row)

    target_ref = (payload.to_department_id or payload.to_department or "").strip()
    try:
        return transfer_task(
            db,
            cleaned_tid,
            to_department_id=target_ref,
            reason=payload.reason,
            from_department_id=payload.from_department_id,
            actor=admin.email,
            actor_user_id=admin.id,
        )
    except TaskNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except TaskValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except TaskConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
