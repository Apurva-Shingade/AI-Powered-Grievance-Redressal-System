"""Extension 05 (Part C): Silent Citizen Reminders & 'Silence != Agreement' rule."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import logging
from typing import Any, Optional

from sqlalchemy.orm import Session, joinedload, selectinload

from app.db import models
from app.services.incident_service import format_ticket_code
from app.services.observability_service import (
    normalize_policy_tier,
    observe_policy,
    record_ai_audit_log,
    record_tool_execution,
    redact_pii,
    stable_trace_id,
)


_logger = logging.getLogger("lokvani.followups")

RESOLVED_STATUSES = {"Resolved", "RESOLVED", "Closed", "CLOSED"}
WAITING_REPLY_STATUSES = {"AWAITING_REPLY", "REMINDER_SENT"}
URGENT_PRIORITIES = {"Critical", "High", "CRITICAL", "HIGH"}
DEFAULT_SILENCE_TIMEOUT_HOURS = 48
HARD_INVARIANT_NOTE = "No reply never counts as confirmation that the issue is fixed."


class FollowupNotFoundError(ValueError):
    """Raised when a target grievance cannot be located."""


class FollowupConflictError(ValueError):
    """Raised when a grievance state does not allow waiting-for-reply transitions."""


def _naive_utc(dt: datetime | None) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is not None:
        return dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


def _is_urgent_case(grievance: models.Grievance) -> bool:
    priority = (grievance.priority or "").strip()
    triage = grievance.triage
    return bool(
        priority in URGENT_PRIORITIES
        or grievance.human_review_required
        or grievance.identity_protected
        or (triage is not None and triage.tier == "TYPE_1_SENSITIVE")
    )


def _known_names(db: Session, grievance: models.Grievance) -> list[str]:
    names: list[str] = []
    if grievance.user and grievance.user.name:
        names.append(grievance.user.name)
    if grievance.current_owner_name:
        names.append(grievance.current_owner_name)
    for (name,) in db.query(models.User.name).all():
        if name:
            names.append(name)
    return names


def mark_awaiting_reply(
    db: Session,
    grievance_id: int,
    *,
    actor_user: models.User,
    note: Optional[str] = None,
    awaiting_since: Optional[datetime] = None,
) -> dict[str, Any]:
    """Mark an open grievance as waiting for citizen clarification or repair confirmation."""
    grievance = (
        db.query(models.Grievance)
        .options(
            joinedload(models.Grievance.user),
            joinedload(models.Grievance.triage),
            selectinload(models.Grievance.incident_membership),
        )
        .filter(models.Grievance.id == grievance_id)
        .first()
    )
    if not grievance:
        raise FollowupNotFoundError(f"Grievance {grievance_id} not found")
    if grievance.status in RESOLVED_STATUSES:
        raise FollowupConflictError(
            "Closed or resolved complaints cannot be marked as waiting for a reply. Reopen the case first."
        )

    now = _naive_utc(awaiting_since) or datetime.utcnow()
    clean_note = " ".join((note or "").split())[:1000] or (
        "Waiting for the citizen to share extra details or confirm whether the repair worked."
    )
    ticket_code = format_ticket_code(grievance.id)

    grievance.citizen_reply_status = "AWAITING_REPLY"
    grievance.awaiting_reply_since = now

    root_inc_id = (
        grievance.incident_membership.root_incident_id
        if grievance.incident_membership
        else grievance.root_incident_id
    )
    db.add(
        models.GrievanceAction(
            grievance_id=grievance.id,
            actor=actor_user.email,
            actor_user_id=actor_user.id,
            action="MARKED_AWAITING_CITIZEN_REPLY",
            details={
                "citizen_reply_status": "AWAITING_REPLY",
                "awaiting_reply_since": now.isoformat(),
                "note": clean_note,
            },
            created_at=datetime.utcnow(),
        )
    )
    db.add(
        models.GrievanceEvent(
            grievance_id=grievance.id,
            root_incident_id=root_inc_id,
            event_type="MARKED_AWAITING_CITIZEN_REPLY",
            actor=actor_user.email,
            previous_status=grievance.status,
            new_status=grievance.status,
            message=f"{ticket_code} is now waiting for a citizen reply ({clean_note}). {HARD_INVARIANT_NOTE}",
            event_metadata={
                "citizen_reply_status": "AWAITING_REPLY",
                "awaiting_reply_since": now.isoformat(),
                "note": clean_note,
            },
            created_at=datetime.utcnow(),
        )
    )
    citizen_recipient = (
        "PROTECTED_CITIZEN"
        if grievance.identity_protected
        else (
            grievance.user.email
            if grievance.user and grievance.user.email
            else f"citizen-{grievance.id}@lokvani.local"
        )
    )
    db.add(
        models.NotificationLog(
            grievance_id=grievance.id,
            recipient=citizen_recipient[:180],
            recipient_role="CITIZEN",
            channel="EMAIL",
            delivery_status="SIMULATED_SENT",
            subject=f"[{ticket_code}] Officer Requested Your Reply",
            message_preview=(
                f"Officer message on {ticket_code}: {clean_note}. "
                f"Reply by voice or text on your Citizen Dashboard. {HARD_INVARIANT_NOTE}"
            )[:1000],
            execution_ms=1.8,
            created_at=datetime.utcnow(),
        )
    )
    db.commit()
    db.refresh(grievance)

    return {
        "grievance_db_id": grievance.id,
        "grievance_id": ticket_code,
        "status": grievance.status,
        "citizen_reply_status": grievance.citizen_reply_status,
        "awaiting_reply_since": grievance.awaiting_reply_since or now,
        "reminder_count": int(grievance.reminder_count or 0),
        "message": f"Case {ticket_code} marked as waiting for citizen reply. {HARD_INVARIANT_NOTE}",
    }


def record_citizen_reply(
    db: Session,
    grievance_id: int,
    *,
    actor_user: models.User,
    message: str,
    input_mode: str = "TEXT",
    language: str = "en",
) -> models.Grievance:
    """Record a citizen's text or voice reply while notifying the assigned officer."""
    grievance = (
        db.query(models.Grievance)
        .options(
            joinedload(models.Grievance.triage).joinedload(models.GrievanceTriage.authority),
            selectinload(models.Grievance.incident_membership),
        )
        .filter(models.Grievance.id == grievance_id)
        .first()
    )
    if not grievance:
        raise FollowupNotFoundError(f"Grievance {grievance_id} not found")

    clean_msg = " ".join((message or "").split())[:1500]
    if len(clean_msg) < 2:
        raise FollowupConflictError("Please enter or dictate a short reply message.")

    mode_norm = "VOICE" if str(input_mode).upper() == "VOICE" else "TEXT"
    lang_norm = language if language in {"en", "hi", "mr"} else "en"
    lang_tag = {"en": "en-IN", "hi": "hi-IN", "mr": "mr-IN"}[lang_norm]

    now = datetime.utcnow()
    grievance.citizen_reply_status = "REPLIED"
    grievance.awaiting_reply_since = None

    safe_actor = "PROTECTED_CITIZEN" if grievance.identity_protected else actor_user.email
    root_inc_id = (
        grievance.incident_membership.root_incident_id
        if grievance.incident_membership
        else grievance.root_incident_id
    )
    ticket_code = format_ticket_code(grievance.id)
    event_msg = (
        f"Citizen replied via voice ({lang_tag}) on {ticket_code}: {clean_msg}"
        if mode_norm == "VOICE"
        else f"Citizen replied on {ticket_code}: {clean_msg}"
    )

    db.add(
        models.GrievanceAction(
            grievance_id=grievance.id,
            actor=safe_actor,
            actor_user_id=None if grievance.identity_protected else actor_user.id,
            action="CITIZEN_REPLY_RECEIVED",
            details={
                "message": clean_msg,
                "input_mode": mode_norm,
                "language": lang_norm,
            },
            created_at=now,
        )
    )
    db.add(
        models.GrievanceEvent(
            grievance_id=grievance.id,
            root_incident_id=root_inc_id,
            event_type="CITIZEN_REPLY_RECEIVED",
            actor=safe_actor,
            previous_status=grievance.status,
            new_status=grievance.status,
            message=event_msg,
            event_metadata={
                "citizen_reply_status": "REPLIED",
                "input_mode": mode_norm,
                "language": lang_norm,
                "reply_message": clean_msg,
            },
            created_at=now,
        )
    )

    officer_email = (
        grievance.current_owner_email
        or (
            grievance.triage.authority.contact_email
            if grievance.triage and grievance.triage.authority
            else None
        )
        or "duty.officer@nanded.gov.in"
    )
    db.add(
        models.NotificationLog(
            grievance_id=grievance.id,
            recipient=officer_email[:180],
            recipient_role=grievance.owner_role or "DUTY_OFFICER",
            channel="EMAIL",
            delivery_status="SIMULATED_SENT",
            subject=(
                f"[{ticket_code}] Citizen Voice Reply Received"
                if mode_norm == "VOICE"
                else f"[{ticket_code}] Citizen Reply Received"
            ),
            message_preview=event_msg[:1000],
            execution_ms=2.1,
            created_at=now,
        )
    )
    db.commit()
    db.refresh(grievance)

    # If the citizen replies with a problem after the ticket was resolved/closed,
    # reopen & overwrite the same ticket ID in place and escalate it upward.
    if (
        actor_user.role != models.UserRole.admin
        and grievance.status in RESOLVED_STATUSES
    ):
        from app.services.escalation_engine import dispute_resolution

        dispute_resolution(
            db,
            grievance.id,
            reason=clean_msg,
            actor_user=actor_user,
            actor_label=safe_actor,
        )
        db.refresh(grievance)

    return grievance


