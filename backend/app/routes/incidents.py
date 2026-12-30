from datetime import datetime
import re
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session, joinedload, selectinload

from app.auth.dependencies import get_admin_authority, get_current_user, require_admin
from app.db import models, schemas
from app.db.connection import get_db
from app.routes.grievance import _ensure_admin_scope, _number_or_none, _post_mutation_dispatch
from app.services.case_memory_service import index_case, index_incident
from app.services.incident_service import (
    format_incident_code,
    format_ticket_code,
    propagate_incident_status,
)
from app.services.sla_predictor import _detect_recurrence_map

router = APIRouter(prefix="/incidents", tags=["Root Incidents & Clustering"])
_INCIDENT_CODE_RE = re.compile(r"^INC-?(\d+)$", re.IGNORECASE)


def _incident_query(db: Session):
    return db.query(models.RootIncident).options(
        joinedload(models.RootIncident.root_grievance)
        .joinedload(models.Grievance.triage)
        .joinedload(models.GrievanceTriage.authority),
        selectinload(models.RootIncident.members)
        .joinedload(models.IncidentMembership.grievance)
        .joinedload(models.Grievance.triage)
        .joinedload(models.GrievanceTriage.authority),
    )


def resolve_root_incident(db: Session, root_incident_id: str) -> models.RootIncident:
    raw = (root_incident_id or "").strip()
    if not raw:
        raise HTTPException(status_code=404, detail="Root incident not found")
    incident = _incident_query(db).filter(models.RootIncident.incident_code.ilike(raw)).first()
    if incident:
        return incident

    numeric_id: Optional[int] = None
    if raw.isdigit():
        numeric_id = int(raw)
    else:
        match = _INCIDENT_CODE_RE.match(raw)
        if match:
            numeric_id = int(match.group(1))
    if numeric_id is not None:
        incident = _incident_query(db).filter(models.RootIncident.id == numeric_id).first()
        if incident:
            return incident
    raise HTTPException(status_code=404, detail="Root incident not found")


def _incident_payload(
    incident: models.RootIncident,
    *,
    is_admin: bool = True,
    viewer_user_id: Optional[int] = None,
    recurrence_info: tuple[bool, int, Optional[str]] | None = None,
) -> dict:
    root_g = incident.root_grievance
    root_triage = root_g.triage if root_g else None
    root_auth = root_triage.authority if root_triage else None
    incident_code = incident.incident_code or format_incident_code(incident.id)
    work_order_id = incident.work_order_id or (root_triage.work_order_id if root_triage else None)

    members = sorted(
        [m for m in (incident.members or []) if m.grievance is not None],
        key=lambda m: (m.grievance_id != incident.root_grievance_id, m.created_at, m.id),
    )
    linked_items = []
    for member in members:
        g = member.grievance
        triage = g.triage
        authority = triage.authority if triage else None
        is_root = g.id == incident.root_grievance_id
        can_read_full = is_admin or (viewer_user_id is not None and g.user_id == viewer_user_id)
        linked_items.append(
            {
                "id": g.id,
                "grievance_id": format_ticket_code(g.id),
                "ticket_id": format_ticket_code(g.id),
                "title": (triage.title if triage else None) if can_read_full else "Citizen Report",
                "description": g.description if can_read_full else "Private citizen report linked to this active incident",
                "category": g.category,
                "priority": g.priority,
                "status": g.status,
                "ward": (triage.ward if triage else None) or g.region,
                "region": g.region,
                "latitude": _number_or_none(g.latitude) if can_read_full else None,
                "longitude": _number_or_none(g.longitude) if can_read_full else None,
                "assigned_authority_id": triage.assigned_authority_id if triage else None,
                "assigned_authority_name": authority.name if authority else None,
                "is_root": is_root,
                "semantic_score": member.semantic_score if member.semantic_score is not None else member.similarity_score,
                "distance_km": member.distance_km,
                "hours_apart": member.hours_apart,
                "geo_match_mode": member.geo_match_mode or ("root" if is_root else None),
                "matched_factors": member.matched_factors or [],
                "created_at": g.created_at,
            }
        )

    return {
        "root_incident_id": incident_code,
        "numeric_id": incident.id,
        "root_grievance_id": incident.root_grievance_id,
        "root_ticket_id": format_ticket_code(incident.root_grievance_id),
        "status": incident.status,
        "linked_reports_count": max(incident.linked_count or 1, len(linked_items), 1),
        "category": incident.category or (root_g.category if root_g else None),
        "ward": incident.ward or ((root_triage.ward if root_triage else None) or (root_g.region if root_g else None)),
        "latitude": incident.latitude if incident.latitude is not None else (_number_or_none(root_g.latitude) if root_g else None),
        "longitude": incident.longitude if incident.longitude is not None else (_number_or_none(root_g.longitude) if root_g else None),
        "created_at": incident.created_at,
        "updated_at": incident.updated_at,
        "is_recurring": bool(recurrence_info[0]) if recurrence_info else False,
        "recurrence_count": int(recurrence_info[1]) if recurrence_info else 0,
        "recurrence_reason": recurrence_info[2] if recurrence_info else None,
        "work_order": {
            "work_order_id": work_order_id,
            "authority_id": root_triage.assigned_authority_id if root_triage else None,
            "authority_name": root_auth.name if root_auth else None,
            "sla_eta": root_triage.sla_eta if root_triage else None,
            "status": incident.status,
        },
        "linked_grievances": linked_items,
    }


