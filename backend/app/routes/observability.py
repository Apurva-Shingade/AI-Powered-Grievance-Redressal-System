from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.core.resilience import rate_limit
from app.db import schemas
from app.db.connection import get_db
from app.services.observability_service import (
    collect_public_traces,
    compute_observability_stats,
    is_langfuse_configured,
    is_public_traces_enabled,
)


router = APIRouter(prefix="/api/observability", tags=["Public Observability"])


@router.get(
    "/traces",
    response_model=schemas.PublicTraceListResponse,
    dependencies=[Depends(rate_limit("observability-public", max_requests=120, window_seconds=60))],
)
def list_public_traces(
    response: Response,
    policy_tier: Optional[str] = Query(default=None),
    decision: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None, max_length=120),
    limit: int = Query(default=50, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    """Public, unauthenticated, strictly PII-redacted trace explorer feed for HackFusion evaluation."""
    traces, total = collect_public_traces(
        db,
        policy_tier=policy_tier,
        decision=decision,
        q=q,
        limit=limit,
        offset=offset,
    )
    response.headers["X-Total-Count"] = str(total)
    return {
        "traces": traces,
        "total": total,
        "langfuse_configured": is_langfuse_configured(),
        "public_traces_enabled": is_public_traces_enabled(),
    }


@router.get(
    "/stats",
    response_model=schemas.ObservabilityStatsResponse,
    dependencies=[Depends(rate_limit("observability-public", max_requests=120, window_seconds=60))],
)
def get_public_observability_stats(db: Session = Depends(get_db)):
    """Public aggregate trace KPIs (total traces, average latency, success rate, tier breakdown)."""
    return compute_observability_stats(db)
