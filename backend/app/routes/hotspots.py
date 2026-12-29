"""API endpoints for Extension 06: Recurring Hotspots & Root-Cause Analysis."""

from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.auth.dependencies import require_admin
from app.core.resilience import rate_limit
from app.db import models, schemas
from app.db.connection import get_db
from app.services.hotspot_analyzer import (
    DEFAULT_MIN_RECURRENCE_GAP_DAYS,
    HotspotNotFoundError,
    get_hotspots_analysis,
    schedule_hotspot_inspection,
    seed_hotspot_demo_pair,
)


router = APIRouter(prefix="/api/hotspots", tags=["Recurring Hotspots & Root-Cause Analysis"])


@router.get(
    "/analysis",
    response_model=schemas.HotspotAnalysisResponse,
    dependencies=[Depends(rate_limit("hotspots-read", max_requests=90, window_seconds=60))],
)
def read_hotspots_analysis(
    include_history: bool = Query(default=True),
    min_gap_days: int = Query(default=DEFAULT_MIN_RECURRENCE_GAP_DAYS, ge=1, le=365),
    pattern: Literal["ALL", "RECURRING_HOTSPOT", "SINGLE_INCIDENT_CLUSTER"] = Query(default="ALL"),
    db: Session = Depends(get_db),
    _admin: models.User = Depends(require_admin),
):
    """Return deduplicated Single Incident Clusters cleanly separated from post-repair Recurring Hotspots."""
    result = get_hotspots_analysis(
        db,
        include_history=include_history,
        min_gap_days=min_gap_days,
    )
    if pattern == "RECURRING_HOTSPOT":
        result = {**result, "single_incident_clusters": []}
    elif pattern == "SINGLE_INCIDENT_CLUSTER":
        result = {**result, "recurring_hotspots": []}
    return result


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
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    """Idempotently ensure one Single Leak Burst (Pattern A) and one Recurring Hotspot (Pattern B) exist."""
    return seed_hotspot_demo_pair(db, actor_user=admin)
