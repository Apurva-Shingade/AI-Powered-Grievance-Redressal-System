import math
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from sqlalchemy import func
from sqlalchemy.orm import joinedload, selectinload

from app import config
from app.db import models
from app.services.case_memory_service import (
    cross_script_similarity,
    has_devanagari,
    index_incident,
    phonetic_skeleton_tokens,
    query_incident_similarities,
    text_cosine_similarity,
)

ACTIVE_STATUSES = {
    "Pending",
    "Escalated to Rank #1",
    "AI Auto-Dispatched",
    "Transferred",
    "In Progress",
    "OPEN",
    "ASSIGNED",
    "HUMAN_REVIEW",
    "HUMAN_VERIFICATION_REQUIRED",
    "IN_PROGRESS",
    "CLARIFICATION_NEEDED",
    "REOPENED_ESCALATED",
    "HUMAN_INTERVENTION_REQUIRED",
    "NEEDS_SENIOR_INTERVENTION",
}
ACTIVE_INCIDENT_STATUSES = {"OPEN", "IN_PROGRESS", "ESCALATED"}
_GENERIC_LOCALITIES = {"unknown", "current gps location", "nanded"}
_NANDED_CENTER_LAT = 19.16
_NANDED_CENTER_LON = 77.31
_DISTRICT_GPS_SANITY_KM = 85.0
_PLACE_MARKER_SKELETONS = frozenset({
    "rd", "mrg", "chvk", "ngr", "vrd", "cln", "gt", "strt", "ln", "bzr", "sctr", "plt", "brdg", "schl", "hsptl",
})


def format_incident_code(incident_id: int) -> str:
    return f"INC-{int(incident_id):04d}"


def format_ticket_code(grievance_id: int) -> str:
    return f"GRV-{int(grievance_id):06d}"


