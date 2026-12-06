from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.auth.dependencies import require_admin, require_district_admin
from app.core.resilience import BulkheadFullError, analytics_bulkhead, app_cache, rate_limit
from app.db.connection import SessionLocal, get_db
from app.db.models import User
from app.services.analytics_service import generate_forecast, retrain_forecast_models
from app.services.hotspot_service import detect_hotspots
from app.services.hotspot_trend_service import get_hotspot_trends

router = APIRouter(prefix="/analytics", tags=["Analytics"])


def _run_analytics(fn, cache_key: str | None = None):
    if cache_key:
        cached = app_cache.get(cache_key)
        if cached is not None:
            return cached

    def _worker():
        # Open an isolated session inside the analytics worker thread.
        with SessionLocal() as worker_db:
            return fn(worker_db)

    try:
        return analytics_bulkhead.run(_worker, timeout_seconds=10.0)
    except BulkheadFullError:
        raise HTTPException(
            status_code=503,
            detail="Analytics engine is temporarily busy. Please retry shortly.",
        )


@router.get(
    "/forecast/{category}",
    dependencies=[Depends(rate_limit("analytics-read", max_requests=60, window_seconds=60))],
)
def get_forecast(category: str):
    """Return cached forecast + smart summary for a grievance category."""
    cache_key = f"analytics:forecast:{category.casefold()}:7"
    result = _run_analytics(
        lambda worker_db: generate_forecast(db=worker_db, category=category),
        cache_key=cache_key,
    )
    if "error" in result:
        raise HTTPException(status_code=404, detail=result["error"])
    return {"category": category, **result}


@router.post(
    "/retrain",
    dependencies=[Depends(rate_limit("analytics-retrain", max_requests=5, window_seconds=60))],
)
def retrain_model(
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """Refresh forecast baselines using real grievance data and invalidate cache."""
    require_district_admin(db, admin)
    result = _run_analytics(lambda worker_db: retrain_forecast_models(db=worker_db))
    if not result:
        return {"message": "Not enough data yet. Using trained data model."}
    return {"message": "Model retrained successfully using real data.", **result}


@router.get(
    "/hotspots/trends",
    dependencies=[Depends(rate_limit("analytics-read", max_requests=60, window_seconds=60))],
)
def get_hotspot_trend(limit: int = Query(default=5, ge=1, le=100)):
    """Hybrid insight: real hotspots + predicted trend."""
    cached = app_cache.get("analytics:trends:7")
    if cached is not None:
        return cached[:limit]
    return _run_analytics(lambda worker_db: get_hotspot_trends(limit=limit, db=worker_db))


@router.get(
    "/hotspots",
    dependencies=[Depends(rate_limit("analytics-read", max_requests=60, window_seconds=60))],
)
def get_hotspots(
    limit: int = Query(default=10, ge=1, le=100),
    use_clustering: bool = True,
):
    """Return macro and micro hotspots."""
    cached = app_cache.get("analytics:hotspots:2")
    if cached is not None:
        return cached[:limit]
    return _run_analytics(lambda worker_db: detect_hotspots(db=worker_db))[:limit]
