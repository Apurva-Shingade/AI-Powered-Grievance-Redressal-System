"""API endpoints for Extension 06: Recurring Hotspots & Root-Cause Analysis."""

from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.auth.dependencies import get_admin_authority, require_admin, require_district_admin
from app.core.resilience import rate_limit
from app.db import models, schemas
from app.db.connection import get_db
from app.services.hotspot_analyzer import (
    DEFAULT_MIN_INCIDENTS,
    DEFAULT_MIN_RECURRENCE_GAP_DAYS,
    HotspotNotFoundError,
    generate_grouped_root_cause_report,
    get_hotspots_analysis,
    list_groupable_complaints,
    review_hotspot,
    schedule_hotspot_inspection,
    seed_hotspot_demo_pair,
)
from app.services.task_orchestrator import authority_to_department_ids


router = APIRouter(prefix="/api/hotspots", tags=["Recurring Hotspots & Root-Cause Analysis"])


def _allowed_hotspot_categories(db: Session, authority: models.Authority) -> Optional[set[str]]:
    """Return lowercase category names allowed for a subordinate admin authority, or None for District."""
    if authority.tier_level == "DISTRICT":
        return None
    allowed_auth_ids = {authority.id}
    if authority.tier_level == "TAHSIL":
        children = db.query(models.Authority.id).filter(
            models.Authority.parent_authority_id == authority.id,
            models.Authority.tier_level == "LOCAL_BODY",
        ).all()
        allowed_auth_ids.update(cid for (cid,) in children)

    dept_ids: set[str] = set()
    for auth_id in allowed_auth_ids:
        dept_ids.update(authority_to_department_ids(auth_id))

    allowed_cats: set[str] = set()
    if dept_ids:
        rules = db.query(models.CategoryPolicyRule.category_name).filter(
            models.CategoryPolicyRule.department_id.in_(dept_ids)
        ).all()
        allowed_cats.update(cat.strip().casefold() for (cat,) in rules if cat)
        depts = db.query(models.DepartmentDirectory.department_name).filter(
            models.DepartmentDirectory.department_id.in_(dept_ids)
        ).all()
        allowed_cats.update(name.strip().casefold() for (name,) in depts if name)

    auth_rows = db.query(models.Authority).filter(models.Authority.id.in_(allowed_auth_ids)).all()
    for auth in auth_rows:
        if auth.department:
            allowed_cats.add(auth.department.strip().casefold())
        if auth.name:
            allowed_cats.add(auth.name.strip().casefold())
    return allowed_cats


def _hotspot_in_scope(item: dict, allowed_cats: Optional[set[str]], authority: models.Authority) -> bool:
    if allowed_cats is None or authority.tier_level == "DISTRICT":
        return True
    taluka_val = (item.get("taluka") or "").strip().casefold()
    if authority.tier_level == "TAHSIL" and taluka_val and taluka_val in authority.name.casefold():
        return True
    cats = [str(c).strip().casefold() for c in (item.get("categories_involved") or [])]
    group_val = str(item.get("category_group") or "").strip().casefold()
    for candidate in [*cats, group_val]:
        if not candidate:
            continue
        if candidate in allowed_cats:
            return True
        if any(token in candidate or candidate in token for token in allowed_cats if len(token) >= 4):
            return True
    return False


def _filter_hotspot_result(db: Session, result: dict, authority: models.Authority) -> dict:
    allowed_cats = _allowed_hotspot_categories(db, authority)
    if allowed_cats is None:
        return result
    recurring = [
        item for item in (result.get("recurring_hotspots") or [])
        if _hotspot_in_scope(item, allowed_cats, authority)
    ]
    singles = [
        item for item in (result.get("single_incident_clusters") or [])
        if _hotspot_in_scope(item, allowed_cats, authority)
    ]
    return {
        **result,
        "recurring_hotspots": recurring,
        "single_incident_clusters": singles,
        "recurring_hotspot_count": len(recurring),
        "single_incident_cluster_count": len(singles),
    }


def _assert_hotspot_in_scope(db: Session, hotspot_id: str, authority: models.Authority) -> None:
    if authority.tier_level == "DISTRICT":
        return
    allowed_cats = _allowed_hotspot_categories(db, authority)
    analysis = get_hotspots_analysis(db, include_history=True, include_dismissed=True)
    all_items = [
        *(analysis.get("recurring_hotspots") or []),
        *(analysis.get("single_incident_clusters") or []),
    ]
    match = next((item for item in all_items if item.get("hotspot_id") == hotspot_id), None)
    if match is None:
        raise HTTPException(status_code=404, detail=f"Hotspot {hotspot_id} not found")
    if not _hotspot_in_scope(match, allowed_cats, authority):
        raise HTTPException(status_code=403, detail="This hotspot falls outside your authority jurisdiction.")