def haversine_distance(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Compute great-circle distance in kilometers between two WGS84 coordinates."""
    earth_radius_km = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lon2 - lon1)
    a = (
        math.sin(d_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))
    return earth_radius_km * c


def _norm(value: str | None) -> str:
    return " ".join(re.findall(r"[\w\u0900-\u097f]+", (value or "").casefold()))


def _float_or_none(value: Any) -> Optional[float]:
    if value is None or value == "":
        return None
    try:
        num = float(value)
        return num if math.isfinite(num) else None
    except (TypeError, ValueError):
        return None


def _locality_key(ward: str | None, region: str | None) -> Optional[str]:
    for raw in (ward, region):
        normalized = _norm(raw)
        if normalized and normalized not in _GENERIC_LOCALITIES:
            return normalized
    return None


def _naive_utc(dt: datetime | None) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is not None:
        return dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


def map_status_for_incident_fanout(raw_status: str) -> tuple[str, str]:
    """Map an incident or grievance status string to `(root_incident_status, grievance_status)`."""
    cleaned = (raw_status or "").strip()
    upper = cleaned.upper().replace(" ", "_")
    if upper == "OPEN" or cleaned == "Pending":
        return "OPEN", "Pending"
    if upper == "IN_PROGRESS" or cleaned == "In Progress":
        return "IN_PROGRESS", "In Progress"
    if upper == "RESOLVED" or cleaned == "Resolved":
        return "RESOLVED", "Resolved"
    if upper == "CLOSED" or cleaned == "Closed":
        return "RESOLVED", "CLOSED"
    if upper == "HUMAN_VERIFICATION_REQUIRED":
        return "OPEN", "HUMAN_VERIFICATION_REQUIRED"
    if upper == "HUMAN_REVIEW" or cleaned == "Escalated to Rank #1":
        return ("ESCALATED", "HUMAN_REVIEW") if upper == "HUMAN_REVIEW" else ("OPEN", "Escalated to Rank #1")
    if upper == "ASSIGNED":
        return "IN_PROGRESS", "ASSIGNED"
    if upper == "CLARIFICATION_NEEDED":
        return "OPEN", "CLARIFICATION_NEEDED"
    if cleaned == "AI Auto-Dispatched":
        return "IN_PROGRESS", "AI Auto-Dispatched"
    if cleaned == "Transferred":
        return "IN_PROGRESS", "Transferred"
    if upper == "REOPENED_ESCALATED":
        return "ESCALATED", "REOPENED_ESCALATED"
    if upper in {"HUMAN_INTERVENTION_REQUIRED", "NEEDS_SENIOR_INTERVENTION"}:
        return "ESCALATED", upper
    raise ValueError(f"Unsupported status: {raw_status}")


def _is_outside_nanded_district(lat: float, lon: float) -> bool:
    return haversine_distance(lat, lon, _NANDED_CENTER_LAT, _NANDED_CENTER_LON) > _DISTRICT_GPS_SANITY_KM


def _shared_location_qualifier(left: str, right: str) -> bool:
    """Return True if both texts share a non-marker token adjacent to a road/place marker (e.g., 'dp' + 'rd')."""
    l_toks = phonetic_skeleton_tokens(left)
    r_toks = phonetic_skeleton_tokens(right)
    if not l_toks or not r_toks:
        return False

    def _named_qualifiers(toks: list[str]) -> set[str]:
        found: set[str] = set()
        for idx, tok in enumerate(toks):
            if tok in _PLACE_MARKER_SKELETONS:
                if idx > 0 and toks[idx - 1] not in _PLACE_MARKER_SKELETONS and len(toks[idx - 1]) >= 2:
                    found.add(toks[idx - 1])
                if idx + 1 < len(toks) and toks[idx + 1] not in _PLACE_MARKER_SKELETONS and len(toks[idx + 1]) >= 2:
                    found.add(toks[idx + 1])
        return found

    return bool(_named_qualifiers(l_toks) & _named_qualifiers(r_toks))


def find_duplicate_candidate(
    db,
    *,
    description: str,
    category: str | None = None,
    region: str | None = None,
    ward: str | None = None,
    latitude: float | None = None,
    longitude: float | None = None,
    now: datetime | None = None,
    time_window_hours: float | None = None,
    geo_radius_km: float | None = None,
    similarity_threshold: float | None = None,
) -> dict[str, Any] | None:
    """Evaluate Temporal (72h) + Spatial (Haversine <=1km, ward fallback, or coarse out-of-district GPS fallback) + Semantic/Cross-Script (>=0.80)."""
    ref_now = _naive_utc(now) or datetime.utcnow()
    window_hours = float(time_window_hours if time_window_hours is not None else config.TIME_WINDOW_HOURS)
    radius_km = float(geo_radius_km if geo_radius_km is not None else config.GEO_RADIUS_KM)
    sim_threshold = float(similarity_threshold if similarity_threshold is not None else config.SIMILARITY_THRESHOLD)
    cutoff = ref_now - timedelta(hours=window_hours)

    active_incidents = (
        db.query(models.RootIncident)
        .options(
            joinedload(models.RootIncident.root_grievance).joinedload(models.Grievance.triage),
            selectinload(models.RootIncident.members),
        )
        .filter(
            models.RootIncident.status.in_(list(ACTIVE_INCIDENT_STATUSES)),
            func.coalesce(models.RootIncident.updated_at, models.RootIncident.created_at) >= cutoff,
        )
        .order_by(models.RootIncident.updated_at.desc(), models.RootIncident.id.desc())
        .limit(300)
        .all()
    )

    in_lat = _float_or_none(latitude)
    in_lon = _float_or_none(longitude)
    in_loc = _locality_key(ward, region)
    in_raw_loc = _norm(ward) or _norm(region)
    in_cat = _norm(category)

    spatial_candidates: list[tuple[models.RootIncident, models.Grievance, Optional[float], float, str]] = []
    for incident in active_incidents:
        root_g = incident.root_grievance
        if not root_g or root_g.status == "Resolved":
            continue
        ref_ts = _naive_utc(incident.updated_at or incident.created_at or root_g.created_at) or ref_now
        hours_apart = max(0.0, (ref_now - ref_ts).total_seconds() / 3600.0)
        if hours_apart > window_hours:
            continue

        cand_lat = incident.latitude if incident.latitude is not None else _float_or_none(root_g.latitude)
        cand_lon = incident.longitude if incident.longitude is not None else _float_or_none(root_g.longitude)
        cand_ward = incident.ward or (root_g.triage.ward if root_g.triage else None)
        if in_lat is not None and in_lon is not None and cand_lat is not None and cand_lon is not None:
            dist_km = haversine_distance(in_lat, in_lon, cand_lat, cand_lon)
            if dist_km <= radius_km:
                geo_mode = "haversine"
            else:
                # Handle coarse desktop IP geolocation (e.g. >85 km outside Nanded) when both tickets
                # explicitly name the same taluka/ward and category and share a road/place qualifier.
                cand_raw_loc = _norm(cand_ward) or _norm(root_g.region)
                cand_cat = _norm(incident.category or root_g.category)
                coarse_ip_gps = (
                    _is_outside_nanded_district(in_lat, in_lon)
                    or _is_outside_nanded_district(cand_lat, cand_lon)
                )
                same_area = bool(in_raw_loc and cand_raw_loc and in_raw_loc == cand_raw_loc)
                same_cat = bool(in_cat and cand_cat and in_cat == cand_cat)
                if coarse_ip_gps and same_area and same_cat:
                    geo_mode = "out_of_district_gps_fallback"
                else:
                    continue
        else:
            cand_loc = _locality_key(cand_ward, root_g.region)
            if not (in_loc and cand_loc and in_loc == cand_loc):
                continue
            dist_km = None
            geo_mode = "ward_fallback"

        spatial_candidates.append((incident, root_g, dist_km, hours_apart, geo_mode))

    if not spatial_candidates:
        return None

    candidate_ids = [inc.id for inc, _, _, _, _ in spatial_candidates]
    chroma_scores = query_incident_similarities(description, candidate_ids)

    best: dict[str, Any] | None = None
    best_rank: tuple[float, float, float] | None = None
    for incident, root_g, dist_km, hours_apart, geo_mode in spatial_candidates:
        chroma_score = chroma_scores.get(incident.id)
        text_score = text_cosine_similarity(description, root_g.description)
        if chroma_score is None:
            semantic = text_score
        else:
            # Re-ground against active SQL root_g.description in case shared Chroma cache holds a stale ID.
            semantic = max(chroma_score, text_score) if text_score >= sim_threshold else text_score

        is_cross_script = has_devanagari(description) != has_devanagari(root_g.description)
        cross_script_hit = False
        if is_cross_script or geo_mode == "out_of_district_gps_fallback":
            phonetic_score = cross_script_similarity(description, root_g.description)
            if phonetic_score > semantic:
                semantic = phonetic_score
                cross_script_hit = is_cross_script

        if geo_mode == "out_of_district_gps_fallback":
            # Require either a shared named road/place qualifier or very high phonetic similarity
            if not (_shared_location_qualifier(description, root_g.description) or semantic >= 0.85):
                continue

        if semantic < sim_threshold:
            continue

        factors = [
            "cross_script_phonetic_similarity" if cross_script_hit else "semantic_similarity",
            (
                "geo_proximity_km"
                if geo_mode == "haversine"
                else "out_of_district_gps_fallback"
                if geo_mode == "out_of_district_gps_fallback"
                else "ward_fallback"
            ),
            "within_time_window",
        ]
        dist_rank = -(dist_km if dist_km is not None else 9999.0)
        rank_tuple = (round(semantic, 6), dist_rank, -hours_apart)
        if best_rank is None or rank_tuple > best_rank:
            best_rank = rank_tuple
            best = {
                "root_incident": incident,
                "grievance": root_g,
                "score": round(semantic, 4),
                "semantic_score": round(semantic, 4),
                "distance_km": round(dist_km, 4) if dist_km is not None else None,
                "hours_apart": round(hours_apart, 2),
                "geo_match_mode": geo_mode,
                "factors": factors,
            }
    return best


def attach_to_root_incident(
    db,
    grievance: models.Grievance,
    duplicate: dict[str, Any] | None,
    *,
    actor: str = "AI_SYSTEM",
    ward: str | None = None,
    work_order_id: str | None = None,
):
    now = datetime.utcnow()
    if duplicate:
        root: models.RootIncident = duplicate["root_incident"]
        matched = duplicate["grievance"]
        root.incident_code = root.incident_code or format_incident_code(root.id)
        root.updated_at = now
        if not root.work_order_id and work_order_id:
            root.work_order_id = work_order_id
        grievance.root_incident_id = root.id

        membership = models.IncidentMembership(
            root_incident_id=root.id,
            grievance_id=grievance.id,
            similarity_score=duplicate["semantic_score"],
            semantic_score=duplicate["semantic_score"],
            distance_km=duplicate["distance_km"],
            hours_apart=duplicate["hours_apart"],
            geo_match_mode=duplicate["geo_match_mode"],
            matched_factors=duplicate["factors"],
        )
        db.add(membership)
        db.flush()

        total_linked = (
            db.query(models.IncidentMembership.id)
            .filter(models.IncidentMembership.root_incident_id == root.id)
            .count()
        )
        root.linked_count = max(1, total_linked)
        dist_note = (
            f"{duplicate['distance_km']:.2f} km away"
            if duplicate["distance_km"] is not None
            else f"ward match ({ward or grievance.region or 'area'})"
        )
        db.add(
            models.GrievanceEvent(
                grievance_id=grievance.id,
                root_incident_id=root.id,
                event_type="DUPLICATE_LINKED",
                actor=actor,
                previous_status=None,
                new_status=grievance.status,
                similarity_score=duplicate["semantic_score"],
                distance_km=duplicate["distance_km"],
                hours_apart=duplicate["hours_apart"],
                message=(
                    f"Linked to active incident {root.incident_code} "
                    f"({round(duplicate['semantic_score'] * 100, 1)}% match, {dist_note}, "
                    f"{duplicate['hours_apart']:.1f}h apart). You will receive all updates individually."
                ),
                event_metadata={
                    "incident_code": root.incident_code,
                    "root_ticket_id": format_ticket_code(matched.id),
                    "linked_reports_count": root.linked_count,
                    "geo_match_mode": duplicate["geo_match_mode"],
                    "work_order_id": root.work_order_id,
                },
            )
        )
        db.flush()
        root_grievance = root.root_grievance or matched
        return membership, root_grievance, root

    init_status = "RESOLVED" if grievance.status == "Resolved" else (
        "IN_PROGRESS" if grievance.status in {"In Progress", "AI Auto-Dispatched", "Transferred"} else "OPEN"
    )
    init_lat = _float_or_none(grievance.latitude)
    init_lon = _float_or_none(grievance.longitude)
    root = models.RootIncident(
        root_grievance_id=grievance.id,
        status=init_status,
        linked_count=1,
        work_order_id=work_order_id,
        category=grievance.category,
        ward=ward or grievance.region,
        latitude=init_lat,
        longitude=init_lon,
    )
    db.add(root)
    db.flush()
    root.incident_code = format_incident_code(root.id)
    grievance.root_incident_id = root.id

    membership = models.IncidentMembership(
        root_incident_id=root.id,
        grievance_id=grievance.id,
        similarity_score=1.0,
        semantic_score=1.0,
        distance_km=0.0 if init_lat is not None else None,
        hours_apart=0.0,
        geo_match_mode="root",
        matched_factors=["root_report"],
    )
    db.add(membership)
    db.add(
        models.GrievanceEvent(
            grievance_id=grievance.id,
            root_incident_id=root.id,
            event_type="INCIDENT_SPAWNED",
            actor=actor,
            previous_status=None,
            new_status=grievance.status,
            similarity_score=1.0,
            distance_km=0.0 if init_lat is not None else None,
            hours_apart=0.0,
            message=f"Spawned root incident {root.incident_code} with individual ticket {format_ticket_code(grievance.id)}.",
            event_metadata={
                "incident_code": root.incident_code,
                "work_order_id": work_order_id,
            },
        )
    )
    db.flush()
    return membership, grievance, root


def propagate_incident_status(
    db,
    root_incident: models.RootIncident,
    next_status: str,
    *,
    actor: str,
    actor_user_id: Optional[int] = None,
    resolution_note: Optional[str] = None,
) -> list[models.Grievance]:
    """Propagate RootIncident/WorkOrder status changes and notify every linked GRV-XXXX."""
    target_root_status, target_grievance_status = map_status_for_incident_fanout(next_status)
    note = resolution_note.strip() if resolution_note and resolution_note.strip() else None

    members = (
        db.query(models.IncidentMembership)
        .options(
            joinedload(models.IncidentMembership.grievance)
            .joinedload(models.Grievance.triage)
            .joinedload(models.GrievanceTriage.authority)
        )
        .filter(models.IncidentMembership.root_incident_id == root_incident.id)
        .order_by(models.IncidentMembership.created_at.asc(), models.IncidentMembership.id.asc())
        .all()
    )
    linked_grievances = [m.grievance for m in members if m.grievance is not None]
    if not linked_grievances and root_incident.root_grievance:
        linked_grievances = [root_incident.root_grievance]

    if target_grievance_status in {"Resolved", "RESOLVED", "CLOSED"} and not note:
        if any(g.triage and g.triage.tier == "TYPE_1_SENSITIVE" for g in linked_grievances):
            raise ValueError("A human resolution note is required to resolve a sensitive grievance")
    if target_grievance_status in {"Resolved", "RESOLVED", "CLOSED"} and linked_grievances:
        from app.services.task_orchestrator import ParentClosureBlockedError

        linked_ids = [g.id for g in linked_grievances]
        incomplete_rows = (
            db.query(models.GrievanceTask)
            .filter(
                models.GrievanceTask.grievance_id.in_(linked_ids),
                models.GrievanceTask.is_required.is_(True),
                models.GrievanceTask.status != "COMPLETED",
            )
            .order_by(models.GrievanceTask.task_id.asc())
            .all()
        )
        if incomplete_rows:
            first_blocker = incomplete_rows[0]
            ticket_lbl = format_ticket_code(first_blocker.grievance_id)
            raise ParentClosureBlockedError(
                f"Cannot close {ticket_lbl}: required child task {first_blocker.task_id} "
                f"({first_blocker.title}) is still {first_blocker.status}."
            )

    incident_code = root_incident.incident_code or format_incident_code(root_incident.id)
    now = datetime.utcnow()
    root_incident.status = target_root_status
    root_incident.updated_at = now
    root_incident.linked_count = max(len(linked_grievances), 1)

    for grievance in linked_grievances:
        prev_status = grievance.status
        grievance.status = target_grievance_status
        grievance.root_incident_id = root_incident.id
        triage = grievance.triage
        if triage:
            if target_grievance_status in {"Resolved", "RESOLVED", "CLOSED"}:
                grievance.human_intervention_required = False
                grievance.awaiting_reply_since = None
                triage.resolved_at = triage.resolved_at or now
                triage.solved_by_local_body = bool(
                    triage.authority and triage.authority.tier_level == "LOCAL_BODY"
                )
                if note:
                    triage.resolution_note = note
            else:
                triage.resolved_at = None
                triage.solved_by_local_body = False

        ticket_id = format_ticket_code(grievance.id)
        db.add(
            models.GrievanceEvent(
                grievance_id=grievance.id,
                root_incident_id=root_incident.id,
                event_type="INCIDENT_STATUS_PROPAGATED",
                actor=actor,
                previous_status=prev_status,
                new_status=target_grievance_status,
                message=(
                    f"Incident {incident_code} updated to {target_root_status}. "
                    f"Notification issued for {ticket_id}: status is now {target_grievance_status}."
                    + (f" Note: {note}" if note else "")
                ),
                event_metadata={
                    "incident_code": incident_code,
                    "root_status": target_root_status,
                    "work_order_id": root_incident.work_order_id,
                    "resolution_note": note,
                    "notification_dispatched": True,
                    "citizen_user_id": grievance.user_id,
                },
            )
        )
        db.add(
            models.GrievanceAction(
                grievance_id=grievance.id,
                actor=actor,
                actor_user_id=actor_user_id,
                action="STATUS_UPDATED",
                details={
                    "from": prev_status,
                    "to": target_grievance_status,
                    "root_incident_id": incident_code,
                    "work_order_id": root_incident.work_order_id,
                    "propagated": len(linked_grievances) > 1,
                    "resolution_note": note,
                },
            )
        )
        if target_grievance_status in {"Resolved", "RESOLVED", "CLOSED"}:
            citizen_recipient = (
                "protected-citizen@lokvani.local"
                if grievance.identity_protected
                else (grievance.user.email if grievance.user else "citizen@lokvani.local")
            )
            db.add(
                models.NotificationLog(
                    grievance_id=grievance.id,
                    recipient=citizen_recipient[:180],
                    recipient_role="CITIZEN",
                    channel="EMAIL",
                    delivery_status="SIMULATED_SENT",
                    subject=f"[{ticket_id}] Your Grievance Has Been Resolved by District Authority",
                    message_preview=(
                        f"Your grievance {ticket_id} (linked to {incident_code}) has been marked "
                        f"{target_grievance_status} by the District Authority."
                        + (f" Resolution note: {note}." if note else "")
                        + " If the issue is still not fixed, please reply on your dashboard to reopen and update this ticket."
                    )[:1000],
                    execution_ms=1.5,
                    created_at=now,
                )
            )

    db.flush()
    return linked_grievances


def sync_missing_root_incidents(db) -> int:
    """Idempotent startup backfill ensuring every existing Grievance links to a RootIncident."""
    created_or_synced = 0
    grievances = (
        db.query(models.Grievance)
        .options(
            joinedload(models.Grievance.triage),
            joinedload(models.Grievance.incident_membership).joinedload(models.IncidentMembership.root_incident),
        )
        .order_by(models.Grievance.id.asc())
        .all()
    )
    for grievance in grievances:
        membership = grievance.incident_membership
        triage = grievance.triage
        if membership and membership.root_incident:
            root = membership.root_incident
            if not root.incident_code:
                root.incident_code = format_incident_code(root.id)
                created_or_synced += 1
            if grievance.root_incident_id != root.id:
                grievance.root_incident_id = root.id
                created_or_synced += 1
            if not root.work_order_id and triage and triage.work_order_id:
                root.work_order_id = triage.work_order_id
            if not root.category and grievance.category:
                root.category = grievance.category
            if not root.ward and (triage and triage.ward or grievance.region):
                root.ward = (triage.ward if triage else None) or grievance.region
            if root.latitude is None and grievance.latitude is not None:
                root.latitude = _float_or_none(grievance.latitude)
            if root.longitude is None and grievance.longitude is not None:
                root.longitude = _float_or_none(grievance.longitude)
        else:
            attach_to_root_incident(
                db,
                grievance,
                None,
                ward=triage.ward if triage else None,
                work_order_id=triage.work_order_id if triage else None,
            )
            created_or_synced += 1

    # Normalize linked_count on all RootIncidents
    roots = db.query(models.RootIncident).options(selectinload(models.RootIncident.members)).all()
    for root in roots:
        if not root.incident_code:
            root.incident_code = format_incident_code(root.id)
            created_or_synced += 1
        actual_count = max(1, len(root.members or []))
        if root.linked_count != actual_count:
            root.linked_count = actual_count
            created_or_synced += 1

    if created_or_synced:
        db.commit()
    return created_or_synced
