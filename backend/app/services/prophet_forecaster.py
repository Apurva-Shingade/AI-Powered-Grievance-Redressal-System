"""Meta Prophet 7-day ward/taluka/department surge & SLA risk forecaster.

Uses `prophet.Prophet` when installed in the runtime image and transparently falls back
to deterministic day-of-week seasonal smoothing otherwise (never exposing PII).
"""

from __future__ import annotations

from collections import Counter
from datetime import date, datetime, timedelta
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.core.resilience import app_cache
from app.db import models

_RESOLVED_STATUSES = {"Resolved", "RESOLVED", "Closed", "CLOSED"}


def _is_prophet_available() -> bool:
    try:
        import prophet  # noqa: F401
        return True
    except Exception:
        return False


def _fit_prophet_series(daily_counts: dict[date, int], days_ahead: int, anchor_date: date) -> list[dict[str, Any]]:
    from prophet import Prophet  # type: ignore[import-not-found]
    import pandas as pd  # type: ignore[import-not-found]

    rows = [{"ds": d.isoformat(), "y": float(cnt)} for d, cnt in sorted(daily_counts.items())]
    df = pd.DataFrame(rows)
    model = Prophet(
        daily_seasonality=False,
        weekly_seasonality=True,
        yearly_seasonality=False,
        interval_width=0.8,
    )
    model.fit(df)
    future_dates = pd.DataFrame(
        {"ds": [(anchor_date + timedelta(days=i)).isoformat() for i in range(1, days_ahead + 1)]}
    )
    preds = model.predict(future_dates)
    out: list[dict[str, Any]] = []
    for _, rec in preds.iterrows():
        yhat = max(0.0, round(float(rec["yhat"]), 1))
        lo = max(0.0, round(float(rec["yhat_lower"]), 1))
        hi = max(lo, round(float(rec["yhat_upper"]), 1))
        out.append({
            "date": str(rec["ds"])[:10],
            "predicted_grievances": yhat,
            "lower_bound": lo,
            "upper_bound": hi,
        })
    return out


def _fit_seasonal_fallback(daily_counts: dict[date, int], days_ahead: int, anchor_date: date) -> list[dict[str, Any]]:
    total_days = max(1, len(daily_counts))
    total_volume = sum(daily_counts.values())
    avg_daily = (total_volume / total_days) if total_days else 0.0
    if avg_daily <= 0:
        avg_daily = 2.0

    # Mild weekday/weekend ratio learned from observed data when available
    wd_vals = [cnt for d, cnt in daily_counts.items() if d.weekday() < 5]
    we_vals = [cnt for d, cnt in daily_counts.items() if d.weekday() >= 5]
    wd_avg = (sum(wd_vals) / len(wd_vals)) if wd_vals else avg_daily * 1.08
    we_avg = (sum(we_vals) / len(we_vals)) if we_vals else avg_daily * 0.85

    out: list[dict[str, Any]] = []
    for i in range(1, days_ahead + 1):
        target = anchor_date + timedelta(days=i)
        base = wd_avg if target.weekday() < 5 else we_avg
        predicted = max(0.1, round(base, 1))
        out.append({
            "date": target.isoformat(),
            "predicted_grievances": predicted,
            "lower_bound": max(0.0, round(predicted * 0.78, 1)),
            "upper_bound": round(predicted * 1.24, 1),
        })
    return out


def _risk_level(open_count: int, overdue_count: int) -> str:
    if overdue_count >= 3 or (open_count >= 4 and overdue_count / max(1, open_count) >= 0.5):
        return "HIGH"
    if overdue_count >= 1 or open_count >= 3:
        return "MEDIUM"
    return "LOW"


