from datetime import datetime, timedelta
import logging
import secrets
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Body, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session, joinedload, selectinload

from app.auth.dependencies import get_admin_authority, get_current_user, require_admin
from app.core.resilience import rate_limit
from app.db import models, schemas
from app.db.connection import get_db
from app.services.analytics_service import invalidate_analytics_cache
from app.services.authority_service import get_cached_public_authorities
from app.services.gemini_service import generate_solution
from app.services.geocode_service import get_location
from app.services.triage_service import classify_grievance


logger = logging.getLogger(__name__)
router = APIRouter(prefix="/grievance", tags=["Grievance"])
AI_ACTOR = "AI_SYSTEM"
STATUS_VALUES = {
    "Pending",
    "Escalated to Rank #1",
    "AI Auto-Dispatched",
    "Transferred",
    "In Progress",
    "Resolved",
}


def _record_action(
    db: Session,
    grievance_id: int,
    actor: str,
    action: str,
    details: dict,
    actor_user_id: Optional[int] = None,
) -> None:
    db.add(
        models.GrievanceAction(
            grievance_id=grievance_id,
            actor=actor,
            actor_user_id=actor_user_id,
            action=action,
            details=details,
        )
    )


def _post_mutation_dispatch(event: str, ticket_id: str, authority_id: Optional[str]) -> None:
    """Offloaded post-response hook: invalidate derived analytics caches & log dispatch."""
    invalidate_analytics_cache()
    logger.info("background_dispatch event=%s ticket=%s authority=%s", event, ticket_id, authority_id)


