"""Extension 07: Reopening, Escalation Ladder & Simulated SLA Clock service."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import logging
import re
from typing import Any, Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload, selectinload

from app.db import models
from app.services.incident_service import format_incident_code, format_ticket_code
from app.services.observability_service import (
    normalize_policy_tier,
    observe_policy,
    record_ai_audit_log,
    record_tool_execution,
    redact_pii,
    stable_trace_id,
)


_logger = logging.getLogger("lokvani.escalation_engine")

LEVEL_TO_ROLE: dict[int, str] = {
    1: "DUTY_OFFICER",
    2: "SUPERVISOR",
    3: "SENIOR_OFFICER",
}
ROLE_LABELS: dict[str, str] = {
    "DUTY_OFFICER": "Duty Officer",
    "SUPERVISOR": "Supervisor",
    "SENIOR_OFFICER": "Senior Officer",
}
ROLE_DEADLINE_HOURS: dict[int, int] = {
    1: 24,
    2: 24,
    3: 12,
}
SEVERITY_LADDER: tuple[str, ...] = ("None", "Low", "Medium", "High", "Critical")
SEVERITY_RANK: dict[str, int] = {name: idx for idx, name in enumerate(SEVERITY_LADDER)}


def next_severity_level(current: Optional[str]) -> tuple[str, str, bool]:
    """Advance complaint severity/priority strictly by one level (`None -> Low -> Medium -> High -> Critical`)."""
    cleaned = (current or "Medium").strip().title()
    if cleaned not in SEVERITY_RANK:
        cleaned = "Medium"
    idx = SEVERITY_RANK[cleaned]
    if idx >= len(SEVERITY_LADDER) - 1:
        return cleaned, cleaned, False
    return cleaned, SEVERITY_LADDER[idx + 1], True


def escalate_severity_for_similar_report(
    db: Session,
    *,
    root_incident: models.RootIncident,
    new_grievance: models.Grievance,
    actor: str = "AI_SYSTEM",
) -> dict[str, Any]:
    """Escalate cluster severity by one level when another distinct citizen files a similar complaint."""
    members = (
        db.query(models.IncidentMembership)
        .options(
            joinedload(models.IncidentMembership.grievance).joinedload(models.Grievance.triage)
        )
        .filter(models.IncidentMembership.root_incident_id == root_incident.id)
        .order_by(models.IncidentMembership.created_at.asc(), models.IncidentMembership.id.asc())
        .all()
    )
    linked_grievances = [m.grievance for m in members if m.grievance is not None]
    prior_grievances = [g for g in linked_grievances if g.id != new_grievance.id]
    if not prior_grievances and root_incident.root_grievance and root_incident.root_grievance.id != new_grievance.id:
        prior_grievances = [root_incident.root_grievance]
        linked_grievances.insert(0, root_incident.root_grievance)

    prior_user_ids = {g.user_id for g in prior_grievances if g.user_id is not None}
    distinct_user_ids = set(prior_user_ids)
    if new_grievance.user_id is not None:
        distinct_user_ids.add(new_grievance.user_id)

    # Only escalate when a DIFFERENT user submits a similar complaint (same-user retries do not inflate severity).
    if new_grievance.user_id is None or new_grievance.user_id in prior_user_ids:
        return {
            "escalated": False,
            "skipped_reason": "same_user",
            "previous_priority": new_grievance.priority or "Medium",
            "new_priority": new_grievance.priority or "Medium",
            "distinct_reporters_count": len(distinct_user_ids),
            "trigger_key": None,
        }

    root_grievance = root_incident.root_grievance or (prior_grievances[0] if prior_grievances else new_grievance)
    root_ticket_code = format_ticket_code(root_grievance.id)
    new_ticket_code = format_ticket_code(new_grievance.id)
    incident_code = root_incident.incident_code or format_incident_code(root_incident.id)
    trigger_key = f"{root_ticket_code}:SIMILAR_REPORT:{new_ticket_code}"[:120]

    existing = (
        db.query(models.EscalationHistory)
        .filter(models.EscalationHistory.trigger_key == trigger_key)
        .first()
    )
    if existing is not None:
        return {
            "escalated": False,
            "skipped_reason": "already_processed",
            "previous_priority": new_grievance.priority or "Medium",
            "new_priority": root_grievance.priority or new_grievance.priority or "Medium",
            "distinct_reporters_count": len(distinct_user_ids),
            "trigger_key": trigger_key,
        }

    # Base the bump on the highest severity currently in the cluster.
    highest_current = "Medium"
    highest_rank = -1
    for g in prior_grievances or [new_grievance]:
        candidate = (g.priority or "Medium").strip().title()
        cand_rank = SEVERITY_RANK.get(candidate, SEVERITY_RANK["Medium"])
        if cand_rank > highest_rank:
            highest_rank = cand_rank
            highest_current = candidate if candidate in SEVERITY_RANK else "Medium"

    prev_priority, new_priority, changed = next_severity_level(highest_current)
    now = datetime.utcnow()

    affected = list({g.id: g for g in [*prior_grievances, new_grievance]}.values())
    for item in affected:
        item.priority = new_priority

    reason = (
        f"Another citizen submitted a similar complaint ({new_ticket_code}) in incident {incident_code} "
        f"({len(distinct_user_ids)} distinct reporters). Severity escalated by one level: "
        f"{prev_priority} → {new_priority}."
        if changed
        else (
            f"Another citizen submitted a similar complaint ({new_ticket_code}) in incident {incident_code} "
            f"({len(distinct_user_ids)} distinct reporters). Severity already at maximum ({new_priority})."
        )
    )

    from_level = SEVERITY_RANK.get(prev_priority, 2)
    to_level = SEVERITY_RANK.get(new_priority, from_level)
    deadline_ref = root_grievance.current_sla_deadline or (
        root_grievance.triage.sla_due_at if root_grievance.triage else None
    )

    history_row = models.EscalationHistory(
        grievance_id=root_grievance.id,
        trigger_key=trigger_key,
        trigger_type="SIMILAR_REPORT_SEVERITY",
        from_level=int(from_level),
        to_level=int(to_level),
        from_owner=f"Severity: {prev_priority}",
        to_owner=f"Severity: {new_priority}",
        previous_deadline=deadline_ref,
        new_deadline=deadline_ref,
        reason=reason,
        notification_status="SENT_LOGGED",
        notification_logged=True,
        triggered_at=now,
    )
    db.add(history_row)

    # Notify the assigned officer (without exposing the second citizen's personal identity).
    officer_email = (
        root_grievance.current_owner_email
        or (
            root_grievance.triage.authority.contact_email
            if root_grievance.triage and root_grievance.triage.authority
            else None
        )
        or "duty.officer@nanded.gov.in"
    )
    _log_owner_notification(
        db,
        grievance_id=root_grievance.id,
        recipient_email=officer_email,
        recipient_role=root_grievance.owner_role or "DUTY_OFFICER",
        subject=(
            f"[{root_ticket_code}] Severity Escalated ({prev_priority} → {new_priority}) — Corroborated Report"
            if changed
            else f"[{root_ticket_code}] Additional Citizen Report Linked (Severity: {new_priority})"
        ),
        preview=reason,
        timestamp=now,
    )

    db.add(
        models.GrievanceAction(
            grievance_id=root_grievance.id,
            actor=actor,
            action="SEVERITY_ESCALATED_BY_DUPLICATE",
            details={
                "trigger_key": trigger_key,
                "incident_code": incident_code,
                "linked_ticket_id": new_ticket_code,
                "previous_priority": prev_priority,
                "new_priority": new_priority,
                "severity_changed": changed,
                "distinct_reporters_count": len(distinct_user_ids),
            },
            created_at=now,
        )
    )

    trace_url = _record_escalation_telemetry(
        db,
        grievance=root_grievance,
        trigger_key=trigger_key,
        trigger_type="SIMILAR_REPORT_SEVERITY",
        from_level=int(from_level),
        to_level=int(to_level),
        previous_status=root_grievance.status,
        new_status=root_grievance.status,
        authority_id=(root_grievance.triage.assigned_authority_id if root_grievance.triage else None),
        reason=reason,
        simulated_clock_used=False,
        actor="AI_SYSTEM",
    )
    db.flush()

    return {
        "escalated": changed,
        "previous_priority": prev_priority,
        "new_priority": new_priority,
        "distinct_reporters_count": len(distinct_user_ids),
        "trigger_key": trigger_key,
        "reason": reason,
        "langfuse_trace_url": trace_url,
    }
SENIOR_INTERVENTION_STATUS = "NEEDS_SENIOR_INTERVENTION"
RESOLVED_STATUSES = {"Resolved", "RESOLVED", "Closed", "CLOSED"}
_CLIENT_TRIGGER_CLEAN_RE = re.compile(r"[^A-Za-z0-9._:-]+")


def _get_policy_escalation_windows(db: Session, grievance: models.Grievance) -> tuple[int, int]:
    """Return `(supervisor_hours, senior_hours)` from active policy rule or grievance default `24|12`."""
    if grievance.category_id:
        rule = (
            db.query(models.CategoryPolicyRule)
            .filter(models.CategoryPolicyRule.category_id == grievance.category_id)
            .first()
        )
        if rule is not None:
            sup = int(rule.supervisor_escalation_hours or 24)
            sen = int(rule.senior_escalation_hours or 12)
            if sup > 0 and sen > 0:
                return sup, sen

    raw = (grievance.escalation_hours or "24|12").strip()
    parts = [p.strip() for p in raw.split("|")]
    if len(parts) == 2 and all(p.isdigit() and int(p) > 0 for p in parts):
        return int(parts[0]), int(parts[1])
    return 24, 12


class EscalationNotFoundError(ValueError):
    """Raised when a target grievance cannot be located."""


class EscalationValidationError(ValueError):
    """Raised when dispute or SLA evaluation inputs are invalid."""


class EscalationConflictError(ValueError):
    """Raised when grievance state prevents reopening or escalation."""


def _naive_utc(dt: datetime | None) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is not None:
        return dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


def _clean_reason(raw: Optional[str], fallback: str) -> str:
    cleaned = " ".join((raw or "").split())
    return cleaned[:1500] if cleaned else fallback


def _clean_client_trigger_id(raw: Optional[str]) -> Optional[str]:
    cleaned = _CLIENT_TRIGGER_CLEAN_RE.sub("-", (raw or "").strip()).strip("-")
    return cleaned[:64] or None


def _known_pii_names(db: Session, grievance: models.Grievance) -> list[str]:
    names: list[str] = []
    if grievance.user and grievance.user.name:
        names.append(grievance.user.name)
    if grievance.current_owner_name:
        names.append(grievance.current_owner_name)
    for (name,) in db.query(models.User.name).all():
        if name:
            names.append(name)
    for (officer_name,) in db.query(models.DepartmentAssignee.officer_name).all():
        if officer_name:
            names.append(officer_name)
    return names


def _resolve_owner_for_level(
    db: Session,
    grievance: models.Grievance,
    level: int,
) -> tuple[str, str, str, Optional[str]]:
    """Return `(owner_role, owner_name, owner_email, target_authority_id)` for ladder level `1..3`."""
    bounded_level = max(1, min(3, int(level or 1)))
    triage = grievance.triage
    current_auth = None
    if triage and triage.assigned_authority_id:
        current_auth = (
            triage.authority
            if triage.authority and triage.authority.id == triage.assigned_authority_id
            else db.query(models.Authority)
            .filter(models.Authority.id == triage.assigned_authority_id)
            .first()
        )
    elif triage and triage.authority:
        current_auth = triage.authority

    if bounded_level == 1:
        dept_label = (current_auth.name if current_auth else None) or grievance.category or "Municipal Desk"
        owner_name = (
            (triage.assigned_officer_name if triage and triage.assigned_officer_name else None)
            or (f"{current_auth.head_title} ({dept_label})" if current_auth else f"Duty Officer · {dept_label}")
        )[:160]
        owner_email = (
            (current_auth.contact_email if current_auth and current_auth.contact_email else None)
            or "duty.officer@nanded.gov.in"
        )[:180]
        return "DUTY_OFFICER", owner_name, owner_email, (current_auth.id if current_auth else None)

    if bounded_level == 2:
        supervisor_auth = (
            db.query(models.Authority)
            .filter(models.Authority.id == current_auth.parent_authority_id)
            .first()
            if current_auth and current_auth.parent_authority_id and current_auth.tier_level == "LOCAL_BODY"
            else None
        )
        if supervisor_auth is None or supervisor_auth.tier_level != "TAHSIL":
            supervisor_auth = (
                db.query(models.Authority)
                .filter(models.Authority.id == "auth-tahsil-nanded", models.Authority.active.is_(True))
                .first()
                or db.query(models.Authority)
                .filter(models.Authority.tier_level == "TAHSIL", models.Authority.active.is_(True))
                .first()
            )
        dept_context = (current_auth.department if current_auth else None) or grievance.category or "Town Operations"
        if supervisor_auth is not None:
            owner_name = f"{supervisor_auth.head_title} · {supervisor_auth.name}"[:160]
            owner_email = (supervisor_auth.contact_email or "supervisor.nanded@nanded.gov.in")[:180]
            target_auth_id = (
                current_auth.id
                if current_auth and current_auth.tier_level == "DISTRICT"
                else supervisor_auth.id
            )
        else:
            owner_name = f"Sub-Divisional Supervisor · {dept_context}"[:160]
            owner_email = "supervisor.nanded@nanded.gov.in"
            target_auth_id = current_auth.id if current_auth else None
        return "SUPERVISOR", owner_name, owner_email, target_auth_id

    senior_auth = (
        db.query(models.Authority)
        .filter(models.Authority.id == "auth-district-collector", models.Authority.active.is_(True))
        .first()
        or db.query(models.Authority)
        .filter(models.Authority.is_apex.is_(True), models.Authority.active.is_(True))
        .first()
    )
    if senior_auth is not None:
        return (
            "SENIOR_OFFICER",
            f"Senior Officer · {senior_auth.head_title}"[:160],
            (senior_auth.contact_email or "district.collector@nanded.gov.in")[:180],
            senior_auth.id,
        )
    return (
        "SENIOR_OFFICER",
        "Senior Officer · District Collector & Nodal Authority",
        "district.collector@nanded.gov.in",
        current_auth.id if current_auth else None,
    )


def ensure_grievance_escalation_defaults(db: Session, grievance: models.Grievance) -> None:
    """Safely initialize Extension 07 columns for new or legacy grievances."""
    if grievance.original_created_at is None:
        grievance.original_created_at = grievance.created_at or datetime.utcnow()
    if grievance.escalation_level is None or int(grievance.escalation_level) < 1:
        grievance.escalation_level = 1
    level = int(grievance.escalation_level)
    if not grievance.owner_role or grievance.owner_role not in set(LEVEL_TO_ROLE.values()):
        grievance.owner_role = LEVEL_TO_ROLE.get(min(3, level), "DUTY_OFFICER")
    triage = grievance.triage
    if grievance.current_sla_deadline is None:
        if triage and triage.sla_due_at is not None:
            grievance.current_sla_deadline = triage.sla_due_at
        else:
            auth_hours = (
                int(triage.authority.sla_hours)
                if triage and triage.authority and triage.authority.sla_hours
                else ROLE_DEADLINE_HOURS.get(min(3, level), 24)
            )
            base_ts = _naive_utc(grievance.original_created_at or grievance.created_at) or datetime.utcnow()
            grievance.current_sla_deadline = base_ts + timedelta(hours=auth_hours)
    if not grievance.current_owner_name or not grievance.current_owner_email:
        _, resolved_name, resolved_email, _ = _resolve_owner_for_level(db, grievance, level)
        grievance.current_owner_name = grievance.current_owner_name or resolved_name
        grievance.current_owner_email = grievance.current_owner_email or resolved_email
    if grievance.human_intervention_required is None:
        grievance.human_intervention_required = False
    if grievance.reopen_count is None:
        grievance.reopen_count = 0


def _format_owner_label(role: str, name: Optional[str]) -> str:
    prefix = ROLE_LABELS.get(role, role)
    cleaned_name = (name or "").strip()
    if cleaned_name and prefix not in cleaned_name:
        return f"{prefix} ({cleaned_name})"[:220]
    return (cleaned_name or prefix)[:220]


def _load_grievance_with_context(db: Session, grievance_id: int) -> models.Grievance:
    grievance = (
        db.query(models.Grievance)
        .options(
            joinedload(models.Grievance.user),
            joinedload(models.Grievance.triage).joinedload(models.GrievanceTriage.authority),
            selectinload(models.Grievance.actions),
            selectinload(models.Grievance.events),
            selectinload(models.Grievance.checklist_items),
            selectinload(models.Grievance.tasks),
            selectinload(models.Grievance.escalation_history),
            selectinload(models.Grievance.incident_membership).joinedload(
                models.IncidentMembership.root_incident
            ),
        )
        .filter(models.Grievance.id == grievance_id)
        .first()
    )
    if not grievance:
        raise EscalationNotFoundError(f"Grievance {grievance_id} not found")
    return grievance


def _history_item_payload(item: models.EscalationHistory) -> dict[str, Any]:
    return {
        "id": item.id,
        "grievance_db_id": item.grievance_id,
        "grievance_id": format_ticket_code(item.grievance_id),
        "trigger_key": item.trigger_key,
        "trigger_type": item.trigger_type,
        "from_level": int(item.from_level),
        "to_level": int(item.to_level),
        "from_owner": item.from_owner,
        "to_owner": item.to_owner,
        "previous_deadline": item.previous_deadline,
        "new_deadline": item.new_deadline,
        "reason": item.reason,
        "notification_status": item.notification_status,
        "notification_logged": bool(getattr(item, "notification_logged", True)),
        "triggered_at": item.triggered_at,
    }


def _log_owner_notification(
    db: Session,
    *,
    grievance_id: int,
    recipient_email: str,
    recipient_role: str,
    subject: str,
    preview: str,
    timestamp: datetime,
) -> models.NotificationLog:
    row = models.NotificationLog(
        grievance_id=grievance_id,
        recipient=recipient_email[:180],
        recipient_role=recipient_role[:60],
        channel="EMAIL",
        delivery_status="SIMULATED_SENT",
        subject=subject[:240],
        message_preview=preview[:1000],
        execution_ms=3.2,
        created_at=timestamp,
    )
    db.add(row)
    return row


def _record_escalation_telemetry(
    db: Session,
    *,
    grievance: models.Grievance,
    trigger_key: str,
    trigger_type: str,
    from_level: int,
    to_level: int,
    previous_status: str,
    new_status: str,
    authority_id: Optional[str],
    reason: str,
    simulated_clock_used: bool,
    actor: str,
) -> Optional[str]:
    """Emit PII-redacted telemetry to Langfuse and persist an audit row in `ai_audit_logs`."""
    known_names = _known_pii_names(db, grievance)
    redacted_reason = redact_pii(reason, known_names=known_names)
    triage = grievance.triage
    raw_tier = triage.tier if triage else "TYPE_2_AUTOMATED"
    policy_tier = normalize_policy_tier(raw_tier)
    ticket_code = format_ticket_code(grievance.id)
    ward_label = redact_pii(
        (triage.ward if triage else None) or grievance.region or "Nanded",
        known_names=known_names,
    )
    seed = f"lokvani-escalation-{trigger_key}"
    trace_url: Optional[str] = None
    trace_id = stable_trace_id(seed)
    is_public = False

    with observe_policy(
        operation=f"escalation.{trigger_type.lower()}",
        seed=seed,
        category=grievance.category or "General Civic",
        tier=raw_tier,
    ) as telemetry:
        effective_trace_id = telemetry.get("trace_id") or trace_id
        trace_url = telemetry.get("trace_url")
        is_public = bool(telemetry.get("is_public"))
        record_tool_execution(
            trace_id=telemetry.get("trace_id"),
            tool_name="escalate_grievance_ladder",
            result_status="SUCCESS",
            execution_ms=6.5,
            grievance_id=grievance.id,
            metadata={
                "event_type": trigger_type,
                "previous_status": previous_status,
                "new_status": new_status,
                "status": f"L{from_level}->L{to_level}",
                "authority_id": authority_id,
                "tier": policy_tier,
                "simulated": simulated_clock_used,
            },
        )
        record_tool_execution(
            trace_id=telemetry.get("trace_id"),
            tool_name="send_escalation_notification",
            result_status="SIMULATED",
            execution_ms=3.2,
            grievance_id=grievance.id,
            metadata={
                "event_type": f"{trigger_type}_NOTIFY",
                "channel": "EMAIL",
                "status": "SENT_LOGGED",
                "simulated": simulated_clock_used,
            },
        )
        trace_id = effective_trace_id

    node_spans = [
        {
            "node": "escalation_trigger_check",
            "duration_ms": 2.4,
            "status": "SUCCESS",
            "summary": f"Processed unique idempotency key {trigger_key} (L{from_level} -> L{to_level}).",
        },
        {
            "node": "escalation_ladder_transition",
            "duration_ms": 4.1,
            "status": "HUMAN_REVIEW" if new_status in {SENIOR_INTERVENTION_STATUS, "HUMAN_INTERVENTION_REQUIRED"} else "SUCCESS",
            "summary": f"{ticket_code} status {previous_status} -> {new_status} in {ward_label}. Reason: {redacted_reason[:140]}",
        },
        {
            "node": "owner_notification_dispatch",
            "duration_ms": 3.2,
            "status": "SUCCESS",
            "summary": "Logged owner notification (details protected).",
        },
    ]
    record_ai_audit_log(
        db,
        trace_id=trace_id,
        grievance_id=grievance.id,
        policy_tier=policy_tier,
        decision="HUMAN_REVIEW" if new_status in {SENIOR_INTERVENTION_STATUS, "HUMAN_INTERVENTION_REQUIRED"} else trigger_type,
        actor=actor,
        node_spans=node_spans,
        total_latency_ms=9.7,
        langfuse_url=trace_url,
        is_public_trace=is_public,
        redacted_summary=(
            f"{trigger_type} on {ticket_code} ({grievance.category or 'Civic'}) L{from_level}->L{to_level} -> "
            f"{new_status}. {redacted_reason[:180]}"
        ),
        known_names=known_names,
    )
    return trace_url


def _ensure_human_intervention_alert(
    db: Session,
    *,
    grievance: models.Grievance,
    trigger_key: str,
    reason: str,
    triggered_at: datetime,
) -> None:
    district_auth = (
        db.query(models.Authority)
        .filter(models.Authority.id == "auth-district-collector")
        .first()
        or db.query(models.Authority)
        .filter(models.Authority.is_apex.is_(True))
        .first()
    )
    ticket_code = format_ticket_code(grievance.id)
    department_name = district_auth.department if district_auth else "District Collectorate Apex"
    db.add(
        models.EscalationAlert(
            grievance_id=grievance.id,
            root_incident_id=grievance.root_incident_id,
            authority_id=district_auth.id if district_auth else None,
            department=department_name[:220],
            alert_type="SENIOR_DEADLINE_MISSED",
            severity="CRITICAL",
            message=(
                f"Needs District Collector intervention for {ticket_code}: Senior Officer deadline expired. "
                f"{reason}"
            ),
            alert_metadata={
                "trigger_key": trigger_key,
                "escalation_level": 3,
                "triggered_at": triggered_at.isoformat(),
            },
            created_at=triggered_at,
        )
    )
    sup_key = f"human-intervention-{trigger_key}"[:180]
    if not db.query(models.SupervisorAlert.id).filter_by(event_key=sup_key).first():
        db.add(
            models.SupervisorAlert(
                event_key=sup_key,
                grievance_id=grievance.id,
                authority_id=district_auth.id if district_auth else None,
                alert_type="HUMAN_INTERVENTION",
                threshold_percent=100.0,
                created_at=triggered_at,
            )
        )


def dispute_resolution(
    db: Session,
    grievance_id: int,
    *,
    reason: str,
    actor_user: Optional[models.User] = None,
    actor_label: Optional[str] = None,
    simulated_now: Optional[datetime] = None,
    client_trigger_id: Optional[str] = None,
) -> dict[str, Any]:
    """Reopen a resolved/closed grievance under the exact same ID and escalate one ladder level."""
    grievance = _load_grievance_with_context(db, grievance_id)
    ensure_grievance_escalation_defaults(db, grievance)
    ticket_code = format_ticket_code(grievance.id)
    cleaned_reason = _clean_reason(reason, "Citizen disputed resolution as incomplete or unsatisfactory.")
    now = _naive_utc(simulated_now) or datetime.utcnow()
    simulated_clock_used = simulated_now is not None

    cleaned_client_id = _clean_client_trigger_id(client_trigger_id)
    if cleaned_client_id:
        candidate_key = f"{ticket_code}:DISPUTE:{cleaned_client_id}"[:120]
        existing = (
            db.query(models.EscalationHistory)
            .filter(models.EscalationHistory.trigger_key == candidate_key)
            .first()
        )
        if existing is not None:
            return {
                "already_processed": True,
                "trigger_key": existing.trigger_key,
                "message": f"Dispute trigger {existing.trigger_key} was already processed.",
                "grievance_db_id": grievance.id,
                "grievance_id": ticket_code,
                "status": grievance.status,
                "escalation_level": int(grievance.escalation_level or 1),
                "owner_role": grievance.owner_role or "DUTY_OFFICER",
                "current_owner_name": grievance.current_owner_name,
                "current_owner_email": grievance.current_owner_email,
                "original_created_at": grievance.original_created_at or grievance.created_at,
                "current_sla_deadline": grievance.current_sla_deadline,
                "human_intervention_required": bool(grievance.human_intervention_required),
                "reopen_count": int(grievance.reopen_count or 0),
                "escalation_event": _history_item_payload(existing),
                "langfuse_trace_url": None,
            }

    if grievance.status not in RESOLVED_STATUSES:
        raise EscalationConflictError(
            f"Only RESOLVED or CLOSED grievances can be disputed (current status: {grievance.status})."
        )

    next_reopen_count = int(grievance.reopen_count or 0) + 1
    trigger_key = (
        f"{ticket_code}:DISPUTE:{cleaned_client_id}"[:120]
        if cleaned_client_id
        else f"{ticket_code}:DISPUTE:{next_reopen_count}"[:120]
    )
    existing = (
        db.query(models.EscalationHistory)
        .filter(models.EscalationHistory.trigger_key == trigger_key)
        .first()
    )
    if existing is not None:
        return {
            "already_processed": True,
            "trigger_key": existing.trigger_key,
            "message": f"Dispute trigger {existing.trigger_key} was already processed.",
            "grievance_db_id": grievance.id,
            "grievance_id": ticket_code,
            "status": grievance.status,
            "escalation_level": int(grievance.escalation_level or 1),
            "owner_role": grievance.owner_role or "DUTY_OFFICER",
            "current_owner_name": grievance.current_owner_name,
            "current_owner_email": grievance.current_owner_email,
            "original_created_at": grievance.original_created_at or grievance.created_at,
            "current_sla_deadline": grievance.current_sla_deadline,
            "human_intervention_required": bool(grievance.human_intervention_required),
            "reopen_count": int(grievance.reopen_count or 0),
            "escalation_event": _history_item_payload(existing),
            "langfuse_trace_url": None,
        }

    previous_status = grievance.status
    from_level = int(grievance.escalation_level or 1)
    from_role = grievance.owner_role or LEVEL_TO_ROLE.get(min(3, from_level), "DUTY_OFFICER")
    from_owner = _format_owner_label(from_role, grievance.current_owner_name)
    previous_deadline = grievance.current_sla_deadline or (
        grievance.triage.sla_due_at if grievance.triage else None
    )

    supervisor_hours, senior_hours = _get_policy_escalation_windows(db, grievance)
    if from_level == 1:
        to_level = 2
        next_status = "REOPENED_ESCALATED"
        human_req = bool(grievance.human_intervention_required)
        deadline_hours = supervisor_hours
    elif from_level == 2:
        to_level = 3
        next_status = "REOPENED_ESCALATED"
        human_req = bool(grievance.human_intervention_required)
        deadline_hours = senior_hours
    else:
        to_level = 3
        next_status = SENIOR_INTERVENTION_STATUS
        human_req = True
        deadline_hours = senior_hours

    new_deadline = now + timedelta(hours=deadline_hours)
    to_role, to_name, to_email, target_auth_id = _resolve_owner_for_level(db, grievance, to_level)
    to_owner_label = _format_owner_label(to_role, to_name)

    # Rule: Whenever a complaint held by PWD or any lower department is reopened,
    # grant direct access immediately to the District Authority while preserving
    # the L1 -> L2 (Supervisor) -> L3 (Senior Officer) escalation ladder.
    triage = grievance.triage
    previous_authority_id = triage.assigned_authority_id if triage else None
    district_auth = (
        db.query(models.Authority)
        .filter(models.Authority.id == "auth-district-collector", models.Authority.active.is_(True))
        .first()
        or db.query(models.Authority)
        .filter(models.Authority.is_apex.is_(True), models.Authority.active.is_(True))
        .first()
    )
    direct_district_access = False
    if district_auth is not None and previous_authority_id != district_auth.id:
        target_auth_id = district_auth.id
        direct_district_access = True

    grievance.status = next_status
    grievance.reopen_count = next_reopen_count
    grievance.escalation_level = to_level
    grievance.owner_role = to_role
    grievance.current_owner_name = to_name
    grievance.current_owner_email = to_email
    grievance.current_sla_deadline = new_deadline
    grievance.human_intervention_required = human_req
    if grievance.citizen_reply_status in {"AWAITING_REPLY", "REMINDER_SENT", "NEEDS_HUMAN_ATTENTION"}:
        grievance.citizen_reply_status = "REPLIED"
        grievance.awaiting_reply_since = None

    if triage:
        triage.resolved_at = None
        triage.solved_by_local_body = False
        triage.transferred_at = now
        triage.sla_due_at = new_deadline
        triage.sla_eta = f"{deadline_hours}h {ROLE_LABELS.get(to_role, to_role)} window"
        triage.assigned_officer_name = to_name
        triage.assigned_officer_role = ROLE_LABELS.get(to_role, to_role)
        if target_auth_id:
            triage.assigned_authority_id = target_auth_id

    if grievance.incident_membership and grievance.incident_membership.root_incident:
        root_inc = grievance.incident_membership.root_incident
        root_inc.status = "ESCALATED"
        root_inc.updated_at = now

    history_row = models.EscalationHistory(
        grievance_id=grievance.id,
        trigger_key=trigger_key,
        trigger_type="CITIZEN_DISPUTE",
        from_level=from_level,
        to_level=to_level,
        from_owner=from_owner,
        to_owner=to_owner_label,
        previous_deadline=previous_deadline,
        new_deadline=new_deadline,
        reason=cleaned_reason,
        notification_status="SENT_LOGGED",
        notification_logged=True,
        triggered_at=now,
    )
    db.add(history_row)

    role_plain = ROLE_LABELS.get(to_role, to_role)
    _log_owner_notification(
        db,
        grievance_id=grievance.id,
        recipient_email=to_email,
        recipient_role=to_role,
        subject=f"[{ticket_code}] Reopened by Citizen — Assigned to {role_plain}",
        preview=(
            f"{ticket_code} was reopened after citizen feedback (#{next_reopen_count}). "
            f"Assigned to {role_plain} ({to_name}) with a {deadline_hours}-hour deadline "
            f"({new_deadline.strftime('%d %b %Y, %H:%M')}). Reason: {cleaned_reason}"
        ),
        timestamp=now,
    )

    actor_str = actor_label or (actor_user.email if actor_user else "CITIZEN")
    db.add(
        models.GrievanceEvent(
            grievance_id=grievance.id,
            root_incident_id=grievance.incident_membership.root_incident_id if grievance.incident_membership else None,
            event_type="CITIZEN_DISPUTE_REOPENED",
            actor=actor_str,
            previous_status=previous_status,
            new_status=next_status,
            message=(
                f"Citizen reported issue not fixed on {ticket_code} (reopened #{next_reopen_count}). "
                f"Moved to {role_plain} with a {deadline_hours}-hour deadline "
                f"({new_deadline.strftime('%d %b %Y, %H:%M')}). "
                + (
                    "Direct case access transferred immediately to District Authority. "
                    if direct_district_access
                    else ""
                )
                + f"Reason: {cleaned_reason}"
            ),
            event_metadata={
                "trigger_key": trigger_key,
                "trigger_type": "CITIZEN_DISPUTE",
                "from_level": from_level,
                "to_level": to_level,
                "from_owner": from_owner,
                "to_owner": to_owner_label,
                "previous_authority_id": previous_authority_id,
                "new_authority_id": target_auth_id,
                "direct_district_access_granted": direct_district_access,
                "previous_deadline": previous_deadline.isoformat() if previous_deadline else None,
                "new_deadline": new_deadline.isoformat(),
                "notification_status": "SENT_LOGGED",
                "reopen_count": next_reopen_count,
                "simulated_clock": simulated_clock_used,
            },
            created_at=now,
        )
    )
    db.add(
        models.GrievanceAction(
            grievance_id=grievance.id,
            actor=actor_str,
            actor_user_id=actor_user.id if actor_user else None,
            action="CITIZEN_DISPUTE_REOPENED",
            details={
                "trigger_key": trigger_key,
                "from_status": previous_status,
                "to_status": next_status,
                "from_level": from_level,
                "to_level": to_level,
                "reason": cleaned_reason,
                "reopen_count": next_reopen_count,
            },
            created_at=now,
        )
    )
    if human_req:
        _ensure_human_intervention_alert(
            db,
            grievance=grievance,
            trigger_key=trigger_key,
            reason=cleaned_reason,
            triggered_at=now,
        )

    trace_url = _record_escalation_telemetry(
        db,
        grievance=grievance,
        trigger_key=trigger_key,
        trigger_type="CITIZEN_DISPUTE",
        from_level=from_level,
        to_level=to_level,
        previous_status=previous_status,
        new_status=next_status,
        authority_id=target_auth_id,
        reason=cleaned_reason,
        simulated_clock_used=simulated_clock_used,
        actor="AI_SYSTEM" if actor_user and actor_user.role == models.UserRole.user else "HUMAN_OFFICER",
    )

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = (
            db.query(models.EscalationHistory)
            .filter(models.EscalationHistory.trigger_key == trigger_key)
            .first()
        )
        grievance = _load_grievance_with_context(db, grievance_id)
        if existing is not None:
            return {
                "already_processed": True,
                "trigger_key": existing.trigger_key,
                "message": f"Dispute trigger {existing.trigger_key} was already processed.",
                "grievance_db_id": grievance.id,
                "grievance_id": ticket_code,
                "status": grievance.status,
                "escalation_level": int(grievance.escalation_level or 1),
                "owner_role": grievance.owner_role or "DUTY_OFFICER",
                "current_owner_name": grievance.current_owner_name,
                "current_owner_email": grievance.current_owner_email,
                "original_created_at": grievance.original_created_at or grievance.created_at,
                "current_sla_deadline": grievance.current_sla_deadline,
                "human_intervention_required": bool(grievance.human_intervention_required),
                "reopen_count": int(grievance.reopen_count or 0),
                "escalation_event": _history_item_payload(existing),
                "langfuse_trace_url": trace_url,
            }
        raise

    db.refresh(history_row)
    return {
        "already_processed": False,
        "trigger_key": trigger_key,
        "message": (
            f"Reopened under the same reference number {ticket_code} and assigned to {role_plain} — earlier evidence and history are preserved."
            if from_level < 3
            else f"{ticket_code} has been flagged for District Collector intervention."
        ),
        "grievance_db_id": grievance.id,
        "grievance_id": ticket_code,
        "status": grievance.status,
        "escalation_level": int(grievance.escalation_level),
        "owner_role": grievance.owner_role,
        "current_owner_name": grievance.current_owner_name,
        "current_owner_email": grievance.current_owner_email,
        "original_created_at": grievance.original_created_at or grievance.created_at,
        "current_sla_deadline": grievance.current_sla_deadline,
        "human_intervention_required": bool(grievance.human_intervention_required),
        "reopen_count": int(grievance.reopen_count or 0),
        "escalation_event": _history_item_payload(history_row),
        "langfuse_trace_url": trace_url,
    }


def evaluate_sla_escalations(
    db: Session,
    *,
    simulated_now: Optional[datetime] = None,
    grievance_ids: Optional[list[int]] = None,
    authority_ids: Optional[set[str]] = None,
    actor: str = "SLA_ESCALATION_ENGINE",
) -> dict[str, Any]:
    """Scan open/reopened grievances against real or simulated clock and escalate strictly once per trigger."""
    now = _naive_utc(simulated_now) or datetime.utcnow()
    simulated_clock_used = simulated_now is not None

    query = (
        db.query(models.Grievance)
        .options(
            joinedload(models.Grievance.user),
            joinedload(models.Grievance.triage).joinedload(models.GrievanceTriage.authority),
            selectinload(models.Grievance.escalation_history),
            selectinload(models.Grievance.incident_membership).joinedload(
                models.IncidentMembership.root_incident
            ),
        )
        .filter(models.Grievance.status.notin_(list(RESOLVED_STATUSES)))
        .order_by(models.Grievance.id.asc())
    )
    if grievance_ids:
        query = query.filter(models.Grievance.id.in_(grievance_ids))
    candidates = query.all()

    escalations: list[dict[str, Any]] = []
    scanned_count = 0
    skipped_duplicate_count = 0
    human_intervention_count = 0
    last_trace_url: Optional[str] = None

    for grievance in candidates:
        triage = grievance.triage
        if authority_ids is not None:
            assigned_auth = triage.assigned_authority_id if triage else None
            if assigned_auth not in authority_ids:
                continue

        scanned_count += 1
        ensure_grievance_escalation_defaults(db, grievance)
        deadline = _naive_utc(grievance.current_sla_deadline or (triage.sla_due_at if triage else None))
        if deadline is None or now <= deadline:
            continue

        from_level = int(grievance.escalation_level or 1)
        ticket_code = format_ticket_code(grievance.id)
        trigger_key = f"{ticket_code}:MISSED_DEADLINE:LEVEL_{from_level}"[:120]
        legacy_trigger_key = f"{ticket_code}:SLA_MISS:L{from_level}"[:120]

        existing_keys = {item.trigger_key for item in (grievance.escalation_history or [])}
        if (
            trigger_key in existing_keys
            or legacy_trigger_key in existing_keys
            or db.query(models.EscalationHistory.id)
            .filter(models.EscalationHistory.trigger_key.in_([trigger_key, legacy_trigger_key]))
            .first()
            is not None
        ):
            skipped_duplicate_count += 1
            continue

        previous_status = grievance.status
        from_role = grievance.owner_role or LEVEL_TO_ROLE.get(min(3, from_level), "DUTY_OFFICER")
        from_owner = _format_owner_label(from_role, grievance.current_owner_name)
        previous_deadline = deadline
        supervisor_hours, senior_hours = _get_policy_escalation_windows(db, grievance)

        if from_level == 1:
            to_level = 2
            trigger_type = "MISSED_DEADLINE"
            new_deadline: Optional[datetime] = now + timedelta(hours=supervisor_hours)
            next_status = "REOPENED_ESCALATED" if int(grievance.reopen_count or 0) > 0 else "Escalated to Rank #1"
            human_req = bool(grievance.human_intervention_required)
            reason = (
                f"Duty Officer deadline ({previous_deadline.strftime('%d %b %Y, %H:%M')}) was missed. "
                f"Case escalated to Supervisor with a {supervisor_hours}-hour deadline."
            )
        elif from_level == 2:
            to_level = 3
            trigger_type = "MISSED_DEADLINE"
            new_deadline = now + timedelta(hours=senior_hours)
            next_status = "REOPENED_ESCALATED" if int(grievance.reopen_count or 0) > 0 else "Escalated to Rank #1"
            human_req = bool(grievance.human_intervention_required)
            reason = (
                f"Supervisor deadline ({previous_deadline.strftime('%d %b %Y, %H:%M')}) was missed. "
                f"Case escalated to Senior Officer with a {senior_hours}-hour deadline."
            )
        else:
            to_level = 3
            trigger_type = "SENIOR_DEADLINE_MISSED"
            new_deadline = previous_deadline
            next_status = SENIOR_INTERVENTION_STATUS
            human_req = True
            reason = (
                f"Senior Officer deadline ({previous_deadline.strftime('%d %b %Y, %H:%M')}) was missed. "
                f"Flagged for District Collector intervention."
            )

        to_role, to_name, to_email, target_auth_id = _resolve_owner_for_level(db, grievance, to_level)
        to_owner_label = _format_owner_label(to_role, to_name)

        grievance.escalation_level = to_level
        grievance.owner_role = to_role
        grievance.current_owner_name = to_name
        grievance.current_owner_email = to_email
        grievance.current_sla_deadline = new_deadline
        grievance.human_intervention_required = human_req
        grievance.status = next_status

        if triage:
            triage.transferred_at = now
            if new_deadline is not None and trigger_type != "SENIOR_DEADLINE_MISSED":
                hours = supervisor_hours if to_level == 2 else senior_hours
                triage.sla_due_at = new_deadline
                triage.sla_eta = f"{hours}h {ROLE_LABELS.get(to_role, to_role)} window"
            elif trigger_type == "SENIOR_DEADLINE_MISSED":
                triage.sla_eta = "Needs District Collector Intervention"
            triage.assigned_officer_name = to_name
            triage.assigned_officer_role = (
                "District Collector Intervention"
                if human_req
                else ROLE_LABELS.get(to_role, to_role)
            )
            if target_auth_id:
                triage.assigned_authority_id = target_auth_id

        if grievance.incident_membership and grievance.incident_membership.root_incident:
            root_inc = grievance.incident_membership.root_incident
            root_inc.status = "ESCALATED"
            root_inc.updated_at = now

        history_row = models.EscalationHistory(
            grievance_id=grievance.id,
            trigger_key=trigger_key,
            trigger_type=trigger_type,
            from_level=from_level,
            to_level=to_level,
            from_owner=from_owner,
            to_owner=to_owner_label,
            previous_deadline=previous_deadline,
            new_deadline=new_deadline,
            reason=reason,
            notification_status="SENT_LOGGED",
            notification_logged=True,
            triggered_at=now,
        )
        db.add(history_row)

        notif_subject = (
            f"[{ticket_code}] Urgent: Needs District Collector Intervention"
            if trigger_type == "SENIOR_DEADLINE_MISSED"
            else f"[{ticket_code}] Deadline Missed — Assigned to {ROLE_LABELS.get(to_role, to_role)}"
        )
        _log_owner_notification(
            db,
            grievance_id=grievance.id,
            recipient_email=to_email,
            recipient_role=to_role,
            subject=notif_subject,
            preview=reason,
            timestamp=now,
        )

        event_type = "SENIOR_DEADLINE_MISSED" if trigger_type == "SENIOR_DEADLINE_MISSED" else "MISSED_DEADLINE_ESCALATED"
        db.add(
            models.GrievanceEvent(
                grievance_id=grievance.id,
                root_incident_id=grievance.incident_membership.root_incident_id if grievance.incident_membership else None,
                event_type=event_type,
                actor=actor,
                previous_status=previous_status,
                new_status=next_status,
                message=reason,
                event_metadata={
                    "trigger_key": trigger_key,
                    "trigger_type": trigger_type,
                    "from_level": from_level,
                    "to_level": to_level,
                    "from_owner": from_owner,
                    "to_owner": to_owner_label,
                    "previous_deadline": previous_deadline.isoformat(),
                    "new_deadline": new_deadline.isoformat() if new_deadline else None,
                    "notification_status": "SENT_LOGGED",
                    "human_intervention_required": human_req,
                    "simulated_now": now.isoformat(),
                },
                created_at=now,
            )
        )
        db.add(
            models.GrievanceAction(
                grievance_id=grievance.id,
                actor=actor,
                action=event_type,
                details={
                    "trigger_key": trigger_key,
                    "trigger_type": trigger_type,
                    "from_level": from_level,
                    "to_level": to_level,
                    "human_intervention_required": human_req,
                    "simulated_now": now.isoformat(),
                },
                created_at=now,
            )
        )

        if trigger_type == "SENIOR_DEADLINE_MISSED":
            human_intervention_count += 1
            _ensure_human_intervention_alert(
                db,
                grievance=grievance,
                trigger_key=trigger_key,
                reason=reason,
                triggered_at=now,
            )

        trace_url = _record_escalation_telemetry(
            db,
            grievance=grievance,
            trigger_key=trigger_key,
            trigger_type=trigger_type,
            from_level=from_level,
            to_level=to_level,
            previous_status=previous_status,
            new_status=next_status,
            authority_id=target_auth_id,
            reason=reason,
            simulated_clock_used=simulated_clock_used,
            actor="AI_SYSTEM",
        )
        if trace_url:
            last_trace_url = trace_url

        try:
            db.flush()
            escalations.append(
                {
                    "grievance_db_id": grievance.id,
                    "grievance_id": ticket_code,
                    "trigger_key": trigger_key,
                    "trigger_type": trigger_type,
                    "from_level": from_level,
                    "to_level": to_level,
                    "from_owner": from_owner,
                    "to_owner": to_owner_label,
                    "previous_deadline": previous_deadline,
                    "new_deadline": new_deadline,
                    "new_status": next_status,
                    "human_intervention_required": human_req,
                    "notification_status": "SENT_LOGGED",
                    "reason": reason,
                    "triggered_at": now,
                }
            )
        except IntegrityError:
            db.rollback()
            skipped_duplicate_count += 1

    db.commit()
    return {
        "evaluated_at": datetime.utcnow(),
        "simulated_now": now,
        "scanned_count": scanned_count,
        "escalated_count": len(escalations),
        "skipped_duplicate_count": skipped_duplicate_count,
        "human_intervention_count": human_intervention_count,
        "escalations": escalations,
        "langfuse_trace_url": last_trace_url,
    }


def get_unified_grievance_timeline(
    db: Session,
    grievance_id: int,
    *,
    simulated_now: Optional[datetime] = None,
) -> dict[str, Any]:
    """Assemble submission, original age, evidence, deadlines, disputes, escalations, and notifications under one ID."""
    grievance = _load_grievance_with_context(db, grievance_id)
    ensure_grievance_escalation_defaults(db, grievance)
    ticket_code = format_ticket_code(grievance.id)
    triage = grievance.triage
    original_created = _naive_utc(grievance.original_created_at or grievance.created_at) or datetime.utcnow()
    ref_now = _naive_utc(simulated_now) or datetime.utcnow()
    original_age_hours = round(max(0.0, (ref_now - original_created).total_seconds() / 3600.0), 2)

    history_rows = list(grievance.escalation_history or [])
    if grievance.incident_membership and grievance.incident_membership.root_incident:
        root_g = grievance.incident_membership.root_incident.root_grievance
        if root_g and root_g.id != grievance.id:
            root_sev_rows = (
                db.query(models.EscalationHistory)
                .filter(
                    models.EscalationHistory.grievance_id == root_g.id,
                    models.EscalationHistory.trigger_type == "SIMILAR_REPORT_SEVERITY",
                )
                .all()
            )
            seen_keys = {row.trigger_key for row in history_rows}
            for row in root_sev_rows:
                if row.trigger_key not in seen_keys:
                    history_rows.append(row)
    history_rows.sort(
        key=lambda row: (_naive_utc(row.triggered_at) or original_created, row.id),
    )
    notifications = (
        db.query(models.NotificationLog)
        .filter(models.NotificationLog.grievance_id == grievance.id)
        .order_by(models.NotificationLog.created_at.asc(), models.NotificationLog.id.asc())
        .all()
    )

    timeline_nodes: list[dict[str, Any]] = []

    timeline_nodes.append(
        {
            "node_id": f"sub-{grievance.id}",
            "node_type": "SUBMISSION",
            "title": f"Complaint Filed · {ticket_code}",
            "subtitle": f"Original Filing Date: {original_created.strftime('%d %b %Y, %H:%M')} · Case Age: {original_age_hours:.1f} hrs",
            "description": grievance.description,
            "actor": grievance.user.email if grievance.user else "Citizen Portal",
            "timestamp": original_created,
            "level": 1,
            "owner_label": ROLE_LABELS["DUTY_OFFICER"],
            "previous_deadline": None,
            "new_deadline": (
                history_rows[0].previous_deadline
                if history_rows and history_rows[0].previous_deadline
                else (triage.sla_due_at if triage else grievance.current_sla_deadline)
            ),
            "notification_status": None,
            "trigger_key": None,
            "badge_tone": "info",
        }
    )

    checklist = [
        {
            "id": item.item_key,
            "label": item.label,
            "completed": bool(item.completed),
            "completed_at": item.completed_at,
        }
        for item in (grievance.checklist_items or [])
    ]
    completed_chk = sum(1 for c in checklist if c["completed"])
    initial_deadline = (
        history_rows[0].previous_deadline
        if history_rows and history_rows[0].previous_deadline
        else (triage.sla_due_at if triage else grievance.current_sla_deadline)
    )
    evidence_parts = [
        f"Review Level: {triage.tier_label if triage else 'Reviewed'}",
        f"Work Order: {triage.work_order_id}" if triage and triage.work_order_id else None,
        f"Original Photo Attached ({grievance.before_photo_filename or 'evidence.jpg'})"
        if grievance.before_photo_url
        else None,
        f"Field Checklist: {completed_chk}/{len(checklist)} steps done" if checklist else None,
        f"Officer Note: {triage.resolution_note}" if triage and triage.resolution_note else None,
    ]
    timeline_nodes.append(
        {
            "node_id": f"evid-{grievance.id}",
            "node_type": "EVIDENCE",
            "title": "Original Evidence, Work Order & First Deadline",
            "subtitle": f"First Deadline: {initial_deadline.strftime('%d %b %Y, %H:%M')}" if initial_deadline else "Deadline Assigned",
            "description": " · ".join(part for part in evidence_parts if part) or "Original evidence preserved across all reopens.",
            "actor": "LokVani Case Desk",
            "timestamp": original_created + timedelta(seconds=1),
            "level": 1,
            "owner_label": _format_owner_label("DUTY_OFFICER", triage.assigned_officer_name if triage else None),
            "previous_deadline": None,
            "new_deadline": initial_deadline,
            "notification_status": None,
            "trigger_key": None,
            "badge_tone": "success" if triage and triage.resolution_note else "neutral",
        }
    )

    for idx, hist in enumerate(history_rows, start=1):
        is_human_flag = hist.trigger_type in {"SENIOR_DEADLINE_MISSED", "SENIOR_SLA_MISSED"} or (
            hist.to_level >= 3 and hist.from_level >= 3 and grievance.human_intervention_required
        )
        to_role_name = ROLE_LABELS.get(LEVEL_TO_ROLE.get(int(hist.to_level), "SENIOR_OFFICER"), "Senior Officer")
        if hist.trigger_type == "SIMILAR_REPORT_SEVERITY":
            title = f"Severity Escalated · {hist.from_owner} → {hist.to_owner}"
            tone = "danger" if "Critical" in str(hist.to_owner) else "warning"
            subtitle = "Triggered by a similar complaint from another citizen"
            node_actor = "Duplicate Clustering Guard"
            prev_dl = None
            new_dl = None
        elif hist.trigger_type == "CITIZEN_DISPUTE":
            title = f"Step {idx} · Reopened by Citizen — Escalated to {to_role_name}"
            tone = "warning"
            subtitle = f"Handed from {hist.from_owner} to {hist.to_owner}"
            node_actor = "Citizen"
            prev_dl = hist.previous_deadline
            new_dl = hist.new_deadline
        elif hist.trigger_type in {"SENIOR_DEADLINE_MISSED", "SENIOR_SLA_MISSED"}:
            title = "Urgent · Senior Officer Deadline Missed — Needs District Collector Intervention"
            tone = "danger"
            subtitle = f"Handed from {hist.from_owner} to {hist.to_owner}"
            node_actor = "Deadline Monitor"
            prev_dl = hist.previous_deadline
            new_dl = hist.new_deadline
        else:
            title = f"Step {idx} · Deadline Missed — Escalated to {to_role_name}"
            tone = "warning" if hist.to_level == 2 else "danger"
            subtitle = f"Handed from {hist.from_owner} to {hist.to_owner}"
            node_actor = "Deadline Monitor"
            prev_dl = hist.previous_deadline
            new_dl = hist.new_deadline

        timeline_nodes.append(
            {
                "node_id": f"esc-{hist.id}",
                "node_type": "HUMAN_INTERVENTION" if is_human_flag else "ESCALATION",
                "title": title,
                "subtitle": subtitle,
                "description": hist.reason,
                "actor": node_actor,
                "timestamp": _naive_utc(hist.triggered_at) or original_created,
                "level": int(hist.to_level),
                "owner_label": hist.to_owner,
                "previous_deadline": prev_dl,
                "new_deadline": new_dl,
                "notification_status": hist.notification_status,
                "trigger_key": hist.trigger_key,
                "badge_tone": tone,
            }
        )

    skip_event_types = {
        "CITIZEN_DISPUTE_REOPENED",
        "SLA_ESCALATED",
        "SENIOR_SLA_MISSED",
        "MISSED_DEADLINE_ESCALATED",
        "SENIOR_DEADLINE_MISSED",
    }
    for ev in (grievance.events or []):
        if ev.event_type in skip_event_types:
            continue
        timeline_nodes.append(
            {
                "node_id": f"evt-{ev.id}",
                "node_type": "AUDIT_EVENT",
                "title": ev.event_type.replace("_", " ").title(),
                "subtitle": f"Status: {ev.previous_status} → {ev.new_status}" if ev.previous_status and ev.new_status else None,
                "description": ev.message,
                "actor": ev.actor,
                "timestamp": _naive_utc(ev.created_at) or original_created,
                "level": None,
                "owner_label": None,
                "previous_deadline": None,
                "new_deadline": None,
                "notification_status": None,
                "trigger_key": (ev.event_metadata or {}).get("trigger_key"),
                "badge_tone": "success" if ev.new_status in {"Resolved", "RESOLVED"} else "neutral",
            }
        )

    timeline_nodes.sort(key=lambda node: (_naive_utc(node["timestamp"]) or original_created, node["node_id"]))

    return {
        "grievance_db_id": grievance.id,
        "grievance_id": ticket_code,
        "title": (triage.title if triage else None) or grievance.description[:90],
        "description": grievance.description,
        "category": grievance.category,
        "priority": grievance.priority or "Medium",
        "ward": (triage.ward if triage else None) or grievance.region,
        "status": grievance.status,
        "escalation_level": int(grievance.escalation_level or 1),
        "owner_role": grievance.owner_role or "DUTY_OFFICER",
        "current_owner_name": grievance.current_owner_name,
        "current_owner_email": grievance.current_owner_email,
        "original_created_at": original_created,
        "original_age_hours": original_age_hours,
        "current_sla_deadline": grievance.current_sla_deadline,
        "human_intervention_required": bool(grievance.human_intervention_required),
        "reopen_count": int(grievance.reopen_count or 0),
        "work_order_id": triage.work_order_id if triage else None,
        "resolution_note": triage.resolution_note if triage else None,
        "solution": grievance.solution,
        "action_plan": triage.action_plan if triage else None,
        "before_photo_url": grievance.before_photo_url,
        "before_photo_filename": grievance.before_photo_filename,
        "checklist": checklist,
        "escalation_history": [_history_item_payload(item) for item in history_rows],
        "notifications": [
            {
                "id": n.id,
                "recipient": n.recipient,
                "recipient_role": n.recipient_role,
                "channel": n.channel,
                "delivery_status": n.delivery_status,
                "subject": n.subject,
                "message_preview": n.message_preview,
                "created_at": n.created_at,
            }
            for n in notifications
        ],
        "timeline_items": timeline_nodes,
    }
