import re
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy.orm import joinedload

from app.db import models
from app.services.case_memory_service import search_cases, text_cosine_similarity


ACTIVE_STATUSES = {"Pending", "Escalated to Rank #1", "AI Auto-Dispatched", "Transferred", "In Progress"}


def _norm(value: str | None) -> str:
    return " ".join(re.findall(r"[\w\u0900-\u097f]+", (value or "").casefold()))


def find_duplicate_candidate(
    db,
    *,
    description: str,
    category: str | None,
    region: str | None,
    ward: str | None,
    now: datetime | None = None,
) -> dict[str, Any] | None:
    now = now or datetime.utcnow()
    cutoff = now - timedelta(days=3)
    vector_matches = search_cases(
        description,
        limit=30,
        where={"status": {"$in": list(ACTIVE_STATUSES)}},
    )
    similarity_by_id = {item["grievance_id"]: item["similarity"] for item in vector_matches}

    candidates_by_id: dict[int, models.Grievance] = {}
    if similarity_by_id:
        for item in (
            db.query(models.Grievance)
            .options(joinedload(models.Grievance.triage))
            .filter(models.Grievance.id.in_(list(similarity_by_id)))
            .all()
        ):
            candidates_by_id[item.id] = item

    # Always include recent active grievances so ChromaDB limits or cold indexes never miss fresh duplicates.
    recent_active = (
        db.query(models.Grievance)
        .options(joinedload(models.Grievance.triage))
        .filter(
            models.Grievance.created_at >= cutoff,
            models.Grievance.status.in_(list(ACTIVE_STATUSES)),
        )
        .order_by(models.Grievance.created_at.desc())
        .limit(200)
        .all()
    )
    for item in recent_active:
        candidates_by_id.setdefault(item.id, item)

    best = None
    for candidate in candidates_by_id.values():
        if candidate.status not in ACTIVE_STATUSES or candidate.created_at < cutoff:
            continue
        triage = candidate.triage
        old_ward = triage.ward if triage else None
        old_region = candidate.region
        semantic = similarity_by_id.get(
            candidate.id,
            text_cosine_similarity(description, candidate.description),
        )
        same_ward = bool(ward and old_ward and _norm(ward) == _norm(old_ward))
        same_region = bool(
            region
            and (
                (old_region and _norm(region) == _norm(old_region))
                or (old_ward and _norm(region) == _norm(old_ward))
            )
        )
        same_category = bool(category and candidate.category and _norm(category) == _norm(candidate.category))
        age_hours = max(0.0, (now - candidate.created_at).total_seconds() / 3600)
        recent = max(0.0, 1.0 - age_hours / 72.0)
        score = 0.55 * semantic + 0.15 * float(same_region) + 0.15 * float(same_ward) + 0.10 * float(same_category) + 0.05 * recent
        corroborating = []
        if semantic >= 0.70:
            corroborating.append("semantic_similarity")
        if same_region:
            corroborating.append("same_region")
        if same_ward:
            corroborating.append("same_ward")
        if same_category:
            corroborating.append("same_category")
        if recent >= 0.5:
            corroborating.append("reported_within_36h")
        has_semantic_and_context = semantic >= 0.72 and (same_region or same_ward or same_category)
        if score >= 0.70 and len(corroborating) >= 2 and has_semantic_and_context:
            result = {
                "grievance": candidate,
                "score": round(score, 4),
                "factors": corroborating,
            }
            if best is None or result["score"] > best["score"]:
                best = result
    return best


def attach_to_root_incident(db, grievance: models.Grievance, duplicate: dict[str, Any] | None):
    if duplicate:
        matched = duplicate["grievance"]
        membership = matched.incident_membership
        if membership:
            root = membership.root_incident
        else:
            root = models.RootIncident(root_grievance_id=matched.id)
            db.add(root)
            db.flush()
            db.add(models.IncidentMembership(
                root_incident_id=root.id,
                grievance_id=matched.id,
                similarity_score=1.0,
                matched_factors=["root_report"],
            ))
        db.flush()
        membership = models.IncidentMembership(
            root_incident_id=root.id,
            grievance_id=grievance.id,
            similarity_score=duplicate["score"],
            matched_factors=duplicate["factors"],
        )
        db.add(membership)
        db.flush()
        root_grievance = root.root_grievance or matched
        return membership, root_grievance

    root = models.RootIncident(root_grievance_id=grievance.id)
    db.add(root)
    db.flush()
    membership = models.IncidentMembership(
        root_incident_id=root.id,
        grievance_id=grievance.id,
        similarity_score=1.0,
        matched_factors=["root_report"],
    )
    db.add(membership)
    db.flush()
    return membership, grievance
