from collections import Counter
from sqlalchemy.orm import Session
from app.db.models import Grievance


def fetch_aggregated_data(db: Session):
    """Aggregate grievance counts by date, region, and category using pure Python."""
    grievances = db.query(Grievance).all()
    if not grievances:
        return None

    counts = Counter(
        (g.created_at.date(), g.region, g.category)
        for g in grievances
        if g.created_at and g.category and g.region
    )
    if not counts:
        return None

    return [
        {
            "date": date,
            "region": region,
            "category": category,
            "count": count,
        }
        for (date, region, category), count in sorted(counts.items())
    ]
