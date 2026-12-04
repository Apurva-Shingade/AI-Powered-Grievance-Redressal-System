from collections import defaultdict
from datetime import datetime, timedelta
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.resilience import app_cache


def detect_hotspot_trends(db: Session = None, window_days: int = 7):
    """Pure-Python hotspot trend tracker comparing recent vs. prior window counts (cached)."""
    cache_key = f"analytics:trends:{window_days}"
    cached = app_cache.get(cache_key)
    if cached is not None:
        return cached

    rows = []
    if db is not None:
        try:
            now = datetime.utcnow()
            prior_cutoff = (now - timedelta(days=window_days * 2)).isoformat()
            rows = db.execute(
                text("SELECT region, category, created_at FROM grievances WHERE created_at >= :cutoff"),
                {"cutoff": prior_cutoff},
            ).fetchall()
        except Exception:
            rows = []

    now = datetime.utcnow()
    recent_cutoff = now - timedelta(days=window_days)
    prior_cutoff = now - timedelta(days=window_days * 2)

    stats = defaultdict(lambda: {"recent": 0, "prior": 0, "categories": set()})

    for location, category, created_at in rows:
        loc_key = (location or "General Ward").strip()
        stats[loc_key]["categories"].add(category or "General")

        dt = None
        if isinstance(created_at, datetime):
            dt = created_at
        elif isinstance(created_at, str):
            try:
                dt = datetime.fromisoformat(created_at.replace("Z", ""))
            except ValueError:
                dt = now

        if dt is None or dt >= recent_cutoff:
            stats[loc_key]["recent"] += 1
        elif dt >= prior_cutoff:
            stats[loc_key]["prior"] += 1

    trends = []
    for loc, data in stats.items():
        diff = data["recent"] - data["prior"]
        trend_label = "Rising" if diff > 0 else ("Declining" if diff < 0 else "Stable")
        trends.append({
            "location": loc,
            "recent_count": data["recent"],
            "prior_count": data["prior"],
            "delta": diff,
            "trend": trend_label,
            "categories": sorted(data["categories"]),
        })

    result = sorted(trends, key=lambda x: x["recent_count"], reverse=True)
    return app_cache.set(cache_key, result, ttl_seconds=60.0)


def get_hotspot_trends(limit: int = 5, db: Session = None, window_days: int = 7):
    """Return top hotspot trends capped by limit."""
    return detect_hotspot_trends(db=db, window_days=window_days)[:limit]
