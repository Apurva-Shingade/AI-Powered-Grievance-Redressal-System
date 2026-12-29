"""Deterministic Recurring Hotspot & Root-Cause Analyzer (HackFusion 4.0 Extension 06)."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timedelta
import hashlib
import re
from typing import Any, Optional

from sqlalchemy.orm import Session, joinedload

from app import config
from app.db import models
from app.services.authority_service import seed_default_authorities
from app.services.incident_service import (
    _float_or_none,
    _naive_utc,
    _norm,
    format_incident_code,
    format_ticket_code,
    haversine_distance,
)


RESOLVED_STATUSES = frozenset({"RESOLVED", "CLOSED"})
DEFAULT_MIN_RECURRENCE_GAP_DAYS = 14
_DEFAULT_LAT = 19.1692
_DEFAULT_LNG = 77.3197

_LOCALITY_COORDS: dict[str, tuple[float, float]] = {
    "vazirabad": (19.1692, 77.3197),
    "wazirabad": (19.1692, 77.3197),
    "vazirabad chowk": (19.1696, 77.3204),
    "shivaji nagar": (19.1645, 77.3089),
    "taroda": (19.1812, 77.3125),
    "taroda naka": (19.1820, 77.3130),
    "cidco": (19.1475, 77.3350),
    "cidco sector 4": (19.1468, 77.3342),
    "ashok nagar": (19.1615, 77.3145),
    "itwara": (19.1522, 77.3210),
    "hingoli gate": (19.1718, 77.3274),
    "kuntur": (18.9384, 77.5290),
    "sonkhed": (19.0182, 77.1965),
    "lahan": (19.2580, 77.2580),
    "ardhapur town": (19.2865, 77.3720),
    "wai": (19.8390, 77.9680),
    "takli": (19.2055, 77.4510),
    "pathrad": (19.3540, 77.5620),
    "narsi": (18.8780, 77.4450),
    "kinwat town": (19.6225, 78.2035),
    "hadgaon town": (19.4950, 77.6690),
    "tamsa": (19.3560, 77.5210),
    "bhokar town": (19.2170, 77.6640),
    "mukhed town": (18.7030, 77.3670),
    "degloor": (18.5480, 77.5750),
    "hanegaon": (18.4920, 77.5410),
    "islapur": (19.5120, 77.9150),
    "jamb": (18.7650, 77.4120),
    "biloli town": (18.7730, 77.7280),
    "naigaon town": (18.8670, 77.5330),
    "umri town": (19.0460, 77.6940),
    "kandhar town": (18.8820, 77.1980),
    "mudkhed town": (19.1670, 77.5090),
    "loha town": (18.9520, 77.1100),
    "dhanora": (19.5890, 78.1050),
    "malegaon": (19.3020, 77.3450),
    "thara": (19.1980, 77.7020),
    "pimparkhed": (19.4420, 77.6120),
    "pangri": (18.9100, 77.2450),
    "nanded": (19.1692, 77.3197),
}


class HotspotNotFoundError(ValueError):
    """Raised when a hotspot_id cannot be resolved from the live analysis."""


@dataclass
class _ReportRecord:
    grievance_id: str
    grievance_db_id: Optional[int]
    root_incident_db_id: Optional[int]
    root_incident_code: Optional[str]
    category: str
    category_group: str
    locality: str
    locality_key: str
    taluka: Optional[str]
    latitude: Optional[float]
    longitude: Optional[float]
    submitted_at: datetime
    resolved_at: Optional[datetime]
    is_resolved: bool
    status: str
    source_origin: str  # "live_grievance" | "mock_history"


@dataclass
class _IncidentCluster:
    cluster_id: str
    locality: str
    locality_key: str
    taluka: Optional[str]
    category_group: str
    latitude: Optional[float]
    longitude: Optional[float]
    earliest_submitted: datetime
    latest_submitted: datetime
    resolved_at: Optional[datetime]
    is_resolved: bool
    reports: list[_ReportRecord] = field(default_factory=list)


def _slug_token(value: str, limit: int = 24) -> str:
    cleaned = re.sub(r"[^A-Z0-9]+", "-", (value or "").upper()).strip("-")
    return (cleaned[:limit] or "LOCALITY").strip("-")


def _resolve_coordinates(
    locality: str,
    lat: Optional[float] = None,
    lng: Optional[float] = None,
) -> tuple[float, float]:
    if lat is not None and lng is not None:
        return round(lat, 5), round(lng, 5)
    key = _norm(locality)
    if key in _LOCALITY_COORDS:
        return _LOCALITY_COORDS[key]
    digest = hashlib.sha256(key.encode("utf-8")).digest()
    lat_offset = ((digest[0] / 255.0) - 0.5) * 0.045
    lng_offset = ((digest[1] / 255.0) - 0.5) * 0.045
    return round(_DEFAULT_LAT + lat_offset, 5), round(_DEFAULT_LNG + lng_offset, 5)


def _category_group(category: str | None) -> str:
    norm_cat = _norm(category)
    if any(
        token in norm_cat
        for token in (
            "water",
            "pipe",
            "road",
            "infrastructure",
            "footpath",
            "pothole",
            "civil patchwork",
            "patchwork",
        )
    ):
        return "water_road_utility"
    if any(
        token in norm_cat
        for token in ("drainage", "flood", "sanitation", "waste", "garbage", "sewer")
    ):
        return "drainage_sanitation"
    if any(token in norm_cat for token in ("electric", "street light", "streetlight", "power")):
        return "electricity_lighting"
    if any(token in norm_cat for token in ("transport", "bus", "traffic")):
        return "transport_civic"
    if any(token in norm_cat for token in ("health", "hospital", "medical")):
        return "public_health"
    return f"cat:{_slug_token(norm_cat or 'GENERAL', 30).lower()}"


def _hypothesis_for_group(
    locality: str,
    category_group: str,
    categories: list[str],
    pattern_type: str,
    distinct_incidents_count: int,
    total_reports_count: int,
    post_repair_recurrences: int,
) -> tuple[str, str, str]:
    joined_cats = " + ".join(categories) if categories else "Civic Infrastructure"
    norm_cats = " ".join(c.casefold() for c in categories)
    has_water = "water" in norm_cats or "pipe" in norm_cats
    has_road = "road" in norm_cats or "infrastructure" in norm_cats or "patchwork" in norm_cats
    has_drain = "drain" in norm_cats or "flood" in norm_cats or "sanitation" in norm_cats or "waste" in norm_cats
    has_power = "electric" in norm_cats or "light" in norm_cats or "power" in norm_cats

    if pattern_type == "SINGLE_INCIDENT_CLUSTER":
        possible_root_cause = (
            f"All {total_reports_count} complaints in {locality} cluster within a short active window "
            f"around 1 incident ({joined_cats}), indicating a single localized disruption generating "
            f"multiple citizen reports rather than a chronic post-repair breakdown."
        )
        uncertainty_note = (
            "Multiple overlapping reports increase confidence that an acute issue is active right now, "
            "but do not indicate recurring systemic failure across separate repair cycles."
        )
        recommended_inspection = (
            f"Consolidate field dispatch under the single active {joined_cats} work order in {locality} "
            f"and close duplicate notifications once repair pressure/integrity is verified."
        )
        return possible_root_cause, uncertainty_note, recommended_inspection

    # RECURRING_HOTSPOT domain-grounded hypotheses (explicitly tentative)
    if category_group == "water_road_utility":
        if has_water and has_road:
            possible_root_cause = (
                f"Repeated pipe leaks and road cave-ins across {distinct_incidents_count} separate incidents "
                f"({total_reports_count} total reports) in {locality} may indicate a damaged underground water "
                f"main, sub-base erosion, or poor trench joint sealing."
            )
            uncertainty_note = (
                "Historical overlap between water and road complaints suggests a shared underground utility "
                "issue, but heavy monsoon runoff, adjacent stormwater drainage seepage, or unlogged utility "
                "road cuts could also explain the repeated damage. Physical inspection is required."
            )
            recommended_inspection = (
                f"Schedule joint pressure-test & CCTV pipe inspection in {locality} with Water Supply + "
                f"Roads & Public Works before authorizing the next surface patch job."
            )
        elif has_water:
            possible_root_cause = (
                f"Water supply issues returned {post_repair_recurrences} time(s) after prior resolutions in "
                f"{locality} ({distinct_incidents_count} distinct incidents), which may point to aging "
                f"distribution joints, pipeline corrosion, or localized pressure surges."
            )
            uncertainty_note = (
                "Temporal recurrence points toward a localized network weak point, though seasonal demand "
                "spikes, third-party excavation damage, or temporary valve throttling cannot be ruled out "
                "without on-site acoustic or pressure testing."
            )
            recommended_inspection = (
                f"Schedule a Water Supply hydraulic pressure audit and joint leak survey across {locality} "
                f"prior to closing future maintenance tickets."
            )
        else:
            possible_root_cause = (
                f"Road surface damage returned across {distinct_incidents_count} separate incidents after earlier "
                f"repairs in {locality}, which may indicate sub-base water ingress, inadequate compaction, or "
                f"unaddressed underground utility leaks."
            )
            uncertainty_note = (
                "Recurring surface repairs suggest an underlying structural or moisture issue, though heavy "
                "freight traffic loading or blocked shoulder drainage could independently cause repeat potholes. "
                "Physical core/moisture verification is required."
            )
            recommended_inspection = (
                f"Schedule joint Road Inspection + Water/Drainage sub-base moisture check along {locality} "
                f"before laying another cold-mix patch."
            )
    elif has_drain:
        possible_root_cause = (
            f"Drainage and sanitation issues recurred across {distinct_incidents_count} separate cycles after "
            f"prior cleanings in {locality}, which may indicate a downstream culvert choke point, collapsed drain "
            f"wall, or chronic upstream solid-waste dumping."
        )
        uncertainty_note = (
            "Repeated cleaning requests indicate an unresolved flow bottleneck or dumping habit rather than "
            "proving structural collapse alone; rainfall intensity and encroachment along the drain line may "
            "also contribute. On-site desilting camera survey is needed."
        )
        recommended_inspection = (
            f"Schedule joint Sanitation & Engineering gradient/culvert inspection in {locality} with "
            f"downstream silt-trap verification."
        )
    elif has_power:
        possible_root_cause = (
            f"Electrical and streetlight faults recurred across {distinct_incidents_count} incidents in "
            f"{locality} after earlier fixes, which may indicate underground cable moisture ingress, feeder "
            f"overload, or corroded pole junction boxes."
        )
        uncertainty_note = (
            "Recurring outages suggest a shared feeder or moisture fault, though weather surges or localized "
            "vandalism could cause independent failures. Insulation megger testing on-site is required."
        )
        recommended_inspection = (
            f"Schedule Electricity Distribution insulation resistance test and feeder load balancing check "
            f"across {locality}."
        )
    else:
        possible_root_cause = (
            f"Complaints in {joined_cats} returned across {distinct_incidents_count} separate incidents "
            f"after prior closures in {locality}, suggesting a recurring operational bottleneck or unaddressed "
            f"underlying condition."
        )
        uncertainty_note = (
            "Repeated post-closure filings highlight a statistical locality pattern, not definitive proof of "
            "a single defect; seasonal demand or separate local events may also be responsible. Field audit is required."
        )
        recommended_inspection = (
            f"Schedule a joint supervisory field audit covering {joined_cats} in {locality} and attach "
            f"root-cause findings before closing repeat tickets."
        )

    return possible_root_cause, uncertainty_note, recommended_inspection


def _collect_reports(
    db: Session,
    *,
    include_history: bool = True,
) -> list[_ReportRecord]:
    reports: list[_ReportRecord] = []

    live_rows = (
        db.query(models.Grievance)
        .options(
            joinedload(models.Grievance.triage),
            joinedload(models.Grievance.incident_membership).joinedload(
                models.IncidentMembership.root_incident
            ),
        )
        .all()
    )

    for g in live_rows:
        triage = g.triage
        if triage and triage.tier == "TYPE_3_INVALID":
            continue
        locality = (
            (triage.ward if triage and triage.ward else None)
            or g.region
            or "Nanded"
        ).strip()
        locality_key = _norm(locality) or "nanded"
        membership = g.incident_membership
        root_inc = membership.root_incident if membership else None
        root_db_id = root_inc.id if root_inc else g.root_incident_id
        root_code = (
            (root_inc.incident_code or format_incident_code(root_inc.id))
            if root_inc
            else (format_incident_code(root_db_id) if root_db_id else None)
        )

        status_upper = (g.status or "").strip().upper()
        inc_resolved = bool(root_inc and (root_inc.status or "").strip().upper() == "RESOLVED")
        is_resolved = status_upper in RESOLVED_STATUSES or inc_resolved

        submitted_at = _naive_utc(g.created_at) or datetime.utcnow()
        resolved_at: Optional[datetime] = None
        if is_resolved:
            resolved_at = _naive_utc(triage.resolved_at if triage else None)
            if resolved_at is None and root_inc is not None and inc_resolved:
                resolved_at = _naive_utc(root_inc.updated_at)
            if resolved_at is None:
                resolved_at = submitted_at

        lat = _float_or_none(g.latitude)
        lng = _float_or_none(g.longitude)
        if (lat is None or lng is None) and root_inc is not None:
            lat = root_inc.latitude if lat is None else lat
            lng = root_inc.longitude if lng is None else lng

        category = (g.category or "General Civic").strip()
        reports.append(
            _ReportRecord(
                grievance_id=format_ticket_code(g.id),
                grievance_db_id=g.id,
                root_incident_db_id=root_db_id,
                root_incident_code=root_code,
                category=category,
                category_group=_category_group(category),
                locality=locality,
                locality_key=locality_key,
                taluka="Nanded",
                latitude=lat,
                longitude=lng,
                submitted_at=submitted_at,
                resolved_at=resolved_at,
                is_resolved=is_resolved,
                status=g.status,
                source_origin="live_grievance",
            )
        )

    if include_history:
        history_rows = db.query(models.MockGrievanceHistory).all()
        seen_live_codes = {r.grievance_id for r in reports}
        for row in history_rows:
            gid = (row.grievance_id or f"HIST-{row.id:05d}").strip()
            if gid in seen_live_codes:
                continue
            locality = (
                (row.broad_location_locality or "").strip()
                or (row.ward or "").strip()
                or "Nanded"
            )
            locality_key = _norm(locality) or "nanded"
            status_str = (row.status or "Submitted").strip()
            is_resolved = status_str.upper() in RESOLVED_STATUSES

            if row.submission_date is not None:
                submitted_at = datetime(
                    row.submission_date.year,
                    row.submission_date.month,
                    row.submission_date.day,
                )
            elif is_resolved and row.resolved_at is not None:
                submitted_at = _naive_utc(row.resolved_at) or datetime.utcnow()
            else:
                continue

            resolved_at = None
            if is_resolved:
                if row.resolution_date is not None:
                    resolved_at = datetime(
                        row.resolution_date.year,
                        row.resolution_date.month,
                        row.resolution_date.day,
                    )
                elif row.resolved_at is not None:
                    resolved_at = _naive_utc(row.resolved_at)
                if resolved_at is None:
                    resolved_at = submitted_at

            category = (row.category or "General Civic").strip()
            reports.append(
                _ReportRecord(
                    grievance_id=gid,
                    grievance_db_id=None,
                    root_incident_db_id=None,
                    root_incident_code=None,
                    category=category,
                    category_group=_category_group(category),
                    locality=locality,
                    locality_key=locality_key,
                    taluka=(row.broad_location_taluka or "").strip() or None,
                    latitude=None,
                    longitude=None,
                    submitted_at=submitted_at,
                    resolved_at=resolved_at,
                    is_resolved=is_resolved,
                    status=status_str,
                    source_origin="mock_history",
                )
            )

    return reports


def _same_spatial_bucket(
    cand: _ReportRecord,
    cluster: _IncidentCluster,
    *,
    radius_km: float,
) -> bool:
    if cand.category_group != cluster.category_group:
        return False
    if (
        cand.latitude is not None
        and cand.longitude is not None
        and cluster.latitude is not None
        and cluster.longitude is not None
    ):
        return haversine_distance(
            cand.latitude,
            cand.longitude,
            cluster.latitude,
            cluster.longitude,
        ) <= radius_km
    return cand.locality_key == cluster.locality_key


def _deduplicate_reports(
    reports: list[_ReportRecord],
    *,
    window_hours: float,
    radius_km: float,
) -> list[_IncidentCluster]:
    """Step 1: Collapse reports sharing a root_incident_id or active 72h/1km window into 1 incident."""
    ordered = sorted(reports, key=lambda r: (r.submitted_at, r.grievance_id))
    by_root: dict[int, _IncidentCluster] = {}
    ungrouped_clusters: list[_IncidentCluster] = []

    for rep in ordered:
        if rep.root_incident_db_id is not None:
            existing = by_root.get(rep.root_incident_db_id)
            if existing is None:
                existing = _IncidentCluster(
                    cluster_id=rep.root_incident_code or format_incident_code(rep.root_incident_db_id),
                    locality=rep.locality,
                    locality_key=rep.locality_key,
                    taluka=rep.taluka,
                    category_group=rep.category_group,
                    latitude=rep.latitude,
                    longitude=rep.longitude,
                    earliest_submitted=rep.submitted_at,
                    latest_submitted=rep.submitted_at,
                    resolved_at=rep.resolved_at,
                    is_resolved=rep.is_resolved,
                    reports=[rep],
                )
                by_root[rep.root_incident_db_id] = existing
            else:
                existing.reports.append(rep)
                existing.earliest_submitted = min(existing.earliest_submitted, rep.submitted_at)
                existing.latest_submitted = max(existing.latest_submitted, rep.submitted_at)
                if rep.latitude is not None and existing.latitude is None:
                    existing.latitude = rep.latitude
                    existing.longitude = rep.longitude
                if rep.resolved_at is not None:
                    existing.resolved_at = (
                        rep.resolved_at
                        if existing.resolved_at is None
                        else max(existing.resolved_at, rep.resolved_at)
                    )
                existing.is_resolved = existing.is_resolved and rep.is_resolved
            continue

        # Ungrouped / historical report: cluster into an active overlapping incident within 72h / 1km.
        matched: Optional[_IncidentCluster] = None
        for cl in reversed(ungrouped_clusters):
            if not _same_spatial_bucket(rep, cl, radius_km=radius_km):
                continue
            hours_since_latest = (rep.submitted_at - cl.latest_submitted).total_seconds() / 3600.0
            if hours_since_latest > window_hours or hours_since_latest < 0:
                continue
            # If the prior incident was already resolved before this report arrived, it is not an active duplicate.
            if cl.is_resolved and cl.resolved_at is not None and rep.submitted_at > cl.resolved_at:
                continue
            matched = cl
            break

        if matched is None:
            ungrouped_clusters.append(
                _IncidentCluster(
                    cluster_id=f"INC-HIST-{rep.grievance_id}",
                    locality=rep.locality,
                    locality_key=rep.locality_key,
                    taluka=rep.taluka,
                    category_group=rep.category_group,
                    latitude=rep.latitude,
                    longitude=rep.longitude,
                    earliest_submitted=rep.submitted_at,
                    latest_submitted=rep.submitted_at,
                    resolved_at=rep.resolved_at,
                    is_resolved=rep.is_resolved,
                    reports=[rep],
                )
            )
        else:
            matched.reports.append(rep)
            matched.earliest_submitted = min(matched.earliest_submitted, rep.submitted_at)
            matched.latest_submitted = max(matched.latest_submitted, rep.submitted_at)
            if rep.resolved_at is not None:
                matched.resolved_at = (
                    rep.resolved_at
                    if matched.resolved_at is None
                    else max(matched.resolved_at, rep.resolved_at)
                )
            matched.is_resolved = matched.is_resolved and rep.is_resolved

    return [*by_root.values(), *ungrouped_clusters]


def _make_hotspot_id(pattern_type: str, locality_key: str, category_group: str) -> str:
    prefix = "HS-REC" if pattern_type == "RECURRING_HOTSPOT" else "HS-INC"
    loc_part = _slug_token(locality_key, 22)
    cat_part = _slug_token(category_group.replace("cat:", ""), 16)
    digest = hashlib.sha256(f"{pattern_type}|{locality_key}|{category_group}".encode("utf-8")).hexdigest()[:6].upper()
    return f"{prefix}-{loc_part}-{cat_part}-{digest}"


def _serialize_approval(row: models.HotspotInspection) -> dict[str, Any]:
    return {
        "hotspot_id": row.hotspot_id,
        "status": row.status,
        "actor": row.actor,
        "approved_by_email": row.approved_by_email,
        "inspection_plan": row.inspection_plan,
        "notes": row.notes,
        "audit_event_id": row.audit_event_id,
        "primary_grievance_id": row.primary_grievance_id,
        "approved_at": row.approved_at,
    }


def get_hotspots_analysis(
    db: Session,
    *,
    include_history: bool = True,
    min_gap_days: int = DEFAULT_MIN_RECURRENCE_GAP_DAYS,
    window_hours: Optional[float] = None,
    radius_km: Optional[float] = None,
) -> dict[str, Any]:
    """Run Steps 1-3: deduplicate bursts first, detect >=14d post-repair hotspots, attach hypotheses."""
    effective_window = float(window_hours if window_hours is not None else config.TIME_WINDOW_HOURS)
    effective_radius = float(radius_km if radius_km is not None else config.GEO_RADIUS_KM)
    effective_gap_days = max(1, int(min_gap_days))

    reports = _collect_reports(db, include_history=include_history)
    incident_clusters = _deduplicate_reports(
        reports,
        window_hours=effective_window,
        radius_km=effective_radius,
    )

    approvals_by_id = {
        row.hotspot_id: row
        for row in db.query(models.HotspotInspection).all()
    }

    buckets: dict[tuple[str, str], list[_IncidentCluster]] = defaultdict(list)
    for cl in incident_clusters:
        buckets[(cl.locality_key, cl.category_group)].append(cl)

    recurring_hotspots: list[dict[str, Any]] = []
    single_incident_clusters: list[dict[str, Any]] = []

    for (loc_key, cat_group), group_clusters in buckets.items():
        ordered_clusters = sorted(
            group_clusters,
            key=lambda c: (c.earliest_submitted, c.cluster_id),
        )
        distinct_count = len(ordered_clusters)
        all_reports = sorted(
            [rep for cl in ordered_clusters for rep in cl.reports],
            key=lambda r: (r.submitted_at, r.grievance_id),
        )
        total_reports = len(all_reports)

        # Measure true post-repair recurrences across separate resolved incidents
        last_resolved_at: Optional[datetime] = None
        post_repair_recurrences = 0
        gap_days_list: list[int] = []

        for cl in ordered_clusters:
            if last_resolved_at is not None:
                gap_days = (cl.earliest_submitted - last_resolved_at).total_seconds() / 86400.0
                if gap_days >= float(effective_gap_days):
                    post_repair_recurrences += 1
                    gap_days_list.append(int(round(gap_days)))
            if cl.is_resolved and cl.resolved_at is not None:
                if last_resolved_at is None or cl.resolved_at > last_resolved_at:
                    last_resolved_at = cl.resolved_at

        pattern_type: Optional[str] = None
        if distinct_count >= 2 and post_repair_recurrences >= 1:
            pattern_type = "RECURRING_HOTSPOT"
        elif distinct_count == 1 and total_reports >= 2:
            pattern_type = "SINGLE_INCIDENT_CLUSTER"

        if pattern_type is None:
            continue

        # Prefer live_grievance display locality spelling when present
        display_locality = next(
            (r.locality for r in all_reports if r.source_origin == "live_grievance"),
            all_reports[0].locality,
        )
        display_taluka = next((r.taluka for r in all_reports if r.taluka), None)
        first_geo = next(
            ((r.latitude, r.longitude) for r in all_reports if r.latitude is not None and r.longitude is not None),
            (None, None),
        )
        lat, lng = _resolve_coordinates(display_locality, first_geo[0], first_geo[1])

        categories_involved = sorted({r.category for r in all_reports})
        span_days = max(
            0,
            int(round((all_reports[-1].submitted_at - all_reports[0].submitted_at).total_seconds() / 86400.0)),
        )
        hotspot_id = _make_hotspot_id(pattern_type, loc_key, cat_group)

        comparison_summary = (
            f"{distinct_count} separate incidents ({total_reports} total reports)"
            if pattern_type == "RECURRING_HOTSPOT"
            else f"1 active incident ({total_reports} duplicate reports)"
        )

        possible_root_cause, uncertainty_note, recommended_inspection = _hypothesis_for_group(
            locality=display_locality,
            category_group=cat_group,
            categories=categories_involved,
            pattern_type=pattern_type,
            distinct_incidents_count=distinct_count,
            total_reports_count=total_reports,
            post_repair_recurrences=post_repair_recurrences,
        )

        approval_row = approvals_by_id.get(hotspot_id)
        review_status = "INSPECTION_APPROVED" if approval_row else "PENDING_OFFICER_REVIEW"

        cited_cases = [
            {
                "grievance_id": r.grievance_id,
                "grievance_db_id": r.grievance_db_id,
                "root_incident_id": r.root_incident_code,
                "category": r.category,
                "submitted_at": r.submitted_at,
                "resolved_at": r.resolved_at,
                "locality": r.locality,
                "status": r.status,
                "source_origin": r.source_origin,
            }
            for r in all_reports
        ]

        item = {
            "hotspot_id": hotspot_id,
            "locality": display_locality,
            "taluka": display_taluka,
            "latitude": lat,
            "longitude": lng,
            "categories_involved": categories_involved,
            "category_group": cat_group,
            "pattern_type": pattern_type,
            "distinct_incidents_count": distinct_count,
            "total_reports_count": total_reports,
            "comparison_summary": comparison_summary,
            "recurrence_span_days": span_days,
            "post_repair_recurrences": post_repair_recurrences,
            "min_post_repair_gap_days": min(gap_days_list) if gap_days_list else None,
            "max_post_repair_gap_days": max(gap_days_list) if gap_days_list else None,
            "cited_cases": cited_cases,
            "possible_root_cause": possible_root_cause,
            "uncertainty_note": uncertainty_note,
            "recommended_preventive_inspection": recommended_inspection,
            "review_status": review_status,
            "inspection_approval": _serialize_approval(approval_row) if approval_row else None,
        }

        if pattern_type == "RECURRING_HOTSPOT":
            recurring_hotspots.append(item)
        else:
            single_incident_clusters.append(item)

    # Sort recurring hotspots by highest post-repair recurrences, then distinct incidents, then live priority
    recurring_hotspots.sort(
        key=lambda x: (
            -int(any(c["source_origin"] == "live_grievance" for c in x["cited_cases"])),
            -x["post_repair_recurrences"],
            -x["distinct_incidents_count"],
            -x["total_reports_count"],
            x["locality"],
        )
    )
    single_incident_clusters.sort(
        key=lambda x: (
            -int(any(c["source_origin"] == "live_grievance" for c in x["cited_cases"])),
            -x["total_reports_count"],
            x["locality"],
        )
    )

    total_cited_cases = sum(x["total_reports_count"] for x in recurring_hotspots) + sum(
        x["total_reports_count"] for x in single_incident_clusters
    )
    inspections_approved_count = sum(
        1 for x in [*recurring_hotspots, *single_incident_clusters] if x["review_status"] == "INSPECTION_APPROVED"
    )

    return {
        "generated_at": datetime.utcnow(),
        "summary": {
            "recurring_hotspots_count": len(recurring_hotspots),
            "single_incident_clusters_count": len(single_incident_clusters),
            "total_cited_cases": total_cited_cases,
            "inspections_approved_count": inspections_approved_count,
            "min_gap_days": effective_gap_days,
            "cluster_window_hours": effective_window,
            "cluster_radius_km": effective_radius,
        },
        "recurring_hotspots": recurring_hotspots,
        "single_incident_clusters": single_incident_clusters,
    }


def schedule_hotspot_inspection(
    db: Session,
    hotspot_id: str,
    *,
    admin: models.User,
    notes: Optional[str] = None,
    inspection_plan: Optional[str] = None,
    include_history: bool = True,
    min_gap_days: int = DEFAULT_MIN_RECURRENCE_GAP_DAYS,
) -> dict[str, Any]:
    """Approve an AI-proposed preventive inspection and record an immutable HUMAN_OFFICER audit event."""
    analysis = get_hotspots_analysis(
        db,
        include_history=include_history,
        min_gap_days=min_gap_days,
    )
    candidates = [*analysis["recurring_hotspots"], *analysis["single_incident_clusters"]]
    target = next((item for item in candidates if item["hotspot_id"] == hotspot_id), None)
    if target is None:
        raise HotspotNotFoundError(f"Hotspot {hotspot_id} was not found in active analysis")

    existing = (
        db.query(models.HotspotInspection)
        .filter(models.HotspotInspection.hotspot_id == hotspot_id)
        .first()
    )
    if existing is not None:
        return {
            "hotspot_id": hotspot_id,
            "already_approved": True,
            "event_type": "INSPECTION_APPROVED",
            "actor": existing.actor,
            "message": f"Preventive inspection for {target['locality']} ({hotspot_id}) was already approved by {existing.approved_by_email}.",
            "approval": _serialize_approval(existing),
            "hotspot": target,
        }

    cleaned_notes = " ".join((notes or "").split()) or None
    plan_text = " ".join((inspection_plan or "").split()) or target["recommended_preventive_inspection"]
    cited_ids = [c["grievance_id"] for c in target["cited_cases"]]

    live_cases = [c for c in target["cited_cases"] if c.get("grievance_db_id") is not None]
    primary_case = live_cases[-1] if live_cases else None
    primary_grievance_id: Optional[int] = primary_case["grievance_db_id"] if primary_case else None

    audit_event_id: Optional[int] = None
    if primary_grievance_id is not None:
        grievance_obj = (
            db.query(models.Grievance)
            .options(joinedload(models.Grievance.incident_membership))
            .filter(models.Grievance.id == primary_grievance_id)
            .first()
        )
        root_inc_id = (
            grievance_obj.incident_membership.root_incident_id
            if grievance_obj and grievance_obj.incident_membership
            else (grievance_obj.root_incident_id if grievance_obj else None)
        )
        ev = models.GrievanceEvent(
            grievance_id=primary_grievance_id,
            root_incident_id=root_inc_id,
            event_type="INSPECTION_APPROVED",
            actor="HUMAN_OFFICER",
            message=(
                f"Preventive inspection approved for {target['locality']} ({hotspot_id}) by {admin.email}: "
                f"{plan_text}"
            ),
            event_metadata={
                "hotspot_id": hotspot_id,
                "locality": target["locality"],
                "pattern_type": target["pattern_type"],
                "categories_involved": target["categories_involved"],
                "cited_grievance_ids": cited_ids,
                "approved_by_email": admin.email,
                "approved_by_user_id": admin.id,
                "notes": cleaned_notes,
            },
        )
        db.add(ev)
        db.flush()
        audit_event_id = ev.id

        db.add(
            models.GrievanceAction(
                grievance_id=primary_grievance_id,
                actor="HUMAN_OFFICER",
                actor_user_id=admin.id,
                action="INSPECTION_APPROVED",
                details={
                    "hotspot_id": hotspot_id,
                    "locality": target["locality"],
                    "inspection_plan": plan_text,
                    "notes": cleaned_notes,
                    "approved_by_email": admin.email,
                    "cited_grievance_ids": cited_ids,
                },
            )
        )

    now = datetime.utcnow()
    inspection_row = models.HotspotInspection(
        hotspot_id=hotspot_id,
        locality=target["locality"],
        category_group=target["category_group"],
        pattern_type=target["pattern_type"],
        status="INSPECTION_APPROVED",
        actor="HUMAN_OFFICER",
        approved_by_user_id=admin.id,
        approved_by_email=admin.email,
        inspection_plan=plan_text,
        notes=cleaned_notes,
        cited_grievance_ids=cited_ids,
        primary_grievance_id=primary_grievance_id,
        audit_event_id=audit_event_id,
        approved_at=now,
    )
    db.add(inspection_row)
    db.commit()
    db.refresh(inspection_row)

    refreshed = get_hotspots_analysis(
        db,
        include_history=include_history,
        min_gap_days=min_gap_days,
    )
    updated_item = next(
        (
            item
            for item in [*refreshed["recurring_hotspots"], *refreshed["single_incident_clusters"]]
            if item["hotspot_id"] == hotspot_id
        ),
        target,
    )

    return {
        "hotspot_id": hotspot_id,
        "already_approved": False,
        "event_type": "INSPECTION_APPROVED",
        "actor": "HUMAN_OFFICER",
        "message": (
            f"Inspection approved and logged as INSPECTION_APPROVED (actor: HUMAN_OFFICER) "
            f"for {updated_item['locality']} ({hotspot_id})."
        ),
        "approval": _serialize_approval(inspection_row),
        "hotspot": updated_item,
    }


def seed_hotspot_demo_pair(
    db: Session,
    *,
    actor_user: Optional[models.User] = None,
) -> dict[str, Any]:
    """Idempotently seed Pattern A (single active leak burst) and Pattern B (3 separated resolved incidents)."""
    seed_default_authorities(db)
    now = datetime.utcnow()
    created_ids: list[str] = []

    # Pattern A: 4 duplicate water-leak reports within 48h under 1 root_incident_id in Ashok Nagar
    seeded_a = False
    existing_burst = (
        db.query(models.RootIncident)
        .filter(
            models.RootIncident.ward == "Ashok Nagar",
            models.RootIncident.linked_count >= 3,
        )
        .first()
    )
    if existing_burst is None:
        seeded_a = True
        burst_reports = [
            (
                "Main drinking water valve leaking heavily near Ashok Nagar Chowk flooding morning lane",
                42,
            ),
            (
                "Burst water pipe near Ashok Nagar Chowk spilling clean water onto main street",
                30,
            ),
            (
                "Continuous pipeline leak near Ashok Nagar Chowk causing knee-deep waterlogging",
                18,
            ),
            (
                "Urgent: Ashok Nagar Chowk water main rupture still flooding road near temple",
                6,
            ),
        ]
        burst_grievances: list[models.Grievance] = []
        for idx, (desc, hours_ago) in enumerate(burst_reports):
            created_at = now - timedelta(hours=hours_ago)
            g = models.Grievance(
                description=desc,
                category="Water Supply",
                priority="High",
                region="Ashok Nagar",
                latitude="19.1615",
                longitude="77.3145",
                solution="Deploy Water Supply valve isolation crew and pressure clamp team.",
                status="In Progress" if idx == 0 else "AI Auto-Dispatched",
                created_at=created_at,
                user_id=actor_user.id if actor_user else None,
            )
            db.add(g)
            db.flush()
            db.add(
                models.GrievanceTriage(
                    grievance_id=g.id,
                    tier="TYPE_2_AUTOMATED",
                    tier_label="Type 2 · Routine Civic Action",
                    title=desc[:72],
                    assigned_authority_id="auth-water",
                    confidence=0.94,
                    ai_reasoning="Duplicate civic burst routed under one shared water repair dispatch.",
                    action_plan="Isolate Ashok Nagar Chowk feeder valve and repair pipe collar.",
                    sla_eta="18h Local Body SLA",
                    source="Web Portal",
                    language="en",
                    ward="Ashok Nagar",
                    landmark="Ashok Nagar Chowk",
                    pin_code="431602",
                    sla_due_at=created_at + timedelta(hours=18),
                )
            )
            burst_grievances.append(g)
            created_ids.append(format_ticket_code(g.id))

        root_g = burst_grievances[0]
        root_inc = models.RootIncident(
            root_grievance_id=root_g.id,
            status="OPEN",
            linked_count=len(burst_grievances),
            work_order_id=f"WO-ASHOK-{root_g.id:04d}",
            category="Water Supply",
            ward="Ashok Nagar",
            latitude=19.1615,
            longitude=77.3145,
            created_at=root_g.created_at,
            updated_at=now - timedelta(hours=6),
        )
        db.add(root_inc)
        db.flush()
        root_inc.incident_code = format_incident_code(root_inc.id)
        if root_g.triage:
            root_g.triage.work_order_id = root_inc.work_order_id

        for idx, g in enumerate(burst_grievances):
            g.root_incident_id = root_inc.id
            db.add(
                models.IncidentMembership(
                    root_incident_id=root_inc.id,
                    grievance_id=g.id,
                    similarity_score=1.0 if idx == 0 else 0.91,
                    semantic_score=1.0 if idx == 0 else 0.91,
                    distance_km=0.0 if idx == 0 else 0.08,
                    hours_apart=0.0 if idx == 0 else float(42 - burst_reports[idx][1]),
                    geo_match_mode="root" if idx == 0 else "haversine",
                    matched_factors=["root_report"] if idx == 0 else ["semantic_similarity", "geo_proximity_km", "within_time_window"],
                    created_at=g.created_at,
                )
            )
            db.add(
                models.GrievanceEvent(
                    grievance_id=g.id,
                    root_incident_id=root_inc.id,
                    event_type="INCIDENT_SPAWNED" if idx == 0 else "DUPLICATE_LINKED",
                    actor="AI_SYSTEM",
                    new_status=g.status,
                    message=(
                        f"Spawned active cluster {root_inc.incident_code} in Ashok Nagar."
                        if idx == 0
                        else f"Linked duplicate leak report into active cluster {root_inc.incident_code}."
                    ),
                    created_at=g.created_at,
                )
            )

    # Pattern B: 3 separate resolved Water/Road incidents months apart in Cidco Sector 4
    seeded_b = False
    existing_recurring_cidco = (
        db.query(models.Grievance)
        .join(models.GrievanceTriage, models.GrievanceTriage.grievance_id == models.Grievance.id)
        .filter(
            models.GrievanceTriage.ward == "Cidco Sector 4",
            models.Grievance.category.in_(["Water Supply", "Roads and Infrastructure"]),
        )
        .count()
    )
    if existing_recurring_cidco < 2:
        seeded_b = True
        recurring_cases = [
            (
                "Underground water supply distribution pipe leak near Cidco Sector 4 Market Gate",
                "Water Supply",
                "auth-water",
                210,
                205,
                "Replaced leaking ferrule clamp and backfilled trench.",
            ),
            (
                "Road cave-in and cratering pavement above utility trench in Cidco Sector 4",
                "Roads and Infrastructure",
                "auth-pwd",
                135,
                130,
                "Patched sunken bitumen layer with hot-mix aggregate.",
            ),
            (
                "Recurring water seepage and pressurized pipe joint leak resurfacing at Cidco Sector 4",
                "Water Supply",
                "auth-water",
                45,
                41,
                "Clamped secondary coupling; repeat moisture observed along trench bed.",
            ),
        ]

        for desc, cat, auth_id, sub_days_ago, res_days_ago, res_note in recurring_cases:
            sub_dt = now - timedelta(days=sub_days_ago)
            res_dt = now - timedelta(days=res_days_ago)
            g = models.Grievance(
                description=desc,
                category=cat,
                priority="High",
                region="Cidco Sector 4",
                latitude="19.1468",
                longitude="77.3342",
                solution=res_note,
                status="Resolved",
                created_at=sub_dt,
                user_id=actor_user.id if actor_user else None,
            )
            db.add(g)
            db.flush()

            root_inc = models.RootIncident(
                root_grievance_id=g.id,
                status="RESOLVED",
                linked_count=1,
                category=cat,
                ward="Cidco Sector 4",
                latitude=19.1468,
                longitude=77.3342,
                created_at=sub_dt,
                updated_at=res_dt,
            )
            db.add(root_inc)
            db.flush()
            root_inc.incident_code = format_incident_code(root_inc.id)
            g.root_incident_id = root_inc.id

            db.add(
                models.GrievanceTriage(
                    grievance_id=g.id,
                    tier="TYPE_2_AUTOMATED",
                    tier_label="Type 2 · Routine Civic Action",
                    title=desc[:72],
                    assigned_authority_id=auth_id,
                    confidence=0.92,
                    ai_reasoning="Historical resolved repair cycle in Cidco Sector 4.",
                    action_plan=res_note,
                    sla_eta="48h Departmental SLA",
                    source="Web Portal",
                    language="en",
                    ward="Cidco Sector 4",
                    landmark="Cidco Sector 4 Circle",
                    pin_code="431603",
                    sla_due_at=sub_dt + timedelta(hours=48),
                    resolved_at=res_dt,
                    solved_by_local_body=True,
                    resolution_note=res_note,
                )
            )
            db.add(
                models.IncidentMembership(
                    root_incident_id=root_inc.id,
                    grievance_id=g.id,
                    similarity_score=1.0,
                    semantic_score=1.0,
                    distance_km=0.0,
                    hours_apart=0.0,
                    geo_match_mode="root",
                    matched_factors=["root_report"],
                    created_at=sub_dt,
                )
            )
            db.add(
                models.GrievanceEvent(
                    grievance_id=g.id,
                    root_incident_id=root_inc.id,
                    event_type="STATUS_UPDATED",
                    actor="HUMAN_OFFICER",
                    previous_status="In Progress",
                    new_status="Resolved",
                    message=f"{format_ticket_code(g.id)} closed: {res_note}",
                    created_at=res_dt,
                )
            )
            created_ids.append(format_ticket_code(g.id))

    if seeded_a or seeded_b:
        db.commit()

    refreshed = get_hotspots_analysis(db, include_history=True)
    return {
        "seeded_pattern_a": seeded_a,
        "seeded_pattern_b": seeded_b,
        "created_grievance_ids": created_ids,
        "message": (
            "Seeded Pattern A (Single Leak Burst in Ashok Nagar) and Pattern B (Recurring Water/Road Hotspot in Cidco Sector 4)."
            if (seeded_a or seeded_b)
            else "Demo comparison pair already exists in the database."
        ),
        "analysis": refreshed,
    }