@router.get("", response_model=list[schemas.RootIncidentResponse])
def list_incidents(
    response: Response,
    status_filter: Optional[str] = Query(default=None, alias="status"),
    limit: int = Query(default=25, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    authority = get_admin_authority(db, admin)
    query = _incident_query(db)
    count_query = db.query(models.RootIncident.id)
    if status_filter:
        clean_st = status_filter.strip().upper()
        query = query.filter(models.RootIncident.status == clean_st)
        count_query = count_query.filter(models.RootIncident.status == clean_st)

    if authority.tier_level == "LOCAL_BODY":
        query = query.join(models.Grievance, models.Grievance.id == models.RootIncident.root_grievance_id).join(
            models.GrievanceTriage, models.GrievanceTriage.grievance_id == models.Grievance.id
        ).filter(models.GrievanceTriage.assigned_authority_id == authority.id)
        count_query = count_query.join(models.Grievance, models.Grievance.id == models.RootIncident.root_grievance_id).join(
            models.GrievanceTriage, models.GrievanceTriage.grievance_id == models.Grievance.id
        ).filter(models.GrievanceTriage.assigned_authority_id == authority.id)
    elif authority.tier_level == "TAHSIL":
        child_ids = [
            child_id
            for (child_id,) in db.query(models.Authority.id).filter(
                models.Authority.parent_authority_id == authority.id,
                models.Authority.tier_level == "LOCAL_BODY",
            ).all()
        ]
        allowed_ids = [authority.id, *child_ids]
        query = query.join(models.Grievance, models.Grievance.id == models.RootIncident.root_grievance_id).join(
            models.GrievanceTriage, models.GrievanceTriage.grievance_id == models.Grievance.id
        ).filter(models.GrievanceTriage.assigned_authority_id.in_(allowed_ids))
        count_query = count_query.join(models.Grievance, models.Grievance.id == models.RootIncident.root_grievance_id).join(
            models.GrievanceTriage, models.GrievanceTriage.grievance_id == models.Grievance.id
        ).filter(models.GrievanceTriage.assigned_authority_id.in_(allowed_ids))

    response.headers["X-Total-Count"] = str(count_query.count())

    rows = (
        query.order_by(models.RootIncident.updated_at.desc(), models.RootIncident.id.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    root_grievances = [item.root_grievance for item in rows if item.root_grievance is not None]
    rec_map = _detect_recurrence_map(db, root_grievances, now=datetime.utcnow()) if root_grievances else {}
    return [
        _incident_payload(
            item,
            is_admin=True,
            recurrence_info=rec_map.get(item.root_grievance_id),
        )
        for item in rows
    ]


@router.get("/{root_incident_id}", response_model=schemas.RootIncidentResponse)
def get_incident_detail(
    root_incident_id: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    incident = resolve_root_incident(db, root_incident_id)
    root_g = incident.root_grievance
    rec_map = _detect_recurrence_map(db, [root_g], now=datetime.utcnow()) if root_g else {}
    rec_info = rec_map.get(incident.root_grievance_id)
    if current_user.role == models.UserRole.admin:
        if root_g:
            _ensure_admin_scope(root_g, current_user, db)
        return _incident_payload(incident, is_admin=True, recurrence_info=rec_info)

    owns_member = any(
        m.grievance and m.grievance.user_id == current_user.id for m in (incident.members or [])
    )
    if not owns_member:
        raise HTTPException(status_code=404, detail="Root incident not found")
    return _incident_payload(
        incident,
        is_admin=False,
        viewer_user_id=current_user.id,
        recurrence_info=rec_info,
    )


def _apply_incident_fanout(
    db: Session,
    incident: models.RootIncident,
    payload: schemas.IncidentStatusUpdate,
    admin: models.User,
    background_tasks: BackgroundTasks,
) -> dict:
    root_g = incident.root_grievance
    if root_g:
        actor_authority = _ensure_admin_scope(root_g, admin, db)
        triage = root_g.triage
        if actor_authority.tier_level != "DISTRICT" and triage and triage.assigned_authority_id != actor_authority.id:
            raise HTTPException(status_code=403, detail="Only the assigned authority may update this incident")
        if (
            (payload.status or "").strip().upper() in {"RESOLVED", "CLOSED"}
            and actor_authority.tier_level != "DISTRICT"
            and not actor_authority.is_apex
        ):
            raise HTTPException(
                status_code=403,
                detail="Only the District Authority (Rank #1) can resolve or close an incident cluster. Lower authorities must upload a repair proof image for AI verification and District approval.",
            )

    try:
        updated_grievances = propagate_incident_status(
            db,
            incident,
            payload.status,
            actor=admin.email,
            actor_user_id=admin.id,
            resolution_note=payload.resolution_note,
        )
    except ValueError as exc:
        detail = str(exc)
        status_code = (
            400
            if ("resolution note" in detail.lower() or "required child task" in detail.lower())
            else 422
        )
        raise HTTPException(status_code=status_code, detail=detail)

    db.commit()
    incident = resolve_root_incident(db, incident.incident_code or str(incident.id))

    if incident.root_grievance:
        rg = incident.root_grievance
        index_incident(
            root_incident_id=incident.id,
            incident_code=incident.incident_code,
            description=rg.description,
            category=incident.category or rg.category,
            region=rg.region,
            ward=incident.ward or (rg.triage.ward if rg.triage else None),
            status=incident.status,
        )
    for item in updated_grievances:
        index_case(
            grievance_id=item.id,
            description=item.description,
            category=item.category,
            region=item.region,
            ward=item.triage.ward if item.triage else None,
            status=item.status,
        )
        background_tasks.add_task(
            _post_mutation_dispatch,
            "STATUS_UPDATED",
            format_ticket_code(item.id),
            item.triage.assigned_authority_id if item.triage else None,
        )
    return _incident_payload(incident, is_admin=True)


@router.patch("/{root_incident_id}/status", response_model=schemas.RootIncidentResponse)
@router.put("/{root_incident_id}/status", response_model=schemas.RootIncidentResponse)
def update_incident_status(
    root_incident_id: str,
    payload: schemas.IncidentStatusUpdate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    incident = resolve_root_incident(db, root_incident_id)
    return _apply_incident_fanout(db, incident, payload, admin, background_tasks)


@router.patch("/work-orders/{work_order_id}/status", response_model=schemas.RootIncidentResponse)
@router.put("/work-orders/{work_order_id}/status", response_model=schemas.RootIncidentResponse)
def update_work_order_status(
    work_order_id: str,
    payload: schemas.IncidentStatusUpdate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    cleaned_wo = (work_order_id or "").strip()
    incident = _incident_query(db).filter(models.RootIncident.work_order_id == cleaned_wo).first()
    if not incident:
        triage = db.query(models.GrievanceTriage).filter(models.GrievanceTriage.work_order_id == cleaned_wo).first()
        if triage and triage.grievance and triage.grievance.root_incident_id:
            incident = _incident_query(db).filter(models.RootIncident.id == triage.grievance.root_incident_id).first()
    if not incident:
        raise HTTPException(status_code=404, detail="Work order or linked root incident not found")
    return _apply_incident_fanout(db, incident, payload, admin, background_tasks)
