from collections import defaultdict
import csv
from datetime import datetime, timedelta
import math
from typing import Any, Optional

from sqlalchemy.orm import Session, joinedload, selectinload

from app import config
from app.config import BACKEND_DIR
from app.core.resilience import app_cache
from app.db import models
from app.services.analytics_service import generate_forecast
from app.services.incident_service import (
    _float_or_none,
    _locality_key,
    _naive_utc,
    _norm,
    format_incident_code,
    format_ticket_code,
    haversine_distance,
)

_RISK_RANK = {"BREACHED": 0, "HIGH": 1, "MEDIUM": 2, "LOW": 3}
_SEVERITY_RANK = {"CRITICAL": 0, "HIGH": 1, "MEDIUM": 2}


_DEPT_TO_AUTHORITY: dict[str, str] = {
    "D001": "auth-pwd",
    "D002": "auth-water",
    "D003": "auth-sanitation",
    "D004": "auth-health",
    "D005": "auth-msedcl",
    "D006": "auth-tahsil-nanded",
    "D007": "auth-tahsil-nanded",
    "D008": "auth-tahsil-nanded",
    "D009": "auth-district-collector",
    "D010": "auth-tahsil-nanded",
    "D011": "auth-tahsil-nanded",
    "D012": "auth-tahsil-nanded",
    "D013": "auth-tahsil-nanded",
    "D014": "auth-tahsil-nanded",
    "D015": "auth-tahsil-nanded",
    "D016": "auth-district-collector",
    "D017": "auth-district-collector",
    "D018": "auth-district-collector",
    "D019": "auth-fire",
    "D020": "auth-district-collector",
}


