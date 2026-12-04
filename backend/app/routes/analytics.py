from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.auth.dependencies import require_admin, require_district_admin
from app.db.models import User
from app.db.connection import get_db
from app.services.analytics_service import generate_forecast
from app.services.retrain_service import retrain_forecast_models
from app.services.hotspot_service import detect_hotspots
from app.services.hotspot_trend_service import get_hotspot_trends

router = APIRouter(prefix="/analytics", tags=["Analytics"])


@router.get("/forecast/{category}")
def get_forecast(category: str, db: Session = Depends(get_db)):
    """Return forecast + smart summary for a grievance category."""
    result = generate_forecast(db=db, category=category)
    if "error" in result:
        raise HTTPException(status_code=404, detail=result["error"])
    return {"category": category, **result}


@router.post("/retrain")
def retrain_model(
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """Refresh pure-Python forecast baseline using real grievance data."""
    require_district_admin(db, admin)
    result = retrain_forecast_models(db=db)
    if not result:
        return {"message": "Not enough data yet. Using trained data model."}
    return {"message": "Model retrained successfully using real data.", **result}


@router.get("/hotspots/trends")
def get_hotspot_trend(limit: int = Query(default=5, ge=1, le=100), db: Session = Depends(get_db)):
    """Hybrid insight: real hotspots + predicted trend."""
    return get_hotspot_trends(limit=limit, db=db)


@router.get("/hotspots")
def get_hotspots(
    limit: int = Query(default=10, ge=1, le=100),
    use_clustering: bool = True,
    db: Session = Depends(get_db),
):
    """Return macro and micro hotspots."""
    return detect_hotspots(db=db)[:limit]
