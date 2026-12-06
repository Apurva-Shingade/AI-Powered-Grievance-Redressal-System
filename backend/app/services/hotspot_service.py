from collections import defaultdict
from sqlalchemy.orm import Session

from app.core.resilience import app_cache
from app.db.models import Grievance


def detect_hotspots(db: Session = None, min_complaints: int = 2):
    """Pure-Python geographic/category hotspot detector with cache-aside TTL."""
    cache_key = f"analytics:hotspots:{min_complaints}"
    cached = app_cache.get(cache_key)
    if cached is not None:
        return cached

    rows = []
    if db is not None:
        try:
            rows = db.query(
                Grievance.latitude, Grievance.longitude, Grievance.category, Grievance.region
            ).all()
        except Exception:
            rows = []

    clusters = defaultdict(
        lambda: {"count": 0, "categories": set(), "lat": 19.1692, "lng": 77.3197, "location": "General Ward"}
    )

    for lat, lng, category, location in rows:
        try:
            latitude = float(lat) if lat is not None else None
            longitude = float(lng) if lng is not None else None
        except (TypeError, ValueError):
            latitude = longitude = None
        if latitude is not None and longitude is not None:
            key = (round(latitude, 2), round(longitude, 2))
            clusters[key]["lat"] = latitude
            clusters[key]["lng"] = longitude
        else:
            key = (location or "General Ward").strip().lower()

        clusters[key]["count"] += 1
        clusters[key]["categories"].add(category or "General")
        if location:
            clusters[key]["location"] = location

    hotspots = []
    for data in clusters.values():
        if data["count"] >= min_complaints or len(rows) < min_complaints:
            hotspots.append({
                "location": data["location"],
                "lat": data["lat"],
                "lng": data["lng"],
                "complaint_count": data["count"],
                "categories": list(data["categories"]),
                "severity": "High" if data["count"] >= 5 else "Medium",
            })

    result = sorted(hotspots, key=lambda x: x["complaint_count"], reverse=True)
    return app_cache.set(cache_key, result, ttl_seconds=60.0)
