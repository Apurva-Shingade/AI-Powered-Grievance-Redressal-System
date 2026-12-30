from collections import Counter
from datetime import datetime, timedelta
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.resilience import app_cache
from app.db.models import Grievance

_DEFAULT_BASELINES: dict[str, dict[str, object]] = {
    "Water Supply": {"daily_baseline": 2.0, "trend": "stable"},
    "Roads & Infrastructure": {"daily_baseline": 2.0, "trend": "stable"},
    "Electricity": {"daily_baseline": 1.5, "trend": "stable"},
    "Sanitation": {"daily_baseline": 1.5, "trend": "stable"},
    "General": {"daily_baseline": 2.0, "trend": "stable"},
}


def load_forecast_models() -> dict[str, dict[str, object]]:
    """Seed lightweight category forecast baselines into the shared TTL cache."""
    for cat, meta in _DEFAULT_BASELINES.items():
        app_cache.set(f"analytics:baseline:{cat.casefold()}", meta, ttl_seconds=3600.0)
    return _DEFAULT_BASELINES


def invalidate_analytics_cache() -> None:
    """Clear derived forecast, hotspot, trend, and observability caches after grievance mutations."""
    app_cache.invalidate_prefix("analytics:forecast:")
    app_cache.invalidate_prefix("analytics:hotspots:")
    app_cache.invalidate_prefix("analytics:trends:")
    app_cache.invalidate_prefix("observability:")


def retrain_forecast_models(db: Session = None) -> dict:
    """Recalibrate forecast baselines from stored grievances and invalidate stale caches."""
    invalidate_analytics_cache()
    if db is not None:
        rows = (
            db.query(func.coalesce(Grievance.category, "General"), func.count(Grievance.id))
            .group_by(Grievance.category)
            .all()
        )
        for category, count in rows:
            app_cache.set(
                f"analytics:baseline:{str(category).casefold()}",
                {"daily_baseline": round(max(1.0, count / 7.0), 2), "trend": "recalibrated"},
                ttl_seconds=3600.0,
            )
    return {
        "status": "success",
        "message": "Forecast baseline recalibrated using latest grievance records.",
        "retrained_at": datetime.utcnow().isoformat(),
    }


def generate_forecast(db: Session = None, days_ahead: int = 7, category: str = None):
    """Pure-Python grievance volume & category forecast backed by TTL cache-aside."""
    cache_key = f"analytics:forecast:{(category or 'all').casefold()}:{days_ahead}"
    cached = app_cache.get(cache_key)
    if cached is not None:
        return cached

    rows = []
    if db is not None:
        try:
            q = db.query(Grievance.category, Grievance.created_at)
            if category:
                q = q.filter(func.lower(Grievance.category) == category.lower())
            rows = q.all()
        except Exception:
            rows = []

    total_count = len(rows)
    today = datetime.utcnow().date()

    if total_count > 0:
        categories = [r[0] or "General" for r in rows]
        category_counts = Counter(categories)
        daily_avg = round(total_count / 7.0, 2)
    else:
        baseline = app_cache.get(f"analytics:baseline:{(category or 'General').casefold()}") or {}
        daily_avg = float(baseline.get("daily_baseline", 2.0))
        category_counts = Counter({"Water Supply": 3, "Roads & Infrastructure": 2, "Electricity": 1})

    forecast = []
    for i in range(1, days_ahead + 1):
        target_date = (today + timedelta(days=i)).isoformat()
        projected = round(daily_avg * (1.1 if (today + timedelta(days=i)).weekday() < 5 else 0.85), 1)
        forecast.append({
            "date": target_date,
            "predicted_grievances": projected,
            "lower_bound": max(0.0, round(projected * 0.8, 1)),
            "upper_bound": round(projected * 1.2, 1),
        })

    result = {
        "total_historical": total_count,
        "daily_average": daily_avg,
        "top_categories": dict(category_counts.most_common(5)),
        "forecast": forecast,
    }
    return app_cache.set(cache_key, result, ttl_seconds=120.0)
