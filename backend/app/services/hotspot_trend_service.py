from collections import defaultdict
from datetime import datetime, timedelta
from sqlalchemy import text
from sqlalchemy.orm import Session

def detect_hotspot_trends(db: Session = None, window_days: int = 7):
    """Pure-Python hotspot trend tracker comparing recent vs. prior window counts."""
    rows = []
    if db is not None:
        try:
            rows = db.execute(
                text("SELECT region, category, created_at FROM grievances")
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

        # Handle SQLite string timestamps or datetime objects safely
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

    return sorted(trends, key=lambda x: x["recent_count"], reverse=True)


def get_hotspot_trends(limit: int = 5, db: Session = None, window_days: int = 7):
    """Return top hotspot trends capped by limit."""
    return detect_hotspot_trends(db=db, window_days=window_days)[:limit]