def check_silent_citizens(
    db: Session,
    *,
    simulate_timeout: bool = False,
    authority_ids: Optional[set[str]] = None,
    grievance_ids: Optional[list[int]] = None,
    actor: str = "FOLLOWUP_MONITOR",
) -> dict[str, Any]:
    """Evaluate silent waiting cases: send reminder on first miss, escalate urgent/repeat misses, never auto-close."""
    now = datetime.utcnow()
    query = (
        db.query(models.Grievance)
        .options(
            joinedload(models.Grievance.user),
            joinedload(models.Grievance.triage).joinedload(models.GrievanceTriage.authority),
            selectinload(models.Grievance.incident_membership),
        )
        .filter(
            models.Grievance.status.notin_(list(RESOLVED_STATUSES)),
            models.Grievance.citizen_reply_status.in_(list(WAITING_REPLY_STATUSES)),
        )
        .order_by(models.Grievance.id.asc())
    )
    if grievance_ids:
        query = query.filter(models.Grievance.id.in_(grievance_ids))
    candidates = query.all()

    scanned_count = 0
    reminders_sent_count = 0
    needs_attention_count = 0
    items: list[dict[str, Any]] = []
    last_trace_url: Optional[str] = None

    for grievance in candidates:
        triage = grievance.triage
        if authority_ids is not None:
            assigned_auth = triage.assigned_authority_id if triage else None
            if assigned_auth not in authority_ids:
                continue

        scanned_count += 1
        since = _naive_utc(grievance.awaiting_reply_since) or _naive_utc(grievance.created_at) or now
        if not simulate_timeout and (now - since) < timedelta(hours=DEFAULT_SILENCE_TIMEOUT_HOURS):
            continue

        ticket_code = format_ticket_code(grievance.id)
        prev_reply_status = grievance.citizen_reply_status or "AWAITING_REPLY"
        prev_reminders = int(grievance.reminder_count or 0)
        urgent = _is_urgent_case(grievance)
        reminder_logged = False
        needs_attention = False

        citizen_recipient = (
            "PROTECTED_CITIZEN"
            if grievance.identity_protected
            else (grievance.user.email if grievance.user and grievance.user.email else f"citizen-{grievance.id}@lokvani.local")
        )

        if prev_reminders == 0:
            reminder_body = (
                f"Gentle reminder regarding complaint {ticket_code}: our team is waiting for your reply "
                f"or confirmation. {HARD_INVARIANT_NOTE}"
            )
            db.add(
                models.NotificationLog(
                    grievance_id=grievance.id,
                    recipient=citizen_recipient[:180],
                    recipient_role="CITIZEN",
                    channel="EMAIL",
                    delivery_status="SIMULATED_SENT",
                    subject=f"[{ticket_code}] Friendly Reminder: Please Share Update",
                    message_preview=reminder_body[:1000],
                    execution_ms=2.8,
                    created_at=now,
                )
            )
            grievance.reminder_count = 1
            reminder_logged = True
            reminders_sent_count += 1

            if urgent:
                grievance.citizen_reply_status = "NEEDS_HUMAN_ATTENTION"
                grievance.human_review_required = True
                needs_attention = True
                needs_attention_count += 1
                msg = (
                    f"Sent polite reminder for {ticket_code} and flagged this urgent case for officer attention. "
                    f"{HARD_INVARIANT_NOTE}"
                )
            else:
                grievance.citizen_reply_status = "REMINDER_SENT"
                msg = f"Sent polite reminder for {ticket_code}. Case stays open waiting for citizen reply."
        else:
            grievance.citizen_reply_status = "NEEDS_HUMAN_ATTENTION"
            grievance.human_review_required = True
            needs_attention = True
            needs_attention_count += 1
            msg = (
                f"No reply received after reminder on {ticket_code}; flagged for officer attention. "
                f"{HARD_INVARIANT_NOTE}"
            )

        if needs_attention:
            officer_email = (
                grievance.current_owner_email
                or (triage.authority.contact_email if triage and triage.authority else None)
                or "duty.officer@nanded.gov.in"
            )
            db.add(
                models.NotificationLog(
                    grievance_id=grievance.id,
                    recipient=officer_email[:180],
                    recipient_role=grievance.owner_role or "DUTY_OFFICER",
                    channel="EMAIL",
                    delivery_status="SIMULATED_SENT",
                    subject=f"[{ticket_code}] Citizen Silent — Officer Attention Needed",
                    message_preview=msg[:1000],
                    execution_ms=2.4,
                    created_at=now,
                )
            )

        # Hard invariant assertion: silent cases NEVER auto-resolve or auto-close.
        if grievance.status in RESOLVED_STATUSES:
            _logger.error("hard_invariant_violation_prevented ticket=%s", ticket_code)
            raise FollowupConflictError(HARD_INVARIANT_NOTE)

        root_inc_id = (
            grievance.incident_membership.root_incident_id
            if grievance.incident_membership
            else grievance.root_incident_id
        )
        db.add(
            models.GrievanceEvent(
                grievance_id=grievance.id,
                root_incident_id=root_inc_id,
                event_type="SILENT_CITIZEN_FOLLOWUP",
                actor=actor,
                previous_status=grievance.status,
                new_status=grievance.status,
                message=msg,
                event_metadata={
                    "previous_reply_status": prev_reply_status,
                    "citizen_reply_status": grievance.citizen_reply_status,
                    "reminder_count": int(grievance.reminder_count or 0),
                    "reminder_logged": reminder_logged,
                    "needs_human_attention": needs_attention,
                    "auto_closed": False,
                    "simulate_timeout": simulate_timeout,
                },
                created_at=now,
            )
        )
        db.add(
            models.GrievanceAction(
                grievance_id=grievance.id,
                actor=actor,
                action="SILENT_CITIZEN_FOLLOWUP",
                details={
                    "previous_reply_status": prev_reply_status,
                    "citizen_reply_status": grievance.citizen_reply_status,
                    "reminder_count": int(grievance.reminder_count or 0),
                    "reminder_logged": reminder_logged,
                    "needs_human_attention": needs_attention,
                    "auto_closed": False,
                },
                created_at=now,
            )
        )

        known_names = _known_names(db, grievance)
        raw_tier = triage.tier if triage else "TYPE_2_AUTOMATED"
        policy_tier = normalize_policy_tier(raw_tier)
        seed = f"lokvani-followup-{ticket_code}-{grievance.reminder_count}-{grievance.citizen_reply_status}"
        trace_id = stable_trace_id(seed)
        trace_url: Optional[str] = None
        is_public = False
        with observe_policy(
            operation="followup.silent_citizen_check",
            seed=seed,
            category=grievance.category or "General Civic",
            tier=raw_tier,
        ) as telemetry:
            trace_id = telemetry.get("trace_id") or trace_id
            trace_url = telemetry.get("trace_url")
            is_public = bool(telemetry.get("is_public"))
            record_tool_execution(
                trace_id=telemetry.get("trace_id"),
                tool_name="check_silent_citizen_followup",
                result_status="SUCCESS",
                execution_ms=4.5,
                grievance_id=grievance.id,
                metadata={
                    "event_type": "SILENT_CITIZEN_FOLLOWUP",
                    "status": grievance.citizen_reply_status,
                    "tier": policy_tier,
                    "simulated": simulate_timeout,
                },
            )
        if trace_url:
            last_trace_url = trace_url

        redacted_msg = redact_pii(msg, known_names=known_names)
        record_ai_audit_log(
            db,
            trace_id=trace_id,
            grievance_id=grievance.id,
            policy_tier=policy_tier,
            decision="HUMAN_REVIEW" if needs_attention else "REMINDER_SENT",
            actor="AI_SYSTEM",
            node_spans=[
                {
                    "node": "silent_citizen_check",
                    "duration_ms": 4.5,
                    "status": "HUMAN_REVIEW" if needs_attention else "SUCCESS",
                    "summary": redacted_msg,
                }
            ],
            total_latency_ms=4.5,
            langfuse_url=trace_url,
            is_public_trace=is_public,
            redacted_summary=redacted_msg,
            known_names=known_names,
        )

        items.append(
            {
                "grievance_db_id": grievance.id,
                "grievance_id": ticket_code,
                "priority": grievance.priority,
                "status": grievance.status,
                "previous_reply_status": prev_reply_status,
                "citizen_reply_status": grievance.citizen_reply_status,
                "reminder_count": int(grievance.reminder_count or 0),
                "reminder_logged": reminder_logged,
                "needs_human_attention": needs_attention,
                "message": msg,
            }
        )

    db.commit()
    return {
        "checked_at": now,
        "simulate_timeout": simulate_timeout,
        "scanned_count": scanned_count,
        "reminders_sent_count": reminders_sent_count,
        "needs_attention_count": needs_attention_count,
        "auto_closed_count": 0,
        "note": HARD_INVARIANT_NOTE,
        "items": items,
        "langfuse_trace_url": last_trace_url,
    }