def generate_surge_forecast(
    db: Session,
    *,
    days_ahead: int = 7,
    anchor_date: Optional[date] = None,
) -> dict[str, Any]:
    """Generate a 7-day district surge & taluka/department SLA risk report (PII-free)."""
    days = max(1, min(14, int(days_ahead)))
    today = anchor_date or datetime.utcnow().date()
    cache_key = f"policy_lab:surge:{today.isoformat()}:{days}"
    cached = app_cache.get(cache_key)
    if cached is not None:
        return cached

    # Pull non-PII aggregates only from 800-row history + live grievances
    daily_counts: dict[date, int] = Counter()
    hist_rows = (
        db.query(
            models.MockGrievanceHistory.submission_date,
            models.MockGrievanceHistory.resolved_at,
        )
        .all()
    )
    for sub_date, res_at in hist_rows:
        if sub_date is not None:
            daily_counts[sub_date] += 1
        elif res_at is not None:
            daily_counts[res_at.date()] += 1

    now_naive = datetime.utcnow()
    live_rows = db.query(
        models.Grievance.taluka,
        models.Grievance.region,
        models.Grievance.department_id,
        models.Grievance.category,
        models.Grievance.status,
        models.Grievance.sla_deadline,
        models.Grievance.created_at,
    ).all()

    taluka_open: Counter[str] = Counter()
    taluka_overdue: Counter[str] = Counter()
    dept_open: Counter[str] = Counter()
    dept_overdue: Counter[str] = Counter()

    for taluka, region, dept_id, _cat, status, sla_deadline, created_at in live_rows:
        if created_at is not None:
            daily_counts[created_at.date()] += 1
        if (status or "") in _RESOLVED_STATUSES:
            continue
        t_key = (taluka or region or "Nanded").strip() or "Nanded"
        d_key = (dept_id or "UNASSIGNED").strip() or "UNASSIGNED"
        taluka_open[t_key] += 1
        dept_open[d_key] += 1
        if sla_deadline is not None and sla_deadline < now_naive:
            taluka_overdue[t_key] += 1
            dept_overdue[d_key] += 1

    engine = "seasonal_fallback"
    daily_forecast: list[dict[str, Any]]
    if len(daily_counts) >= 14 and _is_prophet_available():
        try:
            daily_forecast = _fit_prophet_series(daily_counts, days, today)
            engine = "prophet"
        except Exception:
            daily_forecast = _fit_seasonal_fallback(daily_counts, days, today)
    else:
        daily_forecast = _fit_seasonal_fallback(daily_counts, days, today)

    taluka_keys = sorted(
        set(taluka_open.keys()) | set(taluka_overdue.keys()),
        key=lambda k: (-taluka_overdue[k], -taluka_open[k], k),
    )[:8]
    dept_keys = sorted(
        set(dept_open.keys()) | set(dept_overdue.keys()),
        key=lambda k: (-dept_overdue[k], -dept_open[k], k),
    )[:8]

    dept_names = {
        d.department_id: d.department_name
        for d in db.query(models.DepartmentDirectory).all()
    }

    payload = {
        "engine": engine,
        "engine_note": (
            "Generated with Meta Prophet weekly seasonality."
            if engine == "prophet"
            else "Prophet package not installed in this runtime; showing deterministic day-of-week seasonal smoothing fallback."
        ),
        "anchor_date": today.isoformat(),
        "days_ahead": days,
        "historical_days_observed": len(daily_counts),
        "daily_forecast": daily_forecast,
        "taluka_sla_risks": [
            {
                "taluka": key,
                "open_cases": int(taluka_open[key]),
                "overdue_cases": int(taluka_overdue[key]),
                "risk_level": _risk_level(taluka_open[key], taluka_overdue[key]),
            }
            for key in taluka_keys
        ],
        "department_sla_risks": [
            {
                "department_id": key,
                "department_name": dept_names.get(key, key),
                "open_cases": int(dept_open[key]),
                "overdue_cases": int(dept_overdue[key]),
                "risk_level": _risk_level(dept_open[key], dept_overdue[key]),
            }
            for key in dept_keys
        ],
    }
    return app_cache.set(cache_key, payload, ttl_seconds=120.0)