def _number_or_none(value):
    try:
        return float(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _grievance_query(db: Session):
    """Base query with eager-loaded triage, authority, actions, and checklist to avoid N+1 SQL."""
    return db.query(models.Grievance).options(
        joinedload(models.Grievance.triage).joinedload(models.GrievanceTriage.authority),
        selectinload(models.Grievance.actions),
        selectinload(models.Grievance.checklist_items),
    )


def _grievance_payload(grievance: models.Grievance) -> dict:
    triage = grievance.triage
    authority = triage.authority if triage else None
    transfers = []
    for action in reversed(grievance.actions):
        if action.action not in {"TRANSFERRED", "AUTHORITY_REMOVED_REASSIGNED"}:
            continue
        detail = action.details or {}
        transfers.append(
            {
                "from": detail.get("from", ""),
                "to": detail.get("to", ""),
                "note": detail.get("note", ""),
                "at": action.created_at,
            }
        )
    checklist = [
        {
            "id": item.item_key,
            "label": item.label,
            "completed": item.completed,
            "completed_at": item.completed_at,
        }
        for item in grievance.checklist_items
    ]
    return {
        "id": grievance.id,
        "ticket_id": f"GRV-{grievance.id:06d}",
        "description": grievance.description,
        "category": grievance.category,
        "priority": grievance.priority,
        "region": grievance.region,
        "latitude": _number_or_none(grievance.latitude),
        "longitude": _number_or_none(grievance.longitude),
        "solution": grievance.solution,
        "status": grievance.status,
        "created_at": grievance.created_at,
        "tier": triage.tier if triage else None,
        "tier_label": triage.tier_label if triage else None,
        "title": triage.title if triage else None,
        "assigned_authority_id": triage.assigned_authority_id if triage else None,
        "assigned_authority_name": authority.name if authority else None,
        "assigned_rank": authority.rank if authority else None,
        "transfer_history": transfers,
        "ward": triage.ward if triage else None,
        "landmark": triage.landmark if triage else None,
        "pin_code": triage.pin_code if triage else None,
        "source": triage.source if triage else None,
        "language": triage.language if triage else None,
        "ai_reasoning": triage.ai_reasoning if triage else None,
        "confidence": triage.confidence if triage else None,
        "action_plan": triage.action_plan if triage else None,
        "work_order_id": triage.work_order_id if triage else None,
        "sla_eta": triage.sla_eta if triage else None,
        "transferred_at": triage.transferred_at if triage else None,
        "sla_due_at": triage.sla_due_at if triage else None,
        "resolved_at": triage.resolved_at if triage else None,
        "checklist": checklist,
        "solved_by_local_body": triage.solved_by_local_body if triage else False,
        "resolution_note": triage.resolution_note if triage else None,
    }


def _get_grievance(db: Session, grievance_id: int) -> models.Grievance:
    grievance = _grievance_query(db).filter(models.Grievance.id == grievance_id).first()
    if not grievance:
        raise HTTPException(status_code=404, detail="Grievance not found")
    return grievance


def _ensure_owner_or_admin(grievance: models.Grievance, user: models.User) -> None:
    if user.role != models.UserRole.admin and grievance.user_id != user.id:
        raise HTTPException(status_code=404, detail="Grievance not found")


def _ensure_admin_scope(grievance: models.Grievance, admin: models.User, db: Session) -> models.Authority:
    authority = get_admin_authority(db, admin)
    if authority.tier_level == "DISTRICT":
        return authority
    assigned_id = grievance.triage.assigned_authority_id if grievance.triage else None
    allowed_ids = {authority.id}
    if authority.tier_level == "TAHSIL":
        children = db.query(models.Authority.id).filter(
            models.Authority.parent_authority_id == authority.id,
            models.Authority.tier_level == "LOCAL_BODY",
        ).all()
        allowed_ids.update(child_id for (child_id,) in children)
    if assigned_id not in allowed_ids:
        raise HTTPException(status_code=404, detail="Grievance not found")
    return authority


@router.post(
    "/submit",
    response_model=schemas.GrievanceResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("grievance-submit", max_requests=15, window_seconds=60))],
)
def submit_grievance(
    payload: schemas.GrievanceCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    if current_user.role != models.UserRole.user:
        raise HTTPException(status_code=403, detail="Citizen account required to submit a grievance")
    authorities = get_cached_public_authorities(db)
    triage = classify_grievance(
        payload.description,
        authorities=authorities or None,
        region=payload.ward or payload.region,
    )
    authority_id = triage["suggestedAuthorityId"]
    assigned = next((a for a in authorities if a["id"] == authority_id), None)
    sla_hours = int((assigned or {}).get("sla_hours") or 24)

    is_routine = triage["tier"] == "TYPE_2_AUTOMATED"
    work_order_id = f"WO-{secrets.token_hex(3).upper()}" if is_routine else None
    status_value = "AI Auto-Dispatched" if is_routine else triage["status"]
    action_plan = triage["actionPlan"]
    if work_order_id:
        action_plan = f"Automated Work Order {work_order_id}: {action_plan}"

    region = payload.ward or payload.region or triage["region"]
    latitude = payload.latitude
    longitude = payload.longitude
    if (latitude is None or longitude is None) and region != "Unknown":
        coordinates = get_location(region)
        latitude = latitude if latitude is not None else coordinates.get("lat")
        longitude = longitude if longitude is not None else coordinates.get("lng")
    solution = generate_solution(triage["title"], payload.description, triage["category"])
    grievance = models.Grievance(
        description=payload.description,
        category=triage["category"],
        priority=triage["priority"],
        region=region,
        latitude=str(latitude) if latitude is not None else None,
        longitude=str(longitude) if longitude is not None else None,
        solution=solution,
        status=status_value,
        user_id=current_user.id,
    )

    try:
        db.add(grievance)
        db.flush()
        ticket_id = f"GRV-{grievance.id:06d}"
        grievance.triage = models.GrievanceTriage(
            tier=triage["tier"],
            tier_label=triage["tierLabel"],
            title=triage["title"] or payload.description[:74],
            assigned_authority_id=authority_id,
            confidence=triage["confidence"],
            ai_reasoning=triage["aiReasoning"],
            action_plan=action_plan,
            work_order_id=work_order_id,
            sla_eta=triage["slaEta"],
            source=payload.source,
            language=payload.language,
            ward=payload.ward,
            landmark=payload.landmark,
            pin_code=payload.pin_code,
            sla_due_at=datetime.utcnow() + timedelta(hours=sla_hours),
        )
        actions = [
            models.GrievanceAction(
                grievance_id=grievance.id,
                actor=current_user.email,
                actor_user_id=current_user.id,
                action="GRIEVANCE_SUBMITTED",
                details={"ticket_id": ticket_id},
            ),
            models.GrievanceAction(
                grievance_id=grievance.id,
                actor=AI_ACTOR,
                action="TRIAGE_COMPLETED",
                details={
                    "tier": triage["tier"],
                    "category": triage["category"],
                    "priority": triage["priority"],
                    "confidence": triage["confidence"],
                    "status": status_value,
                },
            ),
            models.GrievanceAction(
                grievance_id=grievance.id,
                actor=AI_ACTOR,
                action="AUTHORITY_ASSIGNED",
                details={"authority_id": authority_id, "work_order_id": work_order_id},
            ),
            models.GrievanceAction(
                grievance_id=grievance.id,
                actor=AI_ACTOR,
                action="SOLUTION_DRAFTED",
                details={"solution": solution},
            ),
        ]
        if work_order_id:
            actions.append(
                models.GrievanceAction(
                    grievance_id=grievance.id,
                    actor=AI_ACTOR,
                    action="WORK_ORDER_CREATED",
                    details={"work_order_id": work_order_id, "authority_id": authority_id},
                )
            )

        if triage["tier"] != "TYPE_3_INVALID":
            labels = [
                "Verify exact location and reported issue",
                "Assign field staff and confirm readiness",
                "Record inspection and recommended corrective action",
                "Confirm resolution with the complainant",
            ]
            db.add_all(
                models.GrievanceChecklistItem(
                    grievance_id=grievance.id,
                    item_key=f"chk-{index}",
                    label=label,
                    completed=False,
                )
                for index, label in enumerate(labels, start=1)
            )
            actions.append(
                models.GrievanceAction(
                    grievance_id=grievance.id,
                    actor=AI_ACTOR,
                    action="CHECKLIST_CREATED",
                    details={"items": len(labels)},
                )
            )
        db.add_all(actions)
        db.commit()
        grievance = _get_grievance(db, grievance.id)
    except HTTPException:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        raise HTTPException(status_code=500, detail="Could not submit grievance")

    background_tasks.add_task(_post_mutation_dispatch, "SUBMITTED", f"GRV-{grievance.id:06d}", authority_id)
    return _grievance_payload(grievance)


@router.get("/my-grievances", response_model=list[schemas.GrievanceResponse])
def get_my_grievances(
    response: Response,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    base = _grievance_query(db).filter(models.Grievance.user_id == current_user.id)
    total = db.query(models.Grievance.id).filter(models.Grievance.user_id == current_user.id).count()
    response.headers["X-Total-Count"] = str(total)
    grievances = (
        base.order_by(models.Grievance.created_at.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    return [_grievance_payload(item) for item in grievances]


@router.get("/all", response_model=list[schemas.GrievanceResponse])
def get_all_grievances(
    response: Response,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    authority = get_admin_authority(db, admin)
    query = _grievance_query(db)
    count_query = db.query(models.Grievance.id)
    if authority.tier_level == "LOCAL_BODY":
        query = query.join(models.GrievanceTriage).filter(
            models.GrievanceTriage.assigned_authority_id == authority.id
        )
        count_query = count_query.join(models.GrievanceTriage).filter(
            models.GrievanceTriage.assigned_authority_id == authority.id
        )
    elif authority.tier_level == "TAHSIL":
        child_ids = [
            child_id
            for (child_id,) in db.query(models.Authority.id).filter(
                models.Authority.parent_authority_id == authority.id,
                models.Authority.tier_level == "LOCAL_BODY",
            ).all()
        ]
        allowed_ids = [authority.id, *child_ids]
        query = query.join(models.GrievanceTriage).filter(
            models.GrievanceTriage.assigned_authority_id.in_(allowed_ids)
        )
        count_query = count_query.join(models.GrievanceTriage).filter(
            models.GrievanceTriage.assigned_authority_id.in_(allowed_ids)
        )
    response.headers["X-Total-Count"] = str(count_query.count())
    grievances = (
        query.order_by(models.Grievance.created_at.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    return [_grievance_payload(item) for item in grievances]


@router.get("/{grievance_id}", response_model=schemas.GrievanceResponse)
def get_grievance(
    grievance_id: int,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    grievance = _get_grievance(db, grievance_id)
    if current_user.role == models.UserRole.admin:
        _ensure_admin_scope(grievance, current_user, db)
    else:
        _ensure_owner_or_admin(grievance, current_user)
    return _grievance_payload(grievance)


@router.get("/{grievance_id}/actions", response_model=list[schemas.ActionResponse])
def get_grievance_actions(
    grievance_id: int,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    grievance = _get_grievance(db, grievance_id)
    if current_user.role == models.UserRole.admin:
        _ensure_admin_scope(grievance, current_user, db)
    else:
        _ensure_owner_or_admin(grievance, current_user)
    return grievance.actions


@router.put("/{grievance_id}/status", response_model=schemas.GrievanceResponse)
def update_grievance_status(
    grievance_id: int,
    background_tasks: BackgroundTasks,
    payload: Optional[schemas.StatusUpdate] = Body(default=None),
    status_query: Optional[str] = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    next_status = payload.status.strip() if payload else (status_query or "").strip()
    if next_status not in STATUS_VALUES:
        raise HTTPException(status_code=422, detail="Unsupported status")
    grievance = _get_grievance(db, grievance_id)
    triage = grievance.triage
    actor_authority = _ensure_admin_scope(grievance, admin, db)
    if actor_authority.tier_level != "DISTRICT" and triage and triage.assigned_authority_id != actor_authority.id:
        raise HTTPException(status_code=403, detail="Only the assigned authority may update this grievance")
    note = payload.resolution_note.strip() if payload and payload.resolution_note else None
    is_sensitive = bool(triage and triage.tier == "TYPE_1_SENSITIVE")
    if is_sensitive and next_status == "Resolved" and not note:
        raise HTTPException(
            status_code=400,
            detail="A human resolution note is required to resolve a sensitive grievance",
        )

    previous_status = grievance.status
    grievance.status = next_status
    if triage:
        if next_status == "Resolved":
            triage.resolved_at = triage.resolved_at or datetime.utcnow()
            triage.solved_by_local_body = bool(
                triage.authority and triage.authority.tier_level == "LOCAL_BODY"
            )
            if note:
                triage.resolution_note = note
        else:
            triage.resolved_at = None
            triage.solved_by_local_body = False
    _record_action(
        db,
        grievance.id,
        admin.email,
        "STATUS_UPDATED",
        {"from": previous_status, "to": next_status, "resolution_note": note},
        admin.id,
    )
    db.commit()
    grievance = _get_grievance(db, grievance.id)
    background_tasks.add_task(
        _post_mutation_dispatch,
        "STATUS_UPDATED",
        f"GRV-{grievance.id:06d}",
        triage.assigned_authority_id if triage else None,
    )
    return _grievance_payload(grievance)


@router.post("/{grievance_id}/transfer", response_model=schemas.GrievanceResponse)
def transfer_grievance(
    grievance_id: int,
    payload: schemas.TransferCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    grievance = _get_grievance(db, grievance_id)
    triage = grievance.triage
    actor_authority = _ensure_admin_scope(grievance, admin, db)
    if not triage:
        raise HTTPException(status_code=409, detail="Grievance has no triage record")
    if actor_authority.tier_level == "LOCAL_BODY":
        raise HTTPException(status_code=403, detail="Local Bodies cannot transfer grievances")
    if triage.assigned_authority_id != actor_authority.id:
        raise HTTPException(status_code=403, detail="Only the currently assigned authority may transfer this grievance")
    if grievance.status == "Resolved":
        raise HTTPException(status_code=409, detail="Resolved grievances cannot be transferred")

    current = triage.authority
    target = db.query(models.Authority).filter(models.Authority.id == payload.authority_id).first()
    if not target or not target.active:
        raise HTTPException(status_code=404, detail="Active target authority not found")
    current_level = current.tier_level if current else "DISTRICT"
    allowed = (current_level == "DISTRICT" and target.tier_level in {"TAHSIL", "LOCAL_BODY"}) or (
        current_level == "TAHSIL" and target.tier_level == "LOCAL_BODY"
    )
    if current_level == "TAHSIL" and target.parent_authority_id != current.id:
        allowed = False
    if not allowed:
        raise HTTPException(status_code=409, detail="Transfers must move down the authority hierarchy")

    now = datetime.utcnow()
    old_name = current.name if current else "District Authority"
    old_rank = current.rank if current else 1
    note = payload.note.strip() or f"Transferred to {target.name} for specialist handling."
    triage.assigned_authority_id = target.id
    triage.transferred_at = now
    triage.sla_eta = f"{target.sla_hours}h {target.tier_level.replace('_', ' ').title()} SLA"
    triage.sla_due_at = now + timedelta(hours=target.sla_hours)
    grievance.status = "Transferred"
    _record_action(
        db,
        grievance.id,
        admin.email,
        "TRANSFERRED",
        {
            "from": f"{old_name} (Rank #{old_rank:g})",
            "to": f"{target.name} (Rank #{target.rank:g})",
            "from_authority_id": current.id if current else None,
            "to_authority_id": target.id,
            "note": note,
        },
        admin.id,
    )
    db.commit()
    grievance = _get_grievance(db, grievance.id)
    background_tasks.add_task(_post_mutation_dispatch, "TRANSFERRED", f"GRV-{grievance.id:06d}", target.id)
    return _grievance_payload(grievance)


@router.patch("/{grievance_id}/checklist/{item_key}", response_model=schemas.GrievanceResponse)
def update_checklist_item(
    grievance_id: int,
    item_key: str,
    payload: schemas.ChecklistUpdate,
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    grievance = _get_grievance(db, grievance_id)
    triage = grievance.triage
    actor_authority = _ensure_admin_scope(grievance, admin, db)
    if actor_authority.tier_level != "DISTRICT" and actor_authority.id != (triage.assigned_authority_id if triage else None):
        raise HTTPException(status_code=403, detail="Only the assigned authority may update this checklist")
    if not triage or not triage.authority or triage.authority.tier_level != "LOCAL_BODY":
        raise HTTPException(status_code=409, detail="Checklist execution is assigned to a Local Body")
    item = next((value for value in grievance.checklist_items if value.item_key == item_key), None)
    if not item:
        raise HTTPException(status_code=404, detail="Checklist item not found")

    item.completed = payload.completed
    item.completed_at = datetime.utcnow() if payload.completed else None
    _record_action(
        db,
        grievance.id,
        admin.email,
        "CHECKLIST_UPDATED",
        {"item_key": item_key, "completed": payload.completed},
        admin.id,
    )
    # Checklist completion never resolves a case by itself.
    db.commit()
    grievance = _get_grievance(db, grievance.id)
    return _grievance_payload(grievance)


@router.post("/{grievance_id}/reopen", response_model=schemas.GrievanceResponse)
def reopen_grievance(
    grievance_id: int,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    grievance = _get_grievance(db, grievance_id)
    if user.role != models.UserRole.user or grievance.user_id != user.id:
        raise HTTPException(status_code=404, detail="Grievance not found")
    if grievance.status != "Resolved":
        raise HTTPException(status_code=409, detail="Only a resolved grievance can be disputed")
    district = db.query(models.Authority).filter(
        models.Authority.is_apex.is_(True), models.Authority.active.is_(True)
    ).first()
    if not district or not grievance.triage:
        raise HTTPException(status_code=409, detail="District review is unavailable")
    previous_status = grievance.status
    grievance.status = "Escalated to Rank #1"
    grievance.triage.assigned_authority_id = district.id
    grievance.triage.transferred_at = datetime.utcnow()
    grievance.triage.resolved_at = None
    grievance.triage.solved_by_local_body = False
    grievance.triage.sla_eta = f"{district.sla_hours}h Priority Re-Audit"
    grievance.triage.sla_due_at = datetime.utcnow() + timedelta(hours=district.sla_hours)
    _record_action(
        db,
        grievance.id,
        user.email,
        "CITIZEN_REOPENED",
        {"from": previous_status, "to": grievance.status, "authority_id": district.id},
        user.id,
    )
    db.commit()
    grievance = _get_grievance(db, grievance.id)
    background_tasks.add_task(_post_mutation_dispatch, "REOPENED", f"GRV-{grievance.id:06d}", district.id)
    return _grievance_payload(grievance)