def _load_dept_directory_map() -> dict[str, str]:
    dir_path = BACKEND_DIR / "data" / "department_directory.csv"
    mapping: dict[str, str] = {}
    if not dir_path.exists():
        return mapping
    with dir_path.open("r", encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
            did = (row.get("department_id") or "").strip()
            dname = (row.get("department_name") or "").strip()
            if did and dname:
                mapping[did] = dname
    return mapping


def _parse_iso_date(raw: str | None) -> Optional[datetime]:
    text = (raw or "").strip()
    if not text:
        return None
    for fmt in ("%Y-%m-%d", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(text[:19], fmt)
        except ValueError:
            continue
    return None


def _parse_csv_bool(raw: str | None) -> Optional[bool]:
    if raw is None or not raw.strip():
        return None
    cleaned = raw.strip().lower()
    if cleaned in {"true", "1", "yes"}:
        return True
    if cleaned in {"false", "0", "no"}:
        return False
    return None


def seed_mock_grievance_history_if_empty(db: Session) -> int:
    """Populate/backfill `mock_grievance_history` idempotently by `grievance_id` from bundled CSV."""
    csv_path = BACKEND_DIR / "data" / "mock_grievance_history.csv"
    if not csv_path.exists():
        return 0

    total_rows = int(db.query(models.MockGrievanceHistory.id).count())
    has_gids = db.query(models.MockGrievanceHistory.id).filter(
        models.MockGrievanceHistory.grievance_id.isnot(None)
    ).first()
    if total_rows > 0 and has_gids is None:
        return 0

    if total_rows >= 800:
        missing_flags = db.query(models.MockGrievanceHistory.id).filter(
            models.MockGrievanceHistory.grievance_id.isnot(None),
            (models.MockGrievanceHistory.sensitive.is_(None))
            | (models.MockGrievanceHistory.status.is_(None)),
        ).first()
        if missing_flags is None:
            return 0

    existing_rows = db.query(models.MockGrievanceHistory).all() if total_rows > 0 else []
    existing_by_gid = {r.grievance_id: r for r in existing_rows if r.grievance_id}

    auth_by_id = {auth.id: auth for auth in db.query(models.Authority).all()}
    dept_directory = _load_dept_directory_map()
    now = datetime.utcnow()
    inserted = 0
    updated = 0

    with csv_path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            gid = (row.get("grievance_id") or "").strip()[:32] or None
            if gid and gid in existing_by_gid:
                existing = existing_by_gid[gid]
                changed = False
                if existing.sensitive is None:
                    existing.sensitive = _parse_csv_bool(row.get("sensitive"))
                    changed = True
                if existing.identity_hiding is None:
                    existing.identity_hiding = _parse_csv_bool(row.get("identity_hiding"))
                    changed = True
                if existing.resolution_actor is None and row.get("resolution_actor"):
                    existing.resolution_actor = (row.get("resolution_actor") or "").strip()[:80] or None
                    changed = True
                if existing.ai_auto_closed is None:
                    existing.ai_auto_closed = _parse_csv_bool(row.get("ai_auto_closed"))
                    changed = True
                if existing.data_origin is None and row.get("data_origin"):
                    existing.data_origin = (row.get("data_origin") or "").strip()[:60] or None
                    changed = True
                if changed:
                    updated += 1
                continue

            # Support both compact format and rich 800-row Nanded historical dataset
            if "submission_date" in row or "department_id" in row:
                sub_dt = _parse_iso_date(row.get("submission_date"))
                res_dt = _parse_iso_date(row.get("resolution_date"))
                dept_id = (row.get("department_id") or "").strip()
                mapped_auth_id = _DEPT_TO_AUTHORITY.get(dept_id)
                authority = auth_by_id.get(mapped_auth_id) if mapped_auth_id else None
                dept = (
                    authority.name
                    if authority and dept_id in {"D001", "D002", "D003", "D004", "D005", "D019", "D020"}
                    else dept_directory.get(dept_id, authority.name if authority else dept_id or "Municipal Services")
                )
                cat = (row.get("category") or "General Civic").strip()
                ward = (row.get("broad_location_locality") or row.get("broad_location_taluka") or "Nanded").strip()
                try:
                    sla_days = max(1, int(float(row.get("sla_days") or 3)))
                except (TypeError, ValueError):
                    sla_days = 3
                sla_hours = sla_days * 24
                if sub_dt and res_dt:
                    resolution_hours = max(4.0, (res_dt - sub_dt).total_seconds() / 3600.0)
                    resolved_at = min(res_dt, now)
                else:
                    resolution_hours = round(float(sla_hours) * 0.5, 2)
                    resolved_at = min(sub_dt or now, now)
                req_auth = authority.id if authority else None
            else:
                dept = (row.get("department") or "").strip()
                cat = (row.get("category") or "").strip()
                ward = (row.get("ward") or "").strip()
                if not dept or not cat or not ward:
                    continue
                try:
                    sla_hours = max(1, int(float(row.get("sla_hours") or 24)))
                    resolution_hours = max(0.1, float(row.get("resolution_hours") or sla_hours))
                    days_ago = max(0, int(float(row.get("days_ago") or 7)))
                except (TypeError, ValueError):
                    continue
                req_auth = (row.get("authority_id") or "").strip()
                req_auth = req_auth if req_auth in auth_by_id else None
                resolved_at = now - timedelta(days=days_ago)

            db.add(
                models.MockGrievanceHistory(
                    grievance_id=gid,
                    complaint_text=(row.get("complaint_text") or "").strip() or None,
                    category_id=(row.get("category_id") or "").strip()[:32] or None,
                    subcategory=(row.get("subcategory") or "").strip()[:220] or None,
                    department_id=(row.get("department_id") or "").strip()[:32] or None,
                    broad_location_taluka=(row.get("broad_location_taluka") or "").strip()[:120] or None,
                    broad_location_locality=(row.get("broad_location_locality") or "").strip()[:180] or None,
                    submission_date=sub_dt.date() if "submission_date" in row and sub_dt else None,
                    resolution_date=res_dt.date() if "resolution_date" in row and res_dt else None,
                    status=(row.get("status") or "").strip()[:60] or None,
                    resolution_text=(row.get("resolution_text") or "").strip() or None,
                    citizen_feedback=(row.get("citizen_feedback") or "").strip()[:120] or None,
                    priority=(row.get("priority") or "").strip()[:40] or None,
                    sla_days=int(float(row["sla_days"])) if row.get("sla_days") else None,
                    sensitive=_parse_csv_bool(row.get("sensitive")),
                    identity_hiding=_parse_csv_bool(row.get("identity_hiding")),
                    resolution_actor=(row.get("resolution_actor") or "").strip()[:80] or None,
                    ai_auto_closed=_parse_csv_bool(row.get("ai_auto_closed")),
                    data_origin=(row.get("data_origin") or "").strip()[:60] or None,
                    authority_id=req_auth,
                    department=dept[:220],
                    category=cat[:160],
                    ward=ward[:180],
                    sla_hours=sla_hours,
                    resolution_hours=round(resolution_hours, 2),
                    breached=resolution_hours > sla_hours,
                    resolved_at=resolved_at,
                )
            )
            inserted += 1

    if inserted or updated:
        db.commit()
    return inserted


def _linear_percentile(sorted_values: list[float], quantile: float) -> float:
    if not sorted_values:
        return 0.0
    if len(sorted_values) == 1:
        return float(sorted_values[0])
    pos = max(0.0, min(1.0, quantile)) * (len(sorted_values) - 1)
    lower = math.floor(pos)
    upper = math.ceil(pos)
    if lower == upper:
        return float(sorted_values[lower])
    fraction = pos - lower
    return float(sorted_values[lower] + fraction * (sorted_values[upper] - sorted_values[lower]))


def _summarize_samples(samples: list[tuple[float, int]]) -> dict[str, Any]:
    durations = sorted(max(0.1, float(hours)) for hours, _ in samples)
    count = len(samples)
    avg_hours = sum(durations) / count
    p85_hours = _linear_percentile(durations, 0.85)
    breaches = sum(1 for hours, sla in samples if hours > max(1, sla))
    breach_rate = (100.0 * breaches) / count
    return {
        "sample_count": count,
        "avg_resolution_hours": round(avg_hours, 2),
        "p85_resolution_hours": round(p85_hours, 2),
        "historical_breach_rate": round(breach_rate, 1),
    }


def compute_historical_baselines(db: Session) -> dict[str, Any]:
    """Load MockGrievanceHistory plus resolved tickets grouped by (department, category, ward)."""
    by_tuple: dict[tuple[str, str, str], list[tuple[float, int]]] = defaultdict(list)
    by_dept: dict[str, list[tuple[float, int]]] = defaultdict(list)
    by_dept_cat: dict[tuple[str, str], dict[str, Any]] = {}
    global_samples: list[tuple[float, int]] = []

    history_rows = (
        db.query(models.MockGrievanceHistory)
        .filter(
            models.MockGrievanceHistory.status.is_(None)
            | models.MockGrievanceHistory.status.in_(["Resolved", "Closed", "RESOLVED", "CLOSED"])
        )
        .all()
    )
    for row in history_rows:
        sample = (float(row.resolution_hours), int(row.sla_hours))
        d_key = _norm(row.department)
        c_key = _norm(row.category)
        w_key = _norm(row.ward)
        by_tuple[(d_key, c_key, w_key)].append(sample)
        by_dept[d_key].append(sample)
        global_samples.append(sample)

        dc_key = (d_key, c_key)
        bucket = by_dept_cat.setdefault(
            dc_key,
            {
                "department": row.department,
                "authority_id": row.authority_id,
                "category": row.category,
                "sla_hours": int(row.sla_hours),
                "samples": [],
            },
        )
        bucket["samples"].append(sample)

    resolved_tickets = (
        db.query(models.Grievance)
        .options(joinedload(models.Grievance.triage).joinedload(models.GrievanceTriage.authority))
        .filter(models.Grievance.status.in_(["Resolved", "RESOLVED", "CLOSED"]))
        .all()
    )
    for g in resolved_tickets:
        triage = g.triage
        if not triage or not triage.resolved_at or not g.created_at:
            continue
        created = _naive_utc(g.created_at)
        resolved = _naive_utc(triage.resolved_at)
        if not created or not resolved:
            continue
        res_hours = max(0.25, (resolved - created).total_seconds() / 3600.0)
        authority = triage.authority
        dept_name = authority.name if authority else "District Collectorate Apex"
        sla_hours = int(authority.sla_hours) if authority else 24
        cat_name = g.category or "General"
        ward_name = triage.ward or g.region or "Nanded"
        sample = (res_hours, sla_hours)
        d_key = _norm(dept_name)
        c_key = _norm(cat_name)
        w_key = _norm(ward_name)
        by_tuple[(d_key, c_key, w_key)].append(sample)
        by_dept[d_key].append(sample)
        global_samples.append(sample)

        dc_key = (d_key, c_key)
        bucket = by_dept_cat.setdefault(
            dc_key,
            {
                "department": dept_name,
                "authority_id": authority.id if authority else None,
                "category": cat_name,
                "sla_hours": sla_hours,
                "samples": [],
            },
        )
        bucket["samples"].append(sample)

    return {
        "by_tuple": by_tuple,
        "by_dept": by_dept,
        "by_dept_cat": by_dept_cat,
        "global_samples": global_samples,
    }


def _lookup_baseline(
    baselines: dict[str, Any],
    *,
    department: str,
    category: str | None,
    ward: str | None,
    fallback_sla_hours: int,
) -> dict[str, Any]:
    d_key = _norm(department)
    c_key = _norm(category)
    w_key = _norm(ward)
    tuple_samples = baselines["by_tuple"].get((d_key, c_key, w_key), [])
    if len(tuple_samples) >= 3:
        stats = _summarize_samples(tuple_samples)
        stats["used_department_fallback"] = False
        return stats

    dept_samples = baselines["by_dept"].get(d_key, [])
    if dept_samples:
        stats = _summarize_samples(dept_samples)
        stats["used_department_fallback"] = True
        return stats

    global_samples = baselines["global_samples"]
    if global_samples:
        stats = _summarize_samples(global_samples)
        stats["used_department_fallback"] = True
        return stats

    return {
        "sample_count": 0,
        "avg_resolution_hours": round(fallback_sla_hours * 0.6, 2),
        "p85_resolution_hours": round(fallback_sla_hours * 0.85, 2),
        "historical_breach_rate": 0.0,
        "used_department_fallback": True,
    }


def _batch_category_velocity_and_forecasts(
    db: Session,
    *,
    now: datetime,
) -> tuple[dict[str, tuple[int, int]], dict[str, dict[str, Any]]]:
    """Prefetch 7d/14d grievance velocity counts and category forecasts in 1-2 SQL queries."""
    recent_cutoff = now - timedelta(days=7)
    prior_cutoff = now - timedelta(days=14)
    velocity: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    total_by_cat: dict[str, int] = defaultdict(int)

    rows = db.query(models.Grievance.category, models.Grievance.created_at).all()
    for cat_raw, created_at in rows:
        cat_label = (cat_raw or "").strip()
        if cat_label:
            total_by_cat[cat_label.casefold()] += 1
        if not cat_label or created_at is None:
            continue
        ts = _naive_utc(created_at) or created_at
        if ts >= recent_cutoff:
            velocity[cat_label.casefold()][0] += 1
        elif ts >= prior_cutoff:
            velocity[cat_label.casefold()][1] += 1

    today = now.date()
    forecast_cache: dict[str, dict[str, Any]] = {}
    for cat_key, total_count in total_by_cat.items():
        daily_avg = round(total_count / 7.0, 2) if total_count > 0 else 2.0
        forecast = []
        for i in range(1, 8):
            target_date = (today + timedelta(days=i)).isoformat()
            projected = round(daily_avg * (1.1 if (today + timedelta(days=i)).weekday() < 5 else 0.85), 1)
            forecast.append({"date": target_date, "predicted_grievances": projected})
        forecast_cache[cat_key] = {
            "total_historical": total_count,
            "daily_average": daily_avg,
            "forecast": forecast,
        }

    return (
        {k: (vals[0], vals[1]) for k, vals in velocity.items()},
        forecast_cache,
    )


def _prophet_surge_factor(
    db: Session,
    *,
    open_backlog: int,
    category: str | None,
    forecast_cache: dict[str, dict[str, Any]],
    velocity_by_category: Optional[dict[str, tuple[int, int]]] = None,
) -> tuple[float, float, bool]:
    cat_raw = (category or "General").strip() or "General"
    cat_key = cat_raw.casefold()
    if cat_key not in forecast_cache and cat_raw not in forecast_cache:
        if velocity_by_category is not None:
            baseline = app_cache.get(f"analytics:baseline:{cat_key}") or {}
            daily_val = float(baseline.get("daily_baseline", 2.0))
            today = datetime.utcnow().date()
            forecast_cache[cat_key] = {
                "daily_average": daily_val,
                "forecast": [
                    {
                        "date": (today + timedelta(days=i)).isoformat(),
                        "predicted_grievances": round(
                            daily_val * (1.1 if (today + timedelta(days=i)).weekday() < 5 else 0.85),
                            1,
                        ),
                    }
                    for i in range(1, 8)
                ],
            }
        else:
            try:
                forecast_cache[cat_key] = generate_forecast(db=db, days_ahead=7, category=cat_raw)
            except Exception:
                forecast_cache[cat_key] = {"daily_average": 1.0, "forecast": []}

    fc = forecast_cache.get(cat_key) or forecast_cache.get(cat_raw) or {"daily_average": 1.0, "forecast": []}
    daily_avg = max(0.5, float(fc.get("daily_average") or 1.0))
    points = fc.get("forecast") or []
    predicted_7d = sum(float(pt.get("predicted_grievances") or 0.0) for pt in points)
    predicted_daily = predicted_7d / max(1, len(points)) if points else daily_avg

    if velocity_by_category is not None and category:
        recent_count, prior_count = velocity_by_category.get(category.strip().casefold(), (0, 0))
    elif category:
        now = datetime.utcnow()
        recent_cutoff = now - timedelta(days=7)
        prior_cutoff = now - timedelta(days=14)
        recent_count = (
            db.query(models.Grievance.id)
            .filter(
                models.Grievance.category == category,
                models.Grievance.created_at >= recent_cutoff,
            )
            .count()
        )
        prior_count = (
            db.query(models.Grievance.id)
            .filter(
                models.Grievance.category == category,
                models.Grievance.created_at >= prior_cutoff,
                models.Grievance.created_at < recent_cutoff,
            )
            .count()
        )
    else:
        recent_count, prior_count = 0, 0
    velocity_ratio = (
        recent_count / max(1.0, float(prior_count))
        if prior_count > 0 or recent_count >= 3
        else 1.0
    )
    surge_ratio = max(predicted_daily / daily_avg, min(2.0, velocity_ratio))

    backlog_load = min(0.45, max(0, open_backlog - 1) * 0.06)
    prophet_delta = max(0.0, (surge_ratio - 1.0) * 0.35)
    multiplier = round(1.0 + backlog_load + prophet_delta, 3)
    surge_flag = bool(surge_ratio >= 1.15 or open_backlog >= 3)
    return multiplier, round(predicted_7d, 1), surge_flag


def _detect_recurrence_map(
    db: Session,
    targets: list[models.Grievance],
    *,
    now: datetime,
) -> dict[int, tuple[bool, int, Optional[str]]]:
    """Detect >= RECURRENCE_THRESHOLD complaints in same (category, ward) or <=1km in 30 days."""
    window_days = int(config.RECURRENCE_WINDOW_DAYS)
    threshold = int(config.RECURRENCE_THRESHOLD)
    radius_km = float(config.GEO_RADIUS_KM)
    cutoff = now - timedelta(days=window_days)

    recent_rows = (
        db.query(models.Grievance)
        .options(joinedload(models.Grievance.triage))
        .filter(models.Grievance.created_at >= cutoff)
        .all()
    )

    parsed_recent: list[tuple[int, str, Optional[str], Optional[float], Optional[float], str]] = []
    for item in recent_rows:
        cat_norm = _norm(item.category)
        if not cat_norm:
            continue
        ward_raw = (item.triage.ward if item.triage else None) or item.region
        loc_key = _locality_key(item.triage.ward if item.triage else None, item.region)
        lat = _float_or_none(item.latitude)
        lon = _float_or_none(item.longitude)
        display_loc = ward_raw or "the area"
        parsed_recent.append((item.id, cat_norm, loc_key, lat, lon, display_loc))

    results: dict[int, tuple[bool, int, Optional[str]]] = {}
    for target in targets:
        t_cat = _norm(target.category)
        if not t_cat:
            results[target.id] = (False, 0, None)
            continue
        t_ward_raw = (target.triage.ward if target.triage else None) or target.region
        t_loc = _locality_key(target.triage.ward if target.triage else None, target.region)
        t_lat = _float_or_none(target.latitude)
        t_lon = _float_or_none(target.longitude)

        matches = 0
        for r_id, r_cat, r_loc, r_lat, r_lon, _ in parsed_recent:
            if r_cat != t_cat:
                continue
            geo_ok = False
            if t_lat is not None and t_lon is not None and r_lat is not None and r_lon is not None:
                if haversine_distance(t_lat, t_lon, r_lat, r_lon) <= radius_km:
                    geo_ok = True
            if not geo_ok and t_loc and r_loc and t_loc == r_loc:
                geo_ok = True
            if geo_ok:
                matches += 1

        is_recurring = matches >= threshold
        reason = None
        if is_recurring:
            loc_label = t_ward_raw if t_ward_raw and t_ward_raw.lower() != "unknown" else "this 1.0 km zone"
            cat_label = (target.category or "civic").lower()
            reason = (
                f"{matches} similar {cat_label} faults reported in {loc_label} "
                f"in the last {window_days} days"
            )
        results[target.id] = (is_recurring, matches, reason)
    return results


def classify_sla_risk(
    elapsed_ratio: float,
    predicted_overrun_hours: float = 0.0,
    alert_threshold: float | None = None,
) -> str:
    """Classify an open grievance into LOW, MEDIUM, HIGH, or BREACHED SLA risk."""
    threshold = float(config.SLA_ALERT_THRESHOLD if alert_threshold is None else alert_threshold)
    if elapsed_ratio >= 1.0:
        return "BREACHED"
    if elapsed_ratio >= threshold or predicted_overrun_hours > 0:
        return "HIGH"
    if elapsed_ratio >= 0.50:
        return "MEDIUM"
    return "LOW"


def _recommended_action(
    *,
    risk_level: str,
    is_recurring: bool,
    predicted_overrun_hours: float,
    department: str,
) -> str:
    if risk_level == "BREACHED":
        return f"Immediate District intervention: escalate {department} ticket and reassign standby crew."
    if is_recurring and risk_level == "HIGH":
        return f"Audit recurring root cause in {department} and deploy permanent preventive maintenance."
    if risk_level == "HIGH" and predicted_overrun_hours > 0:
        return f"Pre-emptive priority boost (+{predicted_overrun_hours:.1f}h overrun forecast) before SLA expiry."
    if risk_level == "HIGH":
        return f"Issue pre-breach reminder to {department} nodal officer immediately."
    if is_recurring:
        return "Schedule preventive inspection for recurring neighborhood hotspot."
    if risk_level == "MEDIUM":
        return f"Monitor SLA clock closely and verify field team dispatch with {department}."
    return "On track within configured department SLA."


def _ensure_escalation_alert(
    db: Session,
    *,
    grievance: models.Grievance,
    root_incident_id: Optional[int],
    authority_id: Optional[str],
    department: str,
    alert_type: str,
    severity: str,
    message: str,
    metadata: dict[str, Any],
    preloaded_alerts: Optional[dict[tuple[int, str], models.EscalationAlert]] = None,
) -> Optional[models.EscalationAlert]:
    key = (grievance.id, alert_type)
    if preloaded_alerts is not None:
        existing = preloaded_alerts.get(key)
    else:
        existing = (
            db.query(models.EscalationAlert)
            .filter(
                models.EscalationAlert.grievance_id == grievance.id,
                models.EscalationAlert.alert_type == alert_type,
                models.EscalationAlert.acknowledged_at.is_(None),
            )
            .first()
        )
    if existing is not None:
        if _SEVERITY_RANK.get(severity, 9) < _SEVERITY_RANK.get(existing.severity, 9):
            existing.severity = severity
            existing.message = message
            existing.alert_metadata = metadata
        return None

    alert = models.EscalationAlert(
        grievance_id=grievance.id,
        root_incident_id=root_incident_id,
        authority_id=authority_id,
        department=department,
        alert_type=alert_type,
        severity=severity,
        message=message,
        alert_metadata=metadata,
    )
    db.add(alert)
    if preloaded_alerts is not None:
        preloaded_alerts[key] = alert
    return alert


def evaluate_sla_risks(
    db: Session,
    *,
    authority_ids: Optional[set[str]] = None,
    create_alerts: bool = True,
    now: datetime | None = None,
    precomputed_baselines: Optional[dict[str, Any]] = None,
    precomputed_velocity: Optional[dict[str, tuple[int, int]]] = None,
    precomputed_forecasts: Optional[dict[str, dict[str, Any]]] = None,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Score every open grievance for SLA risk, overrun prediction, and recurrence."""
    ref_now = _naive_utc(now) or datetime.utcnow()
    baselines = precomputed_baselines if precomputed_baselines is not None else compute_historical_baselines(db)

    query = (
        db.query(models.Grievance)
        .options(
            joinedload(models.Grievance.triage).joinedload(models.GrievanceTriage.authority),
            selectinload(models.Grievance.incident_membership)
            .joinedload(models.IncidentMembership.root_incident)
            .selectinload(models.RootIncident.members),
        )
        .filter(models.Grievance.status.notin_(["Resolved", "RESOLVED", "CLOSED"]))
    )
    open_rows = query.order_by(models.Grievance.created_at.asc()).all()

    backlog_by_auth: dict[str, int] = defaultdict(int)
    for g in open_rows:
        auth_id = g.triage.assigned_authority_id if g.triage else None
        if auth_id:
            backlog_by_auth[auth_id] += 1

    scoped_rows = [
        g
        for g in open_rows
        if authority_ids is None
        or (g.triage and g.triage.assigned_authority_id in authority_ids)
    ]

    recurrence_map = _detect_recurrence_map(db, scoped_rows, now=ref_now)
    if precomputed_velocity is not None and precomputed_forecasts is not None:
        velocity_by_category = precomputed_velocity
        forecast_cache = precomputed_forecasts
    else:
        velocity_by_category, forecast_cache = _batch_category_velocity_and_forecasts(db, now=ref_now)
    preloaded_alerts: Optional[dict[tuple[int, str], models.EscalationAlert]] = None
    if create_alerts and scoped_rows:
        open_alert_rows = (
            db.query(models.EscalationAlert)
            .filter(
                models.EscalationAlert.grievance_id.in_([g.id for g in scoped_rows]),
                models.EscalationAlert.acknowledged_at.is_(None),
            )
            .all()
        )
        preloaded_alerts = {(row.grievance_id, row.alert_type): row for row in open_alert_rows}
    elif create_alerts:
        preloaded_alerts = {}
    alert_threshold = float(config.SLA_ALERT_THRESHOLD)

    risk_items: list[dict[str, Any]] = []
    counts = {
        "scanned_count": len(scoped_rows),
        "breached_count": 0,
        "high_risk_count": 0,
        "medium_risk_count": 0,
        "low_risk_count": 0,
        "recurring_count": 0,
        "alerts_created": 0,
    }

    for g in scoped_rows:
        triage = g.triage
        authority = triage.authority if triage else None
        authority_id = authority.id if authority else (triage.assigned_authority_id if triage else None)
        dept_name = authority.name if authority else "District Collectorate Apex"
        sla_hours = max(1, int(authority.sla_hours) if authority else 24)
        ward = (triage.ward if triage else None) or g.region

        created_at = _naive_utc(g.created_at) or ref_now
        elapsed_hours = max(0.0, (ref_now - created_at).total_seconds() / 3600.0)
        elapsed_ratio = elapsed_hours / sla_hours
        elapsed_pct = round(elapsed_ratio * 100.0, 1)
        remaining_hours = round(max(0.0, sla_hours - elapsed_hours), 2)

        baseline = _lookup_baseline(
            baselines,
            department=dept_name,
            category=g.category,
            ward=ward,
            fallback_sla_hours=sla_hours,
        )
        open_backlog = backlog_by_auth.get(authority_id or "", 1)
        surge_factor, _, _ = _prophet_surge_factor(
            db,
            open_backlog=open_backlog,
            category=g.category,
            forecast_cache=forecast_cache,
            velocity_by_category=velocity_by_category,
        )
        predicted_total = round(
            max(elapsed_hours, float(baseline["p85_resolution_hours"]) * surge_factor),
            2,
        )
        predicted_overrun_hours = round(max(0.0, predicted_total - sla_hours), 2)

        risk_level = classify_sla_risk(
            elapsed_ratio,
            predicted_overrun_hours=predicted_overrun_hours,
            alert_threshold=alert_threshold,
        )
        if risk_level == "BREACHED":
            counts["breached_count"] += 1
        elif risk_level == "HIGH":
            counts["high_risk_count"] += 1
        elif risk_level == "MEDIUM":
            counts["medium_risk_count"] += 1
        else:
            counts["low_risk_count"] += 1

        is_recurring, recurrence_count, recurrence_reason = recurrence_map.get(g.id, (False, 0, None))
        if is_recurring:
            counts["recurring_count"] += 1

        membership = g.incident_membership
        root_inc = membership.root_incident if membership else None
        root_inc_num_id = root_inc.id if root_inc else g.root_incident_id
        root_inc_code = (
            (root_inc.incident_code or format_incident_code(root_inc.id))
            if root_inc
            else (format_incident_code(root_inc_num_id) if root_inc_num_id else None)
        )
        linked_count = (
            max(root_inc.linked_count or 1, len(root_inc.members or []), 1)
            if root_inc
            else 1
        )
        ticket_code = format_ticket_code(g.id)

        if create_alerts:
            base_meta = {
                "ticket_id": ticket_code,
                "root_incident_id": root_inc_code,
                "category": g.category,
                "ward": ward,
                "elapsed_pct": elapsed_pct,
                "remaining_hours": remaining_hours,
                "predicted_overrun_hours": predicted_overrun_hours,
                "prophet_surge_factor": surge_factor,
                "is_recurring": is_recurring,
                "recurrence_count": recurrence_count,
            }
            if elapsed_ratio >= 1.0:
                created = _ensure_escalation_alert(
                    db,
                    grievance=g,
                    root_incident_id=root_inc_num_id,
                    authority_id=authority_id,
                    department=dept_name,
                    alert_type="SLA_PRE_BREACH",
                    severity="CRITICAL",
                    message=(
                        f"{ticket_code} has breached {sla_hours}h SLA ({elapsed_pct:.0f}% elapsed) "
                        f"under {dept_name}."
                    ),
                    metadata=base_meta,
                    preloaded_alerts=preloaded_alerts,
                )
                if created:
                    counts["alerts_created"] += 1
            elif elapsed_ratio >= alert_threshold:
                created = _ensure_escalation_alert(
                    db,
                    grievance=g,
                    root_incident_id=root_inc_num_id,
                    authority_id=authority_id,
                    department=dept_name,
                    alert_type="SLA_PRE_BREACH",
                    severity="HIGH",
                    message=(
                        f"Pre-breach alert for {ticket_code}: {elapsed_pct:.0f}% of {sla_hours}h SLA elapsed "
                        f"({remaining_hours:.1f}h remaining)."
                    ),
                    metadata=base_meta,
                    preloaded_alerts=preloaded_alerts,
                )
                if created:
                    counts["alerts_created"] += 1

            if predicted_overrun_hours > 0:
                overrun_sev = "CRITICAL" if predicted_overrun_hours >= sla_hours * 0.5 else "HIGH"
                created = _ensure_escalation_alert(
                    db,
                    grievance=g,
                    root_incident_id=root_inc_num_id,
                    authority_id=authority_id,
                    department=dept_name,
                    alert_type="PREDICTED_OVERRUN",
                    severity=overrun_sev,
                    message=(
                        f"Predicted SLA overrun of +{predicted_overrun_hours:.1f}h for {ticket_code} "
                        f"(p85={baseline['p85_resolution_hours']:.1f}h × surge {surge_factor:.2f}x vs {sla_hours}h SLA)."
                    ),
                    metadata=base_meta,
                    preloaded_alerts=preloaded_alerts,
                )
                if created:
                    counts["alerts_created"] += 1

            if is_recurring:
                rec_sev = "HIGH" if risk_level in {"HIGH", "BREACHED"} else "MEDIUM"
                created = _ensure_escalation_alert(
                    db,
                    grievance=g,
                    root_incident_id=root_inc_num_id,
                    authority_id=authority_id,
                    department=dept_name,
                    alert_type="CHRONIC_RECURRENCE",
                    severity=rec_sev,
                    message=recurrence_reason or f"Chronic recurrence detected near {ticket_code}.",
                    metadata=base_meta,
                    preloaded_alerts=preloaded_alerts,
                )
                if created:
                    counts["alerts_created"] += 1

        rec_action = _recommended_action(
            risk_level=risk_level,
            is_recurring=is_recurring,
            predicted_overrun_hours=predicted_overrun_hours,
            department=dept_name,
        )
        risk_items.append(
            {
                "grievance_db_id": g.id,
                "grievance_id": ticket_code,
                "root_incident_id": root_inc_code,
                "linked_reports_count": linked_count,
                "title": triage.title if triage else g.description[:80],
                "department": dept_name,
                "authority_id": authority_id,
                "category": g.category,
                "ward": ward,
                "status": g.status,
                "priority": g.priority,
                "sla_hours": sla_hours,
                "elapsed_hours": round(elapsed_hours, 2),
                "elapsed_pct": elapsed_pct,
                "remaining_hours": remaining_hours,
                "avg_resolution_hours": baseline["avg_resolution_hours"],
                "p85_resolution_hours": baseline["p85_resolution_hours"],
                "historical_breach_rate": baseline["historical_breach_rate"],
                "historical_sample_count": baseline["sample_count"],
                "used_department_fallback": baseline["used_department_fallback"],
                "prophet_surge_factor": surge_factor,
                "predicted_completion_hours": predicted_total,
                "predicted_overrun_hours": predicted_overrun_hours,
                "risk_level": risk_level,
                "is_recurring": is_recurring,
                "recurrence_count": recurrence_count,
                "recurrence_reason": recurrence_reason,
                "recommended_action": rec_action,
                "active_alert_ids": [],
                "created_at": g.created_at,
            }
        )

    if create_alerts:
        db.commit()

    # Attach open unacknowledged EscalationAlert IDs per grievance in one query
    grievance_ids = [item["grievance_db_id"] for item in risk_items]
    if grievance_ids:
        open_alerts = (
            db.query(models.EscalationAlert.id, models.EscalationAlert.grievance_id)
            .filter(
                models.EscalationAlert.grievance_id.in_(grievance_ids),
                models.EscalationAlert.acknowledged_at.is_(None),
            )
            .all()
        )
        alerts_by_gid: dict[int, list[int]] = defaultdict(list)
        for alert_id, gid in open_alerts:
            alerts_by_gid[gid].append(alert_id)
        for item in risk_items:
            item["active_alert_ids"] = alerts_by_gid.get(item["grievance_db_id"], [])

    risk_items.sort(
        key=lambda item: (
            _RISK_RANK.get(item["risk_level"], 9),
            -float(item["elapsed_pct"]),
            -float(item["predicted_overrun_hours"]),
            -int(item["recurrence_count"]),
        )
    )
    return risk_items, counts


def compute_sla_bottlenecks(
    db: Session,
    *,
    authority_ids: Optional[set[str]] = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Compute historical bottleneck metrics, chronic wards, Prophet surges, and KPI summary."""
    ref_now = _naive_utc(now) or datetime.utcnow()
    baselines = compute_historical_baselines(db)
    velocity_by_category, forecast_cache = _batch_category_velocity_and_forecasts(db, now=ref_now)
    risk_items, _ = evaluate_sla_risks(
        db,
        authority_ids=authority_ids,
        create_alerts=False,
        now=ref_now,
        precomputed_baselines=baselines,
        precomputed_velocity=velocity_by_category,
        precomputed_forecasts=forecast_cache,
    )

    open_backlog_by_dc: dict[tuple[str, str], int] = defaultdict(int)
    for item in risk_items:
        open_backlog_by_dc[(_norm(item["department"]), _norm(item["category"]))] += 1

    metrics_list: list[dict[str, Any]] = []
    for (d_key, c_key), bucket in baselines["by_dept_cat"].items():
        if authority_ids is not None and bucket.get("authority_id") not in authority_ids:
            continue
        summary = _summarize_samples(bucket["samples"])
        backlog = open_backlog_by_dc.get((d_key, c_key), 0)
        surge_factor, pred_7d, surge_flag = _prophet_surge_factor(
            db,
            open_backlog=backlog,
            category=bucket["category"],
            forecast_cache=forecast_cache,
            velocity_by_category=velocity_by_category,
        )
        metrics_list.append(
            {
                "department": bucket["department"],
                "authority_id": bucket.get("authority_id"),
                "category": bucket["category"],
                "sample_count": summary["sample_count"],
                "sla_hours": int(bucket["sla_hours"]),
                "avg_resolution_hours": summary["avg_resolution_hours"],
                "p85_resolution_hours": summary["p85_resolution_hours"],
                "historical_breach_rate": summary["historical_breach_rate"],
                "open_backlog": backlog,
                "prophet_7d_predicted": pred_7d,
                "prophet_surge_factor": surge_factor,
                "prophet_surge_flag": surge_flag,
            }
        )

    metrics_list.sort(
        key=lambda row: (
            -float(row["historical_breach_rate"]),
            -float(row["avg_resolution_hours"]),
            -int(row["sample_count"]),
        )
    )

    # Top recurring wards over the last RECURRENCE_WINDOW_DAYS
    cutoff = ref_now - timedelta(days=int(config.RECURRENCE_WINDOW_DAYS))
    recent_query = (
        db.query(models.Grievance)
        .options(joinedload(models.Grievance.triage))
        .filter(models.Grievance.created_at >= cutoff)
    )
    ward_counts: dict[tuple[str, str], dict[str, Any]] = {}
    for g in recent_query.all():
        if authority_ids is not None:
            auth_id = g.triage.assigned_authority_id if g.triage else None
            if auth_id not in authority_ids:
                continue
        ward_raw = (g.triage.ward if g.triage else None) or g.region or "Nanded"
        cat_raw = g.category or "General"
        key = (_norm(ward_raw), _norm(cat_raw))
        entry = ward_counts.setdefault(
            key,
            {"ward": ward_raw, "category": cat_raw, "complaint_count_30d": 0},
        )
        entry["complaint_count_30d"] += 1

    threshold = int(config.RECURRENCE_THRESHOLD)
    top_wards = sorted(
        [
            {
                **entry,
                "is_chronic": entry["complaint_count_30d"] >= threshold,
            }
            for entry in ward_counts.values()
        ],
        key=lambda x: (-int(x["complaint_count_30d"]), x["ward"]),
    )[:10]

    alerts_query = db.query(models.EscalationAlert.id).filter(
        models.EscalationAlert.acknowledged_at.is_(None)
    )
    if authority_ids is not None:
        alerts_query = alerts_query.filter(models.EscalationAlert.authority_id.in_(list(authority_ids)))
    active_alerts_count = alerts_query.count()

    at_risk_count = sum(
        1 for item in risk_items if item["risk_level"] in {"BREACHED", "HIGH", "MEDIUM"}
    )
    recurring_count = sum(1 for item in risk_items if item["is_recurring"])
    top_dept = metrics_list[0] if metrics_list else None

    return {
        "kpis": {
            "at_risk_count": at_risk_count,
            "active_alerts_count": active_alerts_count,
            "chronic_recurring_count": max(
                recurring_count,
                sum(1 for w in top_wards if w["is_chronic"]),
            ),
            "top_bottleneck_department": top_dept["department"] if top_dept else None,
            "top_bottleneck_breach_rate": float(top_dept["historical_breach_rate"]) if top_dept else 0.0,
        },
        "department_category_metrics": metrics_list[:15],
        "top_recurring_wards": top_wards,
    }


def acknowledge_escalation_alert(
    db: Session,
    alert: models.EscalationAlert,
    *,
    admin: models.User,
) -> models.EscalationAlert:
    """Acknowledge a pre-emptive escalation alert and write append-only audit records."""
    if not alert.acknowledged_at:
        now = datetime.utcnow()
        alert.acknowledged_at = now
        alert.acknowledged_by = admin.email
        alert.acknowledged_by_user_id = admin.id

        ticket_code = format_ticket_code(alert.grievance_id)
        db.add(
            models.GrievanceEvent(
                grievance_id=alert.grievance_id,
                root_incident_id=alert.root_incident_id,
                event_type="ESCALATION_ALERT_ACKNOWLEDGED",
                actor=admin.email,
                message=(
                    f"Supervisor {admin.email} acknowledged {alert.alert_type} alert "
                    f"({alert.severity}) for {ticket_code}."
                ),
                event_metadata={
                    "alert_id": alert.id,
                    "alert_type": alert.alert_type,
                    "severity": alert.severity,
                    "department": alert.department,
                },
            )
        )
        db.add(
            models.GrievanceAction(
                grievance_id=alert.grievance_id,
                actor=admin.email,
                actor_user_id=admin.id,
                action="ESCALATION_ALERT_ACKNOWLEDGED",
                details={
                    "alert_id": alert.id,
                    "alert_type": alert.alert_type,
                    "severity": alert.severity,
                    "department": alert.department,
                },
            )
        )
        db.commit()
        db.refresh(alert)
    return alert