@router.get(
    "/analysis",
    response_model=schemas.HotspotAnalysisResponse,
    dependencies=[Depends(rate_limit("hotspots-read", max_requests=90, window_seconds=60))],
)
def read_hotspots_analysis(
    include_history: bool = Query(default=True),
    min_gap_days: int = Query(default=DEFAULT_MIN_RECURRENCE_GAP_DAYS, ge=1, le=365),
    min_incidents: int = Query(default=DEFAULT_MIN_INCIDENTS, ge=2, le=20),
    radius_km: float = Query(default=1.0, ge=0.05, le=25.0),
    include_dismissed: bool = Query(default=False),
    pattern: Literal["ALL", "RECURRING_HOTSPOT", "SINGLE_INCIDENT_CLUSTER"] = Query(default="ALL"),
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Return deduplicated Single Incident Clusters cleanly separated from post-repair Recurring Hotspots."""
    authority = get_admin_authority(db, admin)
    result = get_hotspots_analysis(
        db,
        include_history=include_history,
        min_gap_days=min_gap_days,
        min_incidents=min_incidents,
        radius_km=radius_km,
        include_dismissed=include_dismissed,
    )
    result = _filter_hotspot_result(db, result, authority)
    if pattern == "RECURRING_HOTSPOT":
        result = {**result, "single_incident_clusters": []}
    elif pattern == "SINGLE_INCIDENT_CLUSTER":
        result = {**result, "recurring_hotspots": []}
    return result


@router.post(
    "/{hotspot_id}/review",
    response_model=schemas.ScheduleInspectionResponse,
    dependencies=[Depends(rate_limit("hotspots-write", max_requests=30, window_seconds=60))],
)
def review_hotspot_route(
    hotspot_id: str,
    payload: schemas.HotspotReviewRequest,
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Persist officer decision (`INSPECTION_APPROVED` or `DISMISSED_FALSE_POSITIVE`) + HUMAN_OFFICER audit log."""
    authority = get_admin_authority(db, admin)
    _assert_hotspot_in_scope(db, hotspot_id, authority)
    try:
        return review_hotspot(
            db,
            hotspot_id,
            decision=payload.decision,
            admin=admin,
            officer_note=payload.officer_note,
            inspection_plan=payload.inspection_plan,
        )
    except HotspotNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post(
    "/{hotspot_id}/schedule-inspection",
    response_model=schemas.ScheduleInspectionResponse,
    dependencies=[Depends(rate_limit("hotspots-write", max_requests=30, window_seconds=60))],
)
def approve_hotspot_inspection(
    hotspot_id: str,
    payload: Optional[schemas.ScheduleInspectionRequest] = Body(default=None),
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Approve an AI-proposed preventive inspection and record an INSPECTION_APPROVED audit entry."""
    authority = get_admin_authority(db, admin)
    _assert_hotspot_in_scope(db, hotspot_id, authority)
    try:
        return schedule_hotspot_inspection(
            db,
            hotspot_id,
            admin=admin,
            notes=payload.notes if payload else None,
            inspection_plan=payload.inspection_plan if payload else None,
        )
    except HotspotNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post(
    "/seed-demo",
    response_model=schemas.SeedHotspotDemoResponse,
    dependencies=[Depends(rate_limit("hotspots-write", max_requests=15, window_seconds=60))],
)
def seed_hotspots_demo_route(
    payload: Optional[schemas.SeedHotspotDemoRequest] = Body(default=None),
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Idempotently ensure one Single Leak Burst (Pattern A) and one Recurring Hotspot (Pattern B) exist."""
    require_district_admin(db, admin)
    return seed_hotspot_demo_pair(
        db,
        actor_user=admin,
        client_request_id=payload.client_request_id if payload else None,
    )


@router.get(
    "/groupable-cases",
    response_model=list[schemas.GroupableComplaintItem],
    dependencies=[Depends(rate_limit("hotspots-read", max_requests=60, window_seconds=60))],
)
def read_groupable_complaints(
    search: Optional[str] = Query(default=None, max_length=120),
    limit: int = Query(default=80, ge=1, le=200),
    db: Session = Depends(get_db),
    _admin: models.User = Depends(require_admin),
):
    """List recent complaints so officers can manually group cross-category cases into a root-cause report."""
    return list_groupable_complaints(db, search=search, limit=limit)


@router.post(
    "/group-report",
    response_model=schemas.GroupedRootCauseReportResponse,
    dependencies=[Depends(rate_limit("hotspots-write", max_requests=25, window_seconds=60))],
)
def create_grouped_root_cause_report(
    payload: schemas.GroupHotspotReportRequest,
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Group selected complaints and generate a tentative Root-Cause & Preventive Inspection report."""
    try:
        return generate_grouped_root_cause_report(
            db,
            grievance_refs=payload.grievance_ids,
            admin=admin,
            title=payload.title,
            locality=payload.locality,
            officer_note=payload.officer_note,
            use_ai=payload.use_ai,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except HotspotNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
