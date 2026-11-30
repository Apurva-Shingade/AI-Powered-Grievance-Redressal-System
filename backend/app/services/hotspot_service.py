from collections import defaultdict
from sqlalchemy import text
from sqlalchemy.orm import Session

def detect_hotspots(db: Session = None, min_complaints: int = 2):
    """Pure-Python geographic/category hotspot detector (zero pandas/sklearn DLL dependencies)."""
    rows = []
    if db is not None:
        try:
            rows = db.execute(
                text("SELECT latitude, longitude, category, location FROM grievances")
            ).fetchall()
        except Exception:
            rows = []

    clusters = defaultdict(lambda: {"count": 0, "categories": set(), "lat": 19.1692, "lng": 77.3197, "location": "General Ward"})

    for lat, lng, category, location in rows:
        # Group nearby coordinates (~1.1 km grid) or fallback to location text
        if lat is not None and lng is not None:
            key = (round(float(lat), 2), round(float(lng), 2))
            clusters[key]["lat"] = float(lat)
            clusters[key]["lng"] = float(lng)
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

    return sorted(hotspots, key=lambda x: x["complaint_count"], reverse=True)