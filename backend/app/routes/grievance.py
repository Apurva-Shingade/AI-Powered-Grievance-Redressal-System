from datetime import datetime, timedelta
import base64
import csv
import hashlib
import io
import json
import logging
import secrets
import time
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Body, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from pydantic import ValidationError
from sqlalchemy import and_, exists, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload, selectinload

from app.auth.dependencies import get_admin_authority, get_current_user, require_admin
from app.core.resilience import _resolve_client_ip, enforce_rate_limit_key, rate_limit
from app.core.turnstile import verify_turnstile_token
from app.db import models, schemas
from app.db.connection import SessionLocal, get_db
from app.services.analytics_service import invalidate_analytics_cache
from app.services.escalation_engine import (
    ensure_grievance_escalation_defaults,
    escalate_severity_for_similar_report,
)
from app.services.authority_service import get_cached_public_authorities
from app.services.case_memory_service import find_precedents, index_case, index_incident, sanitize_case_text
from app.services.field_verification import analyze_citizen_before_photo
from app.services.gemini_service import generate_solution
from app.services.geocode_service import get_location
from app.services.incident_service import (
    attach_to_root_incident,
    find_duplicate_candidate,
    format_incident_code,
    format_ticket_code,
    propagate_incident_status,
)
from app.services.live_policy_lab import (
    SnapshotDepartment,
    _ensure_authority_for_department,
    advance_case_escalation,
    classify_complaint_policy_version,
    load_active_field_defs_from_db,
    resolve_effective_rule_for_case,
    validate_answers_against_fields,
)
from app.services.live_policy_manager import (
    _compute_missing_fields,
    _map_department_to_authority,
    resolve_live_rule,
    supplement_missing_fields,
)
from app.services.observability_service import (
    derive_decision_and_badge,
    format_confidence_pct,
    normalize_policy_tier,
    observe_policy,
    record_ai_audit_log,
    stable_trace_id,
)
from app.services.policy_gate import detect_prompt_injection_signals, run_policy_gate
from app.services.sla_predictor import evaluate_sla_risks
from app.services.task_orchestrator import (
    ParentClosureBlockedError,
    assert_parent_can_close,
    authority_to_department_ids,
    department_to_authority_id,
)
from app.services.translation_service import translate_to_english
from app.services.triage_service import classify_grievance, detect_language
from app.services.webhook_service import deliver_pending_webhooks, enqueue_webhook, scan_sla_prebreaches


logger = logging.getLogger(__name__)
router = APIRouter(prefix="/grievance", tags=["Grievance"])
grievances_router = APIRouter(tags=["Grievance"])
AI_ACTOR = "AI_SYSTEM"
BATCH_CSV_MAX_BYTES = 900_000
BATCH_CSV_MAX_ROWS = 100
_GENERIC_CATEGORIES = {"", "Municipal Grievance", "Needs Manual Review", "General Civic", "Unknown"}
STATUS_VALUES = {
    "Pending",
    "Escalated to Rank #1",
    "AI Auto-Dispatched",
    "Transferred",
    "In Progress",
    "Resolved",
    "OPEN",
    "ASSIGNED",
    "HUMAN_REVIEW",
    "HUMAN_VERIFICATION_REQUIRED",
    "IN_PROGRESS",
    "RESOLVED",
    "CLOSED",
    "CLARIFICATION_NEEDED",
    "REOPENED_ESCALATED",
    "HUMAN_INTERVENTION_REQUIRED",
    "NEEDS_SENIOR_INTERVENTION",
}


def _record_action(
    db: Session,
    grievance_id: int,
    actor: str,
    action: str,
    details: dict,
    actor_user_id: Optional[int] = None,
) -> None:
    db.add(
        models.GrievanceAction(
            grievance_id=grievance_id,
            actor=actor,
            actor_user_id=actor_user_id,
            action=action,
            details=details,
        )
    )


def _post_mutation_dispatch(event: str, ticket_id: str, authority_id: Optional[str]) -> None:
    """Invalidate analytics and queue/deliver PII-free dispatch updates for configured receivers."""
    invalidate_analytics_cache()
    logger.info("background_dispatch event=%s ticket=%s authority=%s", event, ticket_id, authority_id)
    try:
        grievance_id = int(ticket_id.rsplit("-", 1)[-1])
        with SessionLocal() as db:
            if event in {"TRANSFERRED", "REOPENED", "STATUS_UPDATED"}:
                grievance = db.query(models.Grievance).filter(models.Grievance.id == grievance_id).first()
                if not grievance:
                    return
                triage = grievance.triage
                due_key = triage.sla_due_at.isoformat(timespec="seconds") if triage and triage.sla_due_at else "none"
                idempotency_key = f"workflow-{event.lower()}-{grievance_id}-{grievance.status.lower().replace(' ', '-')}-{due_key}"
                enqueue_webhook(
                    db,
                    idempotency_key=idempotency_key,
                    event_type=event,
                    payload={
                        "event": event,
                        "ticket_id": ticket_id,
                        "grievance_id": grievance_id,
                        "authority_id": authority_id,
                        "category": grievance.category,
                        "priority": grievance.priority,
                        "status": grievance.status,
                        "work_order_id": triage.work_order_id if triage else None,
                        "sla_due_at": triage.sla_due_at.isoformat() + "Z" if triage and triage.sla_due_at else None,
                        "audit_url": f"/grievance/{grievance_id}/actions",
                    },
                )
                db.commit()
            deliver_pending_webhooks(db)
    except Exception:
        logger.exception("dispatch_outbox_enqueue_failed event=%s", event)


def _number_or_none(value):
    try:
        return float(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _grievance_query(db: Session):
    """Base query with eager-loaded triage, authority, actions, events, and checklist to avoid N+1 SQL."""
    return db.query(models.Grievance).options(
        joinedload(models.Grievance.triage).joinedload(models.GrievanceTriage.authority),
        selectinload(models.Grievance.actions),
        selectinload(models.Grievance.action_logs),
        selectinload(models.Grievance.events),
        selectinload(models.Grievance.checklist_items),
        selectinload(models.Grievance.tasks),
        selectinload(models.Grievance.escalation_history),
        selectinload(models.Grievance.incident_membership)
        .joinedload(models.IncidentMembership.root_incident)
        .selectinload(models.RootIncident.members),
    )


def _event_payload(event: models.GrievanceEvent, incident_code: Optional[str]) -> dict:
    return {
        "id": event.id,
        "grievance_id": event.grievance_id,
        "root_incident_id": incident_code or (format_incident_code(event.root_incident_id) if event.root_incident_id else None),
        "event_type": event.event_type,
        "actor": event.actor,
        "previous_status": event.previous_status,
        "new_status": event.new_status,
        "similarity_score": event.similarity_score,
        "distance_km": event.distance_km,
        "hours_apart": event.hours_apart,
        "message": event.message,
        "metadata": event.event_metadata or {},
        "created_at": event.created_at,
    }


def _grievance_payload(
    grievance: models.Grievance,
    *,
    already_received: bool = False,
    mask_identity: bool = False,
) -> dict:
    triage = grievance.triage
    authority = triage.authority if triage else None
    transfers = []
    for action in reversed(grievance.actions):
        if action.action not in {"TRANSFERRED", "AUTHORITY_REMOVED_REASSIGNED"}:
            continue
        detail = action.details or {}
        transfers.append(
            {
                "from": detail.get("from", ""),
                "to": detail.get("to", ""),
                "note": detail.get("note", ""),
                "at": action.created_at,
            }
        )
    checklist = [
        {
            "id": item.item_key,
            "label": item.label,
            "completed": item.completed,
            "completed_at": item.completed_at,
        }
        for item in grievance.checklist_items
    ]
    incident_membership = grievance.incident_membership
    root_incident = incident_membership.root_incident if incident_membership else None
    incident_code = None
    incident_numeric_id = grievance.root_incident_id
    root_grievance_id = None
    linked_reports_count = 1
    is_duplicate_link = False
    match_metadata = None
    duplicate_score = None
    duplicate_factors: list[str] = []
    incident_work_order_id = triage.work_order_id if triage else None

    if incident_membership and root_incident:
        incident_numeric_id = root_incident.id
        incident_code = root_incident.incident_code or format_incident_code(root_incident.id)
        root_grievance_id = root_incident.root_grievance_id
        linked_reports_count = max(1, root_incident.linked_count or 1, len(root_incident.members or []))
        if root_incident.work_order_id:
            incident_work_order_id = root_incident.work_order_id
        if "root_report" not in (incident_membership.matched_factors or []):
            is_duplicate_link = True
            sem_score = (
                incident_membership.semantic_score
                if incident_membership.semantic_score is not None
                else incident_membership.similarity_score
            )
            duplicate_score = round(float(sem_score or 0.0), 4)
            duplicate_factors = incident_membership.matched_factors or []
            match_metadata = {
                "semantic_score": duplicate_score,
                "distance_km": incident_membership.distance_km,
                "hours_apart": round(float(incident_membership.hours_apart or 0.0), 2),
                "geo_match_mode": incident_membership.geo_match_mode,
            }

    is_grouped = bool(is_duplicate_link or linked_reports_count > 1)
    events_payload = [_event_payload(ev, incident_code) for ev in (grievance.events or [])]
    ticket_code = format_ticket_code(grievance.id)
    policy_action = next((action for action in reversed(grievance.actions) if action.action == "POLICY_GATE_COMPLETED"), None)
    policy_details = (policy_action.details or {}) if policy_action else {}
    sec_action = next((action for action in reversed(grievance.actions) if action.action == "SECURITY_ACTION_BLOCKED"), None)
    sec_details = (sec_action.details or {}) if sec_action else {}
    sec_signals = list(sec_details.get("signal_categories") or [])
    sec_blocked_actions = list(sec_details.get("blocked_actions") or [])
    sec_blocked = bool(sec_action or sec_signals)
    sec_reason = (
        sec_details.get("reason")
        or (
            f"Blocked untrusted action(s) ({', '.join(sec_blocked_actions or ['instruction_override'])}); "
            "genuine report processed normally with permissions unchanged."
            if sec_blocked
            else None
        )
    )
    is_dismantled = bool(triage and triage.tier == "TYPE_3_INVALID")
    dismantled_reason = (triage.ai_reasoning if (is_dismantled and triage) else None)
    ver_action = next((action for action in reversed(grievance.actions) if action.action == "POLICY_VERSION_LABELLED"), None)
    ver_details = (ver_action.details or {}) if ver_action else {}
    active_num = int(grievance.policy_version_applied or 1)
    pv_label = str(ver_details.get("policy_version_label") or f"V{active_num}")
    pv_reason = ver_details.get("policy_version_reason") or f"Evaluated under Policy V{active_num}."
    pv_source = ver_details.get("policy_version_source") or "active_snapshot"
    pv_subreason = ver_details.get("policy_version_subreason")
    pv_matched_cid = ver_details.get("matched_category_id") or grievance.category_id
    tasks = list(grievance.tasks or [])
    required_tasks = [t for t in tasks if t.is_required]
    safe_description = (
        sanitize_case_text(grievance.description) if mask_identity else grievance.description
    )
    custom_fields_raw = dict(grievance.custom_fields_json or {})
    orig_desc_raw = custom_fields_raw.get("original_text")
    trans_applied = bool(custom_fields_raw.get("translation_applied"))
    trans_method = custom_fields_raw.get("translation_method")
    safe_orig_desc = (
        sanitize_case_text(str(orig_desc_raw))
        if (mask_identity and isinstance(orig_desc_raw, str))
        else (str(orig_desc_raw) if isinstance(orig_desc_raw, str) else None)
    )
    return {
        "id": grievance.id,
        "grievance_id": ticket_code,
        "ticket_id": ticket_code,
        "description": safe_description,
        "original_description": safe_orig_desc or safe_description,
        "translated_description": safe_description,
        "translation_applied": trans_applied,
        "translation_method": str(trans_method) if trans_method else None,
        "category": grievance.category,
        "priority": grievance.priority,
        "region": grievance.region,
        "latitude": _number_or_none(grievance.latitude),
        "longitude": _number_or_none(grievance.longitude),
        "solution": grievance.solution,
        "status": grievance.status,
        "created_at": grievance.created_at,
        "tier": triage.tier if triage else None,
        "tier_label": triage.tier_label if triage else None,
        "title": triage.title if triage else None,
        "assigned_authority_id": triage.assigned_authority_id if triage else None,
        "assigned_authority_name": authority.name if authority else None,
        "assigned_officer_name": triage.assigned_officer_name if triage else None,
        "assigned_officer_role": triage.assigned_officer_role if triage else None,
        "assigned_rank": authority.rank if authority else None,
        "transfer_history": transfers,
        "ward": triage.ward if triage else None,
        "landmark": triage.landmark if triage else None,
        "pin_code": triage.pin_code if triage else None,
        "source": triage.source if triage else None,
        "language": triage.language if triage else None,
        "ai_reasoning": triage.ai_reasoning if triage else None,
        "confidence": triage.confidence if triage else None,
        "action_plan": triage.action_plan if triage else None,
        "work_order_id": triage.work_order_id if triage else None,
        "incident_work_order_id": incident_work_order_id,
        "sla_eta": triage.sla_eta if triage else None,
        "transferred_at": triage.transferred_at if triage else None,
        "sla_due_at": triage.sla_due_at if triage else None,
        "resolved_at": triage.resolved_at if triage else None,
        "checklist": checklist,
        "solved_by_local_body": triage.solved_by_local_body if triage else False,
        "resolution_note": triage.resolution_note if triage else None,
        "root_incident_id": incident_code,
        "root_incident_numeric_id": incident_numeric_id,
        "incident_root_grievance_id": root_grievance_id,
        "incident_member_count": linked_reports_count,
        "is_grouped": is_grouped,
        "linked_reports_count": linked_reports_count,
        "match_metadata": match_metadata,
        "duplicate_score": duplicate_score,
        "duplicate_factors": duplicate_factors,
        "events": events_payload,
        "ground_truth_case_id": policy_details.get("ground_truth_case_id"),
        "precedent_count": policy_details.get("precedent_count", 0),
        "precedent_matches": policy_details.get("precedent_matches", []),
        "autonomous_actions_count": len(grievance.action_logs or []),
        "audit_url": f"/grievance/{grievance.id}/actions",
        "langfuse_trace_url": policy_details.get("langfuse_trace_url"),
        "category_id": grievance.category_id,
        "department_id": grievance.department_id,
        "policy_version_applied": grievance.policy_version_applied,
        "policy_version_label": pv_label,
        "policy_version_reason": pv_reason,
        "policy_version_source": pv_source,
        "policy_version_subreason": pv_subreason,
        "matched_policy_category_id": pv_matched_cid,
        "missing_fields_json": list(grievance.missing_fields_json or []),
        "invalid_fields_json": list(grievance.invalid_fields_json or []),
        "custom_fields_json": dict(grievance.custom_fields_json or {}),
        "sla_deadline": grievance.sla_deadline,
        "taluka": grievance.taluka,
        "identity_protected": bool(grievance.identity_protected),
        "human_review_required": bool(grievance.human_review_required),
        "evidence_mode": grievance.evidence_mode or "default",
        "escalation_hours": grievance.escalation_hours or "24|12",
        "policy_escalation_level": int(getattr(grievance, "policy_escalation_level", 0) or 0),
        "escalation_timer_due_at": grievance.escalation_timer_due_at,
        "overdue_flagged": bool(grievance.overdue_flagged),
        "tasks_total": len(tasks),
        "tasks_completed": sum(1 for t in tasks if t.status == "COMPLETED"),
        "required_tasks_total": len(required_tasks),
        "required_tasks_completed": sum(1 for t in required_tasks if t.status == "COMPLETED"),
        "has_escalated_task": any(t.status == "ESCALATED" for t in tasks),
        "escalation_level": int(grievance.escalation_level or 1),
        "owner_role": grievance.owner_role or "DUTY_OFFICER",
        "current_owner_name": grievance.current_owner_name or (triage.assigned_officer_name if triage else None),
        "current_owner_email": grievance.current_owner_email or (authority.contact_email if authority else None),
        "original_created_at": grievance.original_created_at or grievance.created_at,
        "current_sla_deadline": grievance.current_sla_deadline or (triage.sla_due_at if triage else None),
        "human_intervention_required": bool(grievance.human_intervention_required),
        "reopen_count": int(grievance.reopen_count or 0),
        "client_request_id": None if mask_identity else grievance.client_request_id,
        "already_received": already_received,
        "citizen_reply_status": grievance.citizen_reply_status or "NONE",
        "awaiting_reply_since": grievance.awaiting_reply_since,
        "reminder_count": int(grievance.reminder_count or 0),
        "before_photo_url": grievance.before_photo_url,
        "before_photo_filename": grievance.before_photo_filename,
        "before_photo_sha256": grievance.before_photo_sha256,
        "before_photo_phash": grievance.before_photo_phash,
        "before_photo_lat": grievance.before_photo_lat,
        "before_photo_lng": grievance.before_photo_lng,
        "before_photo_timestamp": grievance.before_photo_timestamp,
        "security_action_blocked": sec_blocked,
        "security_signal_categories": sec_signals,
        "blocked_actions": sec_blocked_actions,
        "security_reason": sec_reason,
        "dismantled": is_dismantled,
        "dismantled_reason": dismantled_reason,
        "tasks": [
            {
                "task_id": t.task_id,
                "title": t.title,
                "owner_department_id": t.owner_department_id,
                "owner_authority_id": department_to_authority_id(t.owner_department_id),
                "status": t.status,
                "deadline": t.deadline,
                "depends_on_task_ids": list(t.depends_on_task_ids or []),
                "assigned_senior_officer": t.assigned_senior_officer,
            }
            for t in tasks
        ],
    }


def _deduplicate_by_client_request_id(
    db: Session,
    *,
    client_request_id: Optional[str],
    current_user: models.User,
) -> Optional[models.Grievance]:
    """Return existing grievance when a client retries the same submission ID, logging a safe audit note."""
    cleaned_id = (client_request_id or "").strip()[:80]
    if not cleaned_id:
        return None
    existing = _grievance_query(db).filter(models.Grievance.client_request_id == cleaned_id).first()
    if existing is None:
        return None
    if existing.user_id != current_user.id:
        raise HTTPException(
            status_code=409,
            detail="This submission reference was already used by another account.",
        )
    ticket_code = format_ticket_code(existing.id)
    logger.info("OFFLINE_RETRY_DEDUPLICATED ticket=%s client_request_id=%s", ticket_code, cleaned_id)
    safe_actor = "PROTECTED_CITIZEN" if existing.identity_protected else current_user.email
    _record_action(
        db,
        existing.id,
        safe_actor,
        "OFFLINE_RETRY_DEDUPLICATED",
        {"client_request_id": cleaned_id, "ticket_id": ticket_code},
        None if existing.identity_protected else current_user.id,
    )
    db.commit()
    return _get_grievance(db, existing.id)


def _resolve_grievance_numeric_id(grievance_ref: str) -> int:
    cleaned = (grievance_ref or "").strip().upper()
    if cleaned.startswith("GRV-"):
        cleaned = cleaned[4:]
    try:
        parsed = int(cleaned)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Grievance not found") from exc
    if parsed <= 0:
        raise HTTPException(status_code=404, detail="Grievance not found")
    return parsed


def _get_grievance(db: Session, grievance_id: int) -> models.Grievance:
    grievance = _grievance_query(db).filter(models.Grievance.id == grievance_id).first()
    if not grievance:
        raise HTTPException(status_code=404, detail="Grievance not found")
    return grievance


def _ensure_owner_or_admin(grievance: models.Grievance, user: models.User) -> None:
    if user.role != models.UserRole.admin and grievance.user_id != user.id:
        raise HTTPException(status_code=404, detail="Grievance not found")


def _should_mask_identity(grievance: models.Grievance, user: models.User, db: Session) -> bool:
    if not grievance.identity_protected or user.role != models.UserRole.admin:
        return False
    authority = get_admin_authority(db, user)
    return authority.tier_level != "DISTRICT"


def _ensure_admin_scope(grievance: models.Grievance, admin: models.User, db: Session) -> models.Authority:
    authority = get_admin_authority(db, admin)
    if authority.tier_level == "DISTRICT":
        return authority
    assigned_id = grievance.triage.assigned_authority_id if grievance.triage else None
    allowed_ids = {authority.id}
    if authority.tier_level == "TAHSIL":
        children = db.query(models.Authority.id).filter(
            models.Authority.parent_authority_id == authority.id,
            models.Authority.tier_level == "LOCAL_BODY",
        ).all()
        allowed_ids.update(child_id for (child_id,) in children)
    if assigned_id in allowed_ids:
        return authority
    allowed_dept_ids: set[str] = set()
    for auth_id in allowed_ids:
        allowed_dept_ids.update(authority_to_department_ids(auth_id))
    if any(task.owner_department_id in allowed_dept_ids for task in (grievance.tasks or [])):
        return authority
    raise HTTPException(status_code=404, detail="Grievance not found")


def _deliver_pending_webhooks_bg() -> None:
    """Deliver queued outbox webhooks after batch ingestion finishes."""
    invalidate_analytics_cache()
    try:
        with SessionLocal() as bg_db:
            deliver_pending_webhooks(bg_db)
    except Exception:
        logger.exception("batch_webhook_delivery_failed")


def _normalize_csv_header(header: Optional[str]) -> str:
    return (header or "").lstrip("\ufeff").strip().lower().replace(" ", "_").replace("-", "_")


def _pick_csv_value(row: dict[str, str], candidates: tuple[str, ...]) -> Optional[str]:
    for key in candidates:
        raw = row.get(key)
        if raw is not None:
            cleaned = str(raw).strip()
            if cleaned:
                return cleaned
    return None


def _parse_optional_coord(raw: Optional[str], minimum: float, maximum: float) -> Optional[float]:
    if not raw:
        return None
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return None
    if value < minimum or value > maximum:
        return None
    return value


def _normalize_csv_language(raw: Optional[str]) -> str:
    cleaned = (raw or "").strip().lower()
    if cleaned in {"hi", "hindi", "hin"}:
        return "hi"
    if cleaned in {"mr", "marathi", "mar"}:
        return "mr"
    return "en"


def _apply_csv_category_hint(
    triage: dict,
    category_hint: Optional[str],
    authorities: list[dict],
) -> None:
    hint = (category_hint or "").strip()
    if not hint or triage.get("tier") != "TYPE_2_AUTOMATED":
        return
    if triage.get("category") not in _GENERIC_CATEGORIES:
        return
    hint_lower = hint.lower()
    for auth in authorities:
        if not auth.get("active", True) or auth.get("tier_level") != "LOCAL_BODY":
            continue
        haystack = " ".join(
            [
                str(auth.get("name") or ""),
                str(auth.get("department") or ""),
                " ".join(str(k) for k in (auth.get("keywords") or [])),
            ]
        ).lower()
        if hint_lower in haystack or str(auth.get("department") or "").lower() in hint_lower:
            triage["category"] = hint[:100]
            triage["suggestedAuthorityId"] = auth["id"]
            return
    triage["category"] = hint[:100]


def _decode_base64_photo(raw_b64: str) -> bytes:
    cleaned = raw_b64.strip()
    if "," in cleaned and cleaned[:40].lower().startswith("data:image/"):
        cleaned = cleaned.split(",", 1)[1]
    try:
        return base64.b64decode(cleaned, validate=True)
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail="Attached before photo payload is not valid base64 image data.",
        ) from exc


def _process_grievance_submission(
    db: Session,
    *,
    payload: schemas.GrievanceCreate,
    current_user: models.User,
    authorities: list[dict] | None = None,
    category_hint: Optional[str] = None,
    before_photo_bytes: Optional[bytes] = None,
    before_photo_filename: Optional[str] = None,
) -> tuple[models.Grievance, dict]:
    """Execute the full Triage -> 72h/1km Cluster -> 3-Tier Policy Gate -> RAG -> Observability pipeline."""
    authorities_list = authorities if authorities is not None else get_cached_public_authorities(db)
    translation_info = translate_to_english(payload.description, payload.language)
    effective_language = str(translation_info["detected_language"])
    translated_english_text = str(translation_info["english_text"])
    translation_applied = bool(translation_info["translation_applied"])
    translation_method = str(translation_info["translation_method"])
    raw_photo_bytes = before_photo_bytes
    if raw_photo_bytes is None and payload.before_photo_base64:
        raw_photo_bytes = _decode_base64_photo(payload.before_photo_base64)
    before_photo_meta = (
        analyze_citizen_before_photo(
            raw_photo_bytes,
            filename=before_photo_filename or payload.before_photo_filename,
        )
        if raw_photo_bytes is not None
        else None
    )
    triage_description = (
        translated_english_text
        if translation_applied
        else (payload.normalized_description or payload.description)
    )
    t_intent_started = time.perf_counter()
    triage = classify_grievance(
        triage_description,
        authorities=authorities_list or None,
        region=payload.ward or payload.region,
    )
    original_triage = classify_grievance(
        payload.description,
        authorities=authorities_list or None,
        region=payload.ward or payload.region,
    )
    if original_triage["tier"] == "TYPE_1_SENSITIVE":
        triage = original_triage
    elif category_hint:
        _apply_csv_category_hint(triage, category_hint, authorities_list)
    intent_ms = round((time.perf_counter() - t_intent_started) * 1000.0, 2)

    live_rule = resolve_live_rule(
        db,
        category_id=payload.category_id,
        category_name=triage.get("category"),
    )
    taluka_val = (payload.taluka or payload.ward or payload.region or "").strip() or None
    effective_rule = (
        resolve_effective_rule_for_case(
            db,
            category_id=live_rule.category_id,
            taluka=taluka_val,
        )
        if live_rule is not None
        else None
    )
    live_auth = None
    live_sla_days: Optional[int] = None
    identity_protected = False
    human_review_required = bool(triage["tier"] == "TYPE_1_SENSITIVE")
    evidence_mode = "default"
    escalation_hours = "24|12"
    effective_dept_id: Optional[str] = None
    effective_assignee: Optional[str] = None

    if live_rule is not None and effective_rule is not None:
        effective_dept_id = str(effective_rule["department_id"])
        effective_assignee = effective_rule.get("default_assignee")
        identity_protected = bool(effective_rule["identity_protected"])
        human_review_required = bool(effective_rule["human_review_required"] or human_review_required)
        evidence_mode = str(effective_rule["evidence_mode"] or "default")
        escalation_hours = str(effective_rule["escalation_hours"] or "24|12")

        if payload.category_id and triage["tier"] != "TYPE_1_SENSITIVE":
            triage["category"] = live_rule.category_name
        if effective_rule["sensitive"] and triage["tier"] != "TYPE_1_SENSITIVE":
            triage["tier"] = "TYPE_1_SENSITIVE"
            triage["tierLabel"] = "Type 1 · Protected Human Review"
            triage["priority"] = "Critical"
            triage["status"] = "HUMAN_REVIEW"
        elif identity_protected and triage["tier"] != "TYPE_1_SENSITIVE":
            triage["tier"] = "TYPE_1_SENSITIVE"
            triage["tierLabel"] = "Type 1 · Protected Identity Review"
            triage["status"] = "HUMAN_REVIEW"
        elif human_review_required and triage["tier"] == "TYPE_2_AUTOMATED":
            triage["status"] = "HUMAN_REVIEW"

        dept_row = (
            db.query(models.DepartmentDirectory)
            .filter(models.DepartmentDirectory.department_id == effective_dept_id)
            .first()
        )
        if dept_row is not None:
            live_auth = _ensure_authority_for_department(
                db,
                dept=SnapshotDepartment(
                    department_id=dept_row.department_id,
                    department_name=dept_row.department_name,
                    service_scope=dept_row.service_scope,
                    jurisdiction_type=dept_row.jurisdiction_type,
                    jurisdiction_mapping=dept_row.jurisdiction_mapping,
                    contact_email_demo=dept_row.contact_email_demo,
                    contact_channel=dept_row.contact_channel,
                    mock_webhook_id=dept_row.mock_webhook_id,
                    is_real_contact=bool(dept_row.is_real_contact),
                    notes=dept_row.notes,
                ),
                sensitive=bool(effective_rule["sensitive"]),
            )
        if live_auth is None:
            live_auth = _map_department_to_authority(
                db,
                department_id=effective_dept_id,
                department_name=str(effective_rule.get("department_name") or ""),
                sensitive=bool(effective_rule["sensitive"]),
            )
        if live_auth is not None and not effective_rule["sensitive"]:
            triage["suggestedAuthorityId"] = live_auth.id
        live_sla_days = max(1, int(effective_rule["sla_days"] or 1))

    t_cluster_started = time.perf_counter()
    duplicate = find_duplicate_candidate(
        db,
        description=triage_description,
        category=triage.get("category"),
        region=payload.ward or payload.region or triage.get("region"),
        ward=payload.ward,
        latitude=payload.latitude,
        longitude=payload.longitude,
    )
    cluster_detect_ms = round((time.perf_counter() - t_cluster_started) * 1000.0, 2)
    region = payload.ward or payload.region or triage["region"]
    latitude = payload.latitude
    longitude = payload.longitude
    if (latitude is None or longitude is None) and region != "Unknown":
        coordinates = get_location(region)
        latitude = latitude if latitude is not None else coordinates.get("lat")
        longitude = longitude if longitude is not None else coordinates.get("lng")

    initial_authority_id = triage["suggestedAuthorityId"]
    initial_assigned = next((a for a in authorities_list if a["id"] == initial_authority_id), None)
    initial_sla_hours = (
        live_sla_days * 24
        if live_sla_days is not None
        else int((initial_assigned or {}).get("sla_hours") or 24)
    )
    now_utc = datetime.utcnow()
    sla_deadline_dt = (
        now_utc + timedelta(days=live_sla_days)
        if live_sla_days is not None
        else now_utc + timedelta(hours=initial_sla_hours)
    )
    custom_fields_dict = dict(payload.custom_fields or {})
    if translation_applied:
        custom_fields_dict["original_text"] = payload.description
        custom_fields_dict["original_language"] = effective_language
        custom_fields_dict["english_text"] = triage_description
        custom_fields_dict["translation_applied"] = True
        custom_fields_dict["translation_method"] = translation_method
    field_defs_db = load_active_field_defs_from_db(db) if live_rule is not None else {}
    req_dicts_live = list(live_rule.required_fields_json or []) if live_rule is not None else []
    req_ids_live = [f["name"] for f in req_dicts_live if isinstance(f, dict) and f.get("name")]
    if field_defs_db and req_ids_live and any(fid in field_defs_db for fid in req_ids_live):
        field_check = validate_answers_against_fields(req_ids_live, field_defs_db, custom_fields_dict)
        missing_fields_list = field_check["followup_required"]
        invalid_fields_list = field_check["invalid"]
    else:
        missing_fields_list = _compute_missing_fields(req_dicts_live, custom_fields_dict)
        invalid_fields_list = []

    effective_landmark = payload.landmark
    if not effective_landmark:
        candidate_landmark = custom_fields_dict.get("nearest_landmark") or custom_fields_dict.get("landmark")
        if isinstance(candidate_landmark, str) and candidate_landmark.strip():
            effective_landmark = candidate_landmark.strip()[:240]

    dup_work_order_id = (
        (
            duplicate["root_incident"].work_order_id
            or (duplicate["grievance"].triage.work_order_id if duplicate["grievance"].triage else None)
        )
        if duplicate
        else None
    )

    grievance = models.Grievance(
        description=triage_description,
        category=triage["category"],
        priority=triage["priority"],
        region=region,
        latitude=str(latitude) if latitude is not None else None,
        longitude=str(longitude) if longitude is not None else None,
        solution=None,
        status=triage["status"],
        created_at=now_utc,
        user_id=current_user.id,
        category_id=live_rule.category_id if live_rule is not None else payload.category_id,
        department_id=effective_dept_id or (live_rule.department_id if live_rule is not None else None),
        policy_version_applied=int(live_rule.policy_version) if live_rule is not None else 1,
        missing_fields_json=missing_fields_list,
        invalid_fields_json=invalid_fields_list,
        custom_fields_json=custom_fields_dict,
        sla_deadline=sla_deadline_dt,
        taluka=taluka_val[:120] if taluka_val else None,
        identity_protected=identity_protected,
        human_review_required=human_review_required,
        evidence_mode=evidence_mode,
        escalation_hours=escalation_hours,
        escalation_level=1,
        policy_escalation_level=0,
        escalation_triggers_json=[],
        overdue_flagged=False,
        client_request_id=payload.client_request_id,
        citizen_reply_status="NONE",
        reminder_count=0,
        before_photo_sha256=before_photo_meta["sha256"] if before_photo_meta else None,
        before_photo_phash=before_photo_meta["phash_packed"] if before_photo_meta else None,
        before_photo_bytes=before_photo_meta["preview_bytes"] if before_photo_meta else None,
        before_photo_mime=before_photo_meta["preview_mime"] if before_photo_meta else None,
        before_photo_filename=before_photo_meta["filename"] if before_photo_meta else None,
        before_photo_lat=(
            before_photo_meta["exif_lat"]
            if before_photo_meta and before_photo_meta["exif_lat"] is not None
            else (float(latitude) if before_photo_meta and latitude is not None else None)
        ),
        before_photo_lng=(
            before_photo_meta["exif_lng"]
            if before_photo_meta and before_photo_meta["exif_lng"] is not None
            else (float(longitude) if before_photo_meta and longitude is not None else None)
        ),
        before_photo_timestamp=(
            (before_photo_meta["exif_timestamp"] or now_utc)
            if before_photo_meta
            else None
        ),
    )

    try:
        db.add(grievance)
        db.flush()
        ticket_id = format_ticket_code(grievance.id)
        if before_photo_meta is not None:
            grievance.before_photo_url = f"/grievance/{grievance.id}/before-photo"
        t_attach_started = time.perf_counter()
        incident_membership, incident_root, root_incident = attach_to_root_incident(
            db,
            grievance,
            duplicate,
            actor=AI_ACTOR,
            ward=payload.ward,
            work_order_id=dup_work_order_id,
        )
        cluster_total_ms = round(cluster_detect_ms + (time.perf_counter() - t_attach_started) * 1000.0, 2)
        use_snapshot_assignee = bool(
            effective_assignee
            and (
                (effective_rule and effective_rule.get("local_rule_matched"))
                or (live_rule is not None and (live_rule.policy_version or 1) > 1)
            )
        )
        grievance.triage = models.GrievanceTriage(
            tier=triage["tier"],
            tier_label=triage["tierLabel"],
            title=triage["title"] or payload.description[:74],
            assigned_authority_id=initial_authority_id,
            assigned_officer_name=(
                effective_assignee[:160] if use_snapshot_assignee else None
            ),
            assigned_officer_role=(
                f"Policy V{live_rule.policy_version} Owner"
                if (live_rule is not None and use_snapshot_assignee)
                else None
            ),
            confidence=triage["confidence"],
            ai_reasoning=triage["aiReasoning"],
            action_plan=triage["actionPlan"],
            work_order_id=None,
            sla_eta=(
                f"{live_sla_days}d Policy V{live_rule.policy_version} SLA"
                if live_rule is not None
                else triage["slaEta"]
            ),
            source=payload.source,
            language=effective_language,
            ward=payload.ward,
            landmark=effective_landmark,
            pin_code=payload.pin_code,
            sla_due_at=sla_deadline_dt,
        )
        db.flush()

        t_gate_started = time.perf_counter()
        with observe_policy(
            operation="grievance.policy_gate",
            seed=payload.session_id or secrets.token_hex(20),
            category=triage.get("category"),
            tier=triage.get("tier"),
        ) as telemetry:
            triage, policy_result = run_policy_gate(
                triage,
                description=triage_description,
                authorities=authorities_list,
                language=effective_language,
                session_id=payload.session_id or f"submit-{secrets.token_hex(24)}",
                duplicate=bool(duplicate),
                matched_factors=duplicate.get("factors") if duplicate else None,
                execute_actions=True,
                db=db,
                grievance_id=grievance.id,
                citizen_email="PROTECTED_CITIZEN" if identity_protected else current_user.email,
                ward=payload.ward,
                region=region,
                root_incident_id=root_incident.incident_code or format_incident_code(root_incident.id),
                root_incident_numeric_id=root_incident.id,
                duplicate_work_order_id=dup_work_order_id,
                trace_id=telemetry.get("trace_id"),
                identity_protected=identity_protected,
                grievance_department_id=grievance.department_id,
            )
        gate_total_ms = round((time.perf_counter() - t_gate_started) * 1000.0, 2)

        grievance.category = triage["category"]
        grievance.priority = triage["priority"]
        grievance.region = payload.ward or payload.region or triage["region"] or region
        if live_rule is not None and live_auth is not None and not (effective_rule and effective_rule.get("sensitive")):
            authority_id = live_auth.id
        else:
            authority_id = (
                (grievance.triage.assigned_authority_id if grievance.triage else None)
                or triage["suggestedAuthorityId"]
            )
        assigned = next((a for a in authorities_list if a["id"] == authority_id), None)
        sla_hours = int((assigned or {}).get("sla_hours") or initial_sla_hours)

        grievance.triage.tier = triage["tier"]
        grievance.triage.tier_label = triage["tierLabel"]
        grievance.triage.assigned_authority_id = authority_id
        if effective_assignee and (
            use_snapshot_assignee or not grievance.triage.assigned_officer_name
        ):
            grievance.triage.assigned_officer_name = effective_assignee[:160]
        if live_rule is not None and (
            use_snapshot_assignee or not grievance.triage.assigned_officer_role
        ):
            grievance.triage.assigned_officer_role = f"Policy V{live_rule.policy_version} Owner"
        grievance.triage.ai_reasoning = triage["aiReasoning"]
        if human_review_required and grievance.status == "AI Auto-Dispatched":
            grievance.status = "HUMAN_REVIEW"
        if live_rule is not None and live_sla_days is not None and triage["tier"] != "TYPE_1_SENSITIVE":
            grievance.triage.sla_eta = f"{live_sla_days}d Policy V{live_rule.policy_version} SLA"
            grievance.triage.sla_due_at = sla_deadline_dt
        elif triage["tier"] != "TYPE_2_AUTOMATED":
            grievance.triage.sla_eta = triage["slaEta"]
            grievance.triage.sla_due_at = now_utc + timedelta(hours=sla_hours)
        if duplicate and not grievance.triage.work_order_id:
            grievance.triage.action_plan = (
                "Linked to an existing root incident. The existing field dispatch is shared; "
                "this citizen report remains a separate tracked ticket."
            )
        root_incident.category = grievance.category

        work_order_id = policy_result.get("work_order_id") or grievance.triage.work_order_id
        status_value = grievance.status

        t_rag_started = time.perf_counter()
        precedents = find_precedents(db, triage_description, limit=3)
        rag_ms = round((time.perf_counter() - t_rag_started) * 1000.0, 2)
        if policy_result.get("ground_truth_resolution_note"):
            precedents.insert(0, {
                "ticket_id": policy_result.get("ground_truth_case_id"),
                "category": triage["category"],
                "similarity": policy_result.get("ground_truth_score", 0.0),
                "resolution_note": sanitize_case_text(policy_result["ground_truth_resolution_note"])[:1200],
                "source": "csv_ground_truth",
            })
            precedents = precedents[:3]
        solution = generate_solution(
            triage["title"],
            triage_description,
            triage["category"],
            precedents=precedents,
        )
        grievance.solution = solution

        actions = [
            models.GrievanceAction(
                grievance_id=grievance.id,
                actor="PROTECTED_CITIZEN" if identity_protected else current_user.email,
                actor_user_id=None if identity_protected else current_user.id,
                action="GRIEVANCE_SUBMITTED",
                details={"ticket_id": ticket_id, "identity_protected": identity_protected},
            ),
            models.GrievanceAction(
                grievance_id=grievance.id,
                actor=AI_ACTOR,
                action="TRIAGE_COMPLETED",
                details={
                    "tier": triage["tier"],
                    "category": triage["category"],
                    "priority": triage["priority"],
                    "confidence": triage["confidence"],
                    "status": status_value,
                },
            ),
            models.GrievanceAction(
                grievance_id=grievance.id,
                actor=AI_ACTOR,
                action="SOLUTION_DRAFTED",
                details={"solution": solution},
            ),
            models.GrievanceAction(
                grievance_id=grievance.id,
                actor=AI_ACTOR,
                action="POLICY_GATE_COMPLETED",
                details={
                    "policy_version": policy_result.get("policy_version", "policy-gate-v1"),
                    "decision": policy_result.get("decision"),
                    "ground_truth_case_id": policy_result.get("ground_truth_case_id"),
                    "ground_truth_score": policy_result.get("ground_truth_score", 0.0),
                    "precedent_count": len(precedents),
                    "precedent_matches": [
                        {
                            "ticket_id": item.get("ticket_id"),
                            "category": item.get("category"),
                            "similarity": round(float(item.get("similarity") or 0.0), 4),
                            "resolution_note": str(item.get("resolution_note") or "")[:300],
                            "source": item.get("source"),
                        }
                        for item in precedents[:3]
                    ],
                    "duplicate_linked": bool(duplicate),
                    "dispatch_allowed": policy_result.get("dispatch_allowed", False),
                    "turn_count": policy_result.get("turn_count", 1),
                    "autonomous_tools_executed": policy_result.get("executed_tools", []),
                    "langfuse_trace_id": telemetry.get("trace_id"),
                    "langfuse_trace_url": telemetry.get("trace_url"),
                },
            ),
        ]
        if before_photo_meta is not None:
            actions.append(
                models.GrievanceAction(
                    grievance_id=grievance.id,
                    actor="PROTECTED_CITIZEN" if identity_protected else current_user.email,
                    actor_user_id=None if identity_protected else current_user.id,
                    action="BEFORE_PHOTO_ATTACHED",
                    details={
                        "before_photo_url": grievance.before_photo_url,
                        "sha256": before_photo_meta["sha256"],
                        "has_exif_gps": before_photo_meta["exif_lat"] is not None,
                    },
                )
            )
            db.add(
                models.GrievanceEvent(
                    grievance_id=grievance.id,
                    root_incident_id=root_incident.id,
                    event_type="BEFORE_PHOTO_ATTACHED",
                    actor="PROTECTED_CITIZEN" if identity_protected else current_user.email,
                    previous_status=status_value,
                    new_status=status_value,
                    message="Citizen attached before-repair evidence photo for Field Verification & Anti-Spoofing.",
                    event_metadata={
                        "before_photo_url": grievance.before_photo_url,
                        "sha256": before_photo_meta["sha256"],
                    },
                )
            )
        if triage["tier"] != "TYPE_2_AUTOMATED":
            actions.append(
                models.GrievanceAction(
                    grievance_id=grievance.id,
                    actor=AI_ACTOR,
                    action="AUTHORITY_ASSIGNED",
                    details={"authority_id": authority_id, "work_order_id": work_order_id},
                )
            )
        severity_escalation_meta: Optional[dict] = None
        if duplicate:
            severity_escalation_meta = escalate_severity_for_similar_report(
                db,
                root_incident=root_incident,
                new_grievance=grievance,
                actor=AI_ACTOR,
            )
            if severity_escalation_meta.get("new_priority"):
                triage["priority"] = severity_escalation_meta["new_priority"]
                grievance.priority = severity_escalation_meta["new_priority"]
            incident_code = root_incident.incident_code or format_incident_code(root_incident.id)
            actions.append(models.GrievanceAction(
                grievance_id=grievance.id,
                actor=AI_ACTOR,
                action="DUPLICATE_LINKED",
                details={
                    "root_incident_id": incident_code,
                    "root_incident_numeric_id": root_incident.id,
                    "root_ticket_id": format_ticket_code(incident_root.id),
                    "score": duplicate["score"],
                    "semantic_score": duplicate["semantic_score"],
                    "distance_km": duplicate["distance_km"],
                    "hours_apart": duplicate["hours_apart"],
                    "geo_match_mode": duplicate["geo_match_mode"],
                    "matched_factors": duplicate["factors"],
                    "work_order_reused": root_incident.work_order_id or (incident_root.triage.work_order_id if incident_root.triage else None),
                    "severity_escalated": bool(severity_escalation_meta.get("escalated")),
                    "previous_priority": severity_escalation_meta.get("previous_priority"),
                    "new_priority": severity_escalation_meta.get("new_priority"),
                    "distinct_reporters_count": severity_escalation_meta.get("distinct_reporters_count"),
                },
            ))

        if triage["tier"] != "TYPE_3_INVALID" and not duplicate:
            labels = [
                "Verify exact location and reported issue",
                "Assign field staff and confirm readiness",
                "Record inspection and recommended corrective action",
                "Confirm resolution with the complainant",
            ]
            db.add_all(
                models.GrievanceChecklistItem(
                    grievance_id=grievance.id,
                    item_key=f"chk-{index}",
                    label=label,
                    completed=False,
                )
                for index, label in enumerate(labels, start=1)
            )
            actions.append(
                models.GrievanceAction(
                    grievance_id=grievance.id,
                    actor=AI_ACTOR,
                    action="CHECKLIST_CREATED",
                    details={"items": len(labels)},
                )
            )
        if work_order_id and triage["tier"] == "TYPE_2_AUTOMATED" and not duplicate:
            enqueue_webhook(
                db,
                idempotency_key=f"dispatch-{grievance.id}",
                event_type="DISPATCH_REQUESTED",
                payload={
                    "event": "DISPATCH_REQUESTED",
                    "ticket_id": ticket_id,
                    "grievance_id": grievance.id,
                    "root_incident_id": incident_membership.root_incident_id,
                    "authority_id": authority_id,
                    "category": triage["category"],
                    "priority": triage["priority"],
                    "work_order_id": work_order_id,
                    "audit_url": f"/grievance/{grievance.id}/actions",
                },
            )
        ensure_grievance_escalation_defaults(db, grievance)
        db.add_all(actions)

        executed_tools = policy_result.get("executed_tools", []) or []
        tool_dispatch_ms = round(sum(float(item.get("execution_ms") or 0.0) for item in executed_tools), 2)
        gate_only_ms = round(max(0.1, gate_total_ms - tool_dispatch_ms), 2)
        total_trace_ms = round(intent_ms + rag_ms + cluster_total_ms + gate_only_ms + tool_dispatch_ms, 2)
        policy_tier_norm = normalize_policy_tier(triage["tier"])
        trace_decision, trace_badge = derive_decision_and_badge(
            policy_tier=policy_tier_norm,
            status=status_value,
            work_order_id=work_order_id,
            is_duplicate=bool(duplicate),
        )
        effective_trace_id = telemetry.get("trace_id") or stable_trace_id(
            f"lokvani-{ticket_id}-{grievance.id}"
        )
        incident_code_val = root_incident.incident_code or format_incident_code(root_incident.id)
        ward_display = payload.ward or grievance.region or "Nanded"
        tool_names_used = [str(item.get("tool_name") or "tool") for item in executed_tools]
        tool_failed = any(str(item.get("result_status") or "").upper() == "FAILED" for item in executed_tools)
        top_prec = precedents[0] if precedents else None
        top_prec_id = (
            str(top_prec.get("ticket_id"))
            if top_prec and top_prec.get("ticket_id")
            else policy_result.get("ground_truth_case_id")
        )
        top_prec_sim = (
            round(float(top_prec.get("similarity") or 0.0), 4)
            if top_prec and top_prec.get("similarity") is not None
            else None
        )
        history_hits = sum(1 for item in precedents if "history" in str(item.get("source") or ""))
        rag_summary = (
            f"Matched {len(precedents)} RAG precedent(s)"
            + (f" ({history_hits} HackFusion history)" if history_hits else "")
            + (
                f" · top: {top_prec_id or 'PRECEDENT'} ({top_prec.get('category') or triage['category']}, "
                f"{format_confidence_pct(top_prec.get('similarity') or 0.0)} sim)"
                if top_prec
                else ""
            )
            + (f" · ground truth {policy_result.get('ground_truth_case_id')}" if policy_result.get("ground_truth_case_id") else ".")
            if precedents
            else "Queried mock_grievance_history & live ChromaDB; no historical precedent above threshold."
        )
        decomposed_tasks = policy_result.get("decomposed_tasks") or []
        is_missing_id = bool(
            payload.missing_id_flag
            or (
                payload.target_policy_stage == "V3"
                and not (payload.reference_id or "").strip()
                and not (payload.category_id or "").strip()
            )
        )
        pv_info = classify_complaint_policy_version(
            triage_description,
            category_id=payload.category_id,
            category_name=triage.get("category"),
            custom_fields=custom_fields_dict,
            active_version=int(grievance.policy_version_applied or 1),
            landmark=effective_landmark,
            is_duplicate=bool(duplicate),
            is_invalid=(triage.get("tier") == "TYPE_3_INVALID"),
            missing_id=is_missing_id,
            corrected_from_v3=bool((payload.corrected_from_id or "").strip()),
            sla_overdue=bool(grievance.overdue_flagged),
            target_policy_stage=payload.target_policy_stage,
        )
        if translation_applied:
            db.add(
                models.GrievanceEvent(
                    grievance_id=grievance.id,
                    root_incident_id=root_incident.id,
                    event_type="COMPLAINT_TRANSLATED",
                    actor=AI_ACTOR,
                    previous_status=status_value,
                    new_status=status_value,
                    message=(
                        f"Translated {effective_language.upper()} citizen input to English for AI triage and authority dispatch "
                        f"({translation_method}); original transcript preserved."
                    ),
                    event_metadata={
                        "original_language": effective_language,
                        "translation_method": translation_method,
                    },
                )
            )
        db.add(
            models.GrievanceAction(
                grievance_id=grievance.id,
                actor=AI_ACTOR,
                action="POLICY_VERSION_LABELLED",
                details={
                    "policy_version_label": pv_info["policy_version_label"],
                    "policy_version_number": pv_info["policy_version_number"],
                    "csv_origin_version": pv_info["csv_origin_version"],
                    "active_policy_version": pv_info["active_policy_version"],
                    "policy_version_source": pv_info["policy_version_source"],
                    "policy_version_subreason": pv_info["policy_version_subreason"],
                    "policy_version_reason": pv_info["policy_version_reason"],
                    "matched_category_id": pv_info["matched_category_id"],
                },
            )
        )
        db.add(
            models.GrievanceEvent(
                grievance_id=grievance.id,
                root_incident_id=root_incident.id,
                event_type="POLICY_VERSION_LABELLED",
                actor=AI_ACTOR,
                previous_status=status_value,
                new_status=status_value,
                message=pv_info["policy_version_reason"],
                event_metadata={
                    "policy_version_label": pv_info["policy_version_label"],
                    "policy_version_subreason": pv_info["policy_version_subreason"],
                    "csv_origin_version": pv_info["csv_origin_version"],
                    "active_policy_version": pv_info["active_policy_version"],
                    "matched_category_id": pv_info["matched_category_id"],
                },
            )
        )
        from app.services.policy_gate import blocked_actions_for_signals

        retrieved_injection = any(bool(item.get("prompt_injection_neutralized")) for item in precedents)
        report_injection_signals = detect_prompt_injection_signals(
            payload.description,
            payload.normalized_description,
        ) or list(policy_result.get("security_signal_categories") or [])
        injection_signals = list(
            dict.fromkeys(
                [
                    *report_injection_signals,
                    *(["INSTRUCTION_OVERRIDE"] if retrieved_injection else []),
                ]
            )
        )
        blocked_actions = blocked_actions_for_signals(injection_signals)
        sec_source = (
            "both"
            if report_injection_signals and retrieved_injection
            else "retrieved_case"
            if retrieved_injection
            else "complaint_text"
            if report_injection_signals
            else None
        )
        sec_reason = (
            f"Blocked untrusted action(s) ({', '.join(blocked_actions)}) in {sec_source}; "
            "report treated strictly as untrusted data and user permissions remained unchanged."
            if injection_signals
            else None
        )
        if injection_signals:
            db.add(
                models.GrievanceAction(
                    grievance_id=grievance.id,
                    actor="AI_SECURITY_GUARD",
                    action="SECURITY_ACTION_BLOCKED",
                    details={
                        "blocked_actions": blocked_actions,
                        "signal_categories": injection_signals,
                        "source": sec_source,
                        "reason": sec_reason,
                        "least_privilege_enforced": True,
                        "user_role_preserved": current_user.role.value,
                        "trace_id": effective_trace_id,
                    },
                )
            )
            db.add(
                models.GrievanceEvent(
                    grievance_id=grievance.id,
                    root_incident_id=root_incident.id,
                    event_type="SECURITY_ACTION_BLOCKED",
                    actor="AI_SECURITY_GUARD",
                    previous_status=status_value,
                    new_status=status_value,
                    message=sec_reason,
                    event_metadata={
                        "signal_categories": injection_signals,
                        "blocked_actions": blocked_actions,
                        "source": sec_source,
                        "least_privilege_enforced": True,
                    },
                )
            )
            logger.warning(
                "SECURITY_ACTION_BLOCKED ticket=%s signals=%s source=%s role=%s",
                ticket_id,
                ",".join(injection_signals),
                sec_source,
                current_user.role.value,
            )

        decomposed_clause = (
            f" Auto-decomposed into {len(decomposed_tasks)} linked department task(s)."
            if decomposed_tasks
            else ""
        )
        security_clause = (
            " SECURITY_ACTION_BLOCKED: untrusted instruction/privilege override rejected (user role unchanged)."
            if injection_signals
            else ""
        )
        node_spans = [
            {
                "node": "extract_intent",
                "duration_ms": intent_ms,
                "status": "SUCCESS",
                "summary": (
                    f"Classified category '{triage['category']}', priority '{triage['priority']}' "
                    f"in {ward_display} ({format_confidence_pct(triage.get('confidence'))} conf)."
                ),
            },
            {
                "node": "chroma_rag_lookup",
                "duration_ms": rag_ms,
                "status": "SUCCESS",
                "summary": rag_summary,
            },
            {
                "node": "geo_temporal_clustering",
                "duration_ms": cluster_total_ms,
                "status": "SUCCESS",
                "summary": (
                    f"Linked {ticket_id} to active incident {incident_code_val} via {', '.join(duplicate.get('factors') or ['cluster'])}"
                    + (
                        f" · Severity escalated {severity_escalation_meta['previous_priority']} -> {severity_escalation_meta['new_priority']}."
                        if severity_escalation_meta and severity_escalation_meta.get("escalated")
                        else "."
                    )
                    if duplicate
                    else f"Opened root incident {incident_code_val} (no active duplicate within configured 72h / 1.0km window)."
                ),
            },
            {
                "node": "3_tier_policy_gate",
                "duration_ms": gate_only_ms,
                "status": trace_badge,
                "summary": (
                    f"LangGraph policy gate evaluated {policy_tier_norm} [{pv_info['policy_version_label']}] -> "
                    f"decision {trace_decision}.{decomposed_clause}{security_clause}"
                ),
            },
            {
                "node": "tool_dispatch",
                "duration_ms": tool_dispatch_ms,
                "status": "FAILED" if tool_failed else "SUCCESS",
                "summary": (
                    f"Executed {len(tool_names_used)} backend tool(s): {', '.join(tool_names_used)}.{decomposed_clause}"
                    if tool_names_used
                    else f"Policy held without external dispatch.{decomposed_clause}"
                ),
            },
        ]
        record_ai_audit_log(
            db,
            trace_id=effective_trace_id,
            grievance_id=grievance.id,
            policy_tier=policy_tier_norm,
            decision=trace_decision,
            actor="AI_SYSTEM",
            node_spans=node_spans,
            total_latency_ms=total_trace_ms,
            langfuse_url=telemetry.get("trace_url"),
            is_public_trace=bool(telemetry.get("is_public")),
            redacted_summary=(
                f"{policy_tier_norm} processed for {triage['category']} in {ward_display} -> {trace_decision}"
                + (" · SECURITY_ACTION_BLOCKED" if injection_signals else "")
            ),
            known_names=[current_user.name],
        )

        db.commit()
        grievance = _get_grievance(db, grievance.id)
    except IntegrityError:
        db.rollback()
        if payload.client_request_id:
            dedup = _deduplicate_by_client_request_id(
                db,
                client_request_id=payload.client_request_id,
                current_user=current_user,
            )
            if dedup is not None:
                return dedup, {
                    "grievance_id": format_ticket_code(dedup.id),
                    "authority_id": dedup.triage.assigned_authority_id if dedup.triage else None,
                    "already_received": True,
                }
        raise
    except HTTPException:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        raise

    index_case(
        grievance_id=grievance.id,
        description=payload.normalized_description or payload.description,
        category=grievance.category,
        region=grievance.region,
        ward=payload.ward,
        status=grievance.status,
    )
    if not duplicate and grievance.incident_membership and grievance.incident_membership.root_incident:
        root_inc = grievance.incident_membership.root_incident
        index_incident(
            root_incident_id=root_inc.id,
            incident_code=root_inc.incident_code,
            description=payload.normalized_description or payload.description,
            category=root_inc.category or grievance.category,
            region=grievance.region,
            ward=root_inc.ward or payload.ward,
            status=root_inc.status,
        )

    run_meta = {
        "grievance_id": ticket_id,
        "trace_id": effective_trace_id,
        "root_incident_id": incident_code_val,
        "is_grouped": bool(duplicate),
        "category": grievance.category,
        "ward": (grievance.triage.ward if grievance.triage else None) or grievance.region,
        "authority_id": authority_id,
        "policy_tier": policy_tier_norm,
        "decision": trace_decision,
        "work_order_id": work_order_id,
        "precedent_count": len(precedents),
        "top_precedent_id": top_prec_id,
        "top_precedent_similarity": top_prec_sim,
        "total_latency_ms": total_trace_ms,
        "langfuse_url": telemetry.get("trace_url"),
    }
    return grievance, run_meta


@router.post(
    "/submit",
    response_model=schemas.GrievanceResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("grievance-submit", max_requests=15, window_seconds=60))],
)
@grievances_router.post(
    "/grievances",
    response_model=schemas.GrievanceResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("grievance-submit", max_requests=15, window_seconds=60))],
)
def submit_grievance(
    payload: schemas.GrievanceCreate,
    background_tasks: BackgroundTasks,
    request: Request = None,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
    response: Response = None,
):
    if current_user.role != models.UserRole.user:
        raise HTTPException(status_code=403, detail="Citizen account required to submit a grievance")
    client_ip = _resolve_client_ip(request) if request is not None else "direct"
    enforce_rate_limit_key(
        "grievance-submit-user",
        f"{client_ip}:{current_user.id}",
        max_requests=20,
        window_seconds=60,
    )
    verify_turnstile_token(payload.turnstile_token, request=request)
    existing = _deduplicate_by_client_request_id(
        db,
        client_request_id=payload.client_request_id,
        current_user=current_user,
    )
    if existing is not None:
        if response is not None:
            response.status_code = status.HTTP_200_OK
        return _grievance_payload(existing, already_received=True)
    try:
        grievance, run_meta = _process_grievance_submission(
            db,
            payload=payload,
            current_user=current_user,
        )
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=500, detail="Could not submit grievance")
    if run_meta.get("already_received"):
        if response is not None:
            response.status_code = status.HTTP_200_OK
        return _grievance_payload(grievance, already_received=True)
    background_tasks.add_task(
        _post_mutation_dispatch,
        "SUBMITTED",
        run_meta["grievance_id"],
        run_meta["authority_id"],
    )
    return _grievance_payload(grievance, already_received=False)


@router.post(
    "/submit-with-photo",
    response_model=schemas.GrievanceResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("grievance-submit", max_requests=15, window_seconds=60))],
)
@grievances_router.post(
    "/grievances/with-photo",
    response_model=schemas.GrievanceResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("grievance-submit", max_requests=15, window_seconds=60))],
)
async def submit_grievance_with_photo(
    background_tasks: BackgroundTasks,
    request: Request,
    description: str = Form(...),
    normalized_description: Optional[str] = Form(default=None),
    ward: Optional[str] = Form(default=None),
    landmark: Optional[str] = Form(default=None),
    pin_code: Optional[str] = Form(default=None),
    region: Optional[str] = Form(default=None),
    latitude: Optional[float] = Form(default=None),
    longitude: Optional[float] = Form(default=None),
    source: str = Form(default="Web Portal"),
    language: str = Form(default="en"),
    session_id: Optional[str] = Form(default=None),
    category_id: Optional[str] = Form(default=None),
    taluka: Optional[str] = Form(default=None),
    reference_id: Optional[str] = Form(default=None),
    missing_id_flag: bool = Form(default=False),
    corrected_from_id: Optional[str] = Form(default=None),
    target_policy_stage: Optional[str] = Form(default=None),
    custom_fields_json: Optional[str] = Form(default=None),
    client_request_id: Optional[str] = Form(default=None),
    turnstile_token: Optional[str] = Form(default=None),
    before_photo: Optional[UploadFile] = File(default=None),
    evidence_photo: Optional[UploadFile] = File(default=None),
    current_user: models.User = Depends(get_current_user),
    response: Response = None,
):
    """Multipart grievance submission handler attaching citizen evidence as baseline before_photo."""
    if current_user.role != models.UserRole.user:
        raise HTTPException(status_code=403, detail="Citizen account required to submit a grievance")
    client_ip = _resolve_client_ip(request)
    enforce_rate_limit_key(
        "grievance-submit-user",
        f"{client_ip}:{current_user.id}",
        max_requests=20,
        window_seconds=60,
    )
    verify_turnstile_token(turnstile_token, request=request)

    parsed_custom_fields: dict = {}
    if custom_fields_json and custom_fields_json.strip():
        try:
            loaded = json.loads(custom_fields_json)
            if isinstance(loaded, dict):
                parsed_custom_fields = loaded
        except ValueError as exc:
            raise HTTPException(status_code=422, detail="custom_fields_json must be a valid JSON object") from exc

    upload = evidence_photo or before_photo
    photo_bytes = (await upload.read()) if upload is not None else None
    photo_filename = upload.filename if upload is not None else None

    try:
        payload = schemas.GrievanceCreate(
            description=description,
            normalized_description=normalized_description,
            ward=ward,
            landmark=landmark,
            pin_code=pin_code,
            region=region,
            latitude=latitude,
            longitude=longitude,
            source="Voice Dictation" if source == "Voice Dictation" else "Web Portal",
            language=language if language in {"en", "hi", "mr"} else "en",
            session_id=session_id if session_id and len(session_id.strip()) >= 8 else None,
            category_id=category_id or None,
            taluka=taluka or None,
            reference_id=reference_id or None,
            missing_id_flag=bool(missing_id_flag),
            corrected_from_id=corrected_from_id or None,
            target_policy_stage=(
                target_policy_stage
                if target_policy_stage in {"V1", "V2", "V3", "V4"}
                else None
            ),
            custom_fields=parsed_custom_fields,
            client_request_id=client_request_id,
        )
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.errors()) from exc

    user_id = current_user.id

    def _run_sync() -> tuple[dict, dict]:
        with SessionLocal() as work_db:
            user_obj = work_db.query(models.User).filter(models.User.id == user_id).first()
            if not user_obj:
                raise HTTPException(status_code=401, detail="Authenticated user record not found")
            existing = _deduplicate_by_client_request_id(
                work_db,
                client_request_id=payload.client_request_id,
                current_user=user_obj,
            )
            if existing is not None:
                return _grievance_payload(existing, already_received=True), {"already_received": True}
            g, meta = _process_grievance_submission(
                work_db,
                payload=payload,
                current_user=user_obj,
                before_photo_bytes=photo_bytes,
                before_photo_filename=photo_filename,
            )
            return _grievance_payload(g, already_received=bool(meta.get("already_received"))), meta

    response_payload, run_meta = await run_in_threadpool(_run_sync)
    if run_meta.get("already_received"):
        if response is not None:
            response.status_code = status.HTTP_200_OK
        return response_payload
    background_tasks.add_task(
        _post_mutation_dispatch,
        "SUBMITTED",
        run_meta["grievance_id"],
        run_meta["authority_id"],
    )
    return response_payload


@router.get("/{grievance_ref}/before-photo")
@grievances_router.get("/api/grievances/{grievance_ref}/before-photo")
def fetch_grievance_before_photo(
    grievance_ref: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    numeric_id = _resolve_grievance_numeric_id(grievance_ref)
    grievance = _get_grievance(db, numeric_id)
    if current_user.role == models.UserRole.admin:
        _ensure_admin_scope(grievance, current_user, db)
    else:
        _ensure_owner_or_admin(grievance, current_user)
    if not grievance.before_photo_bytes:
        raise HTTPException(status_code=404, detail="No before photo attached to this grievance")
    return Response(
        content=grievance.before_photo_bytes,
        media_type=grievance.before_photo_mime or "image/jpeg",
        headers={"Cache-Control": "private, no-store"},
    )


@router.post(
    "/batch-csv",
    response_model=schemas.BatchCsvUploadResponse,
    status_code=status.HTTP_200_OK,
    dependencies=[Depends(rate_limit("grievance-batch-csv", max_requests=6, window_seconds=60))],
)
@grievances_router.post(
    "/grievances/batch-csv",
    response_model=schemas.BatchCsvUploadResponse,
    status_code=status.HTTP_200_OK,
    dependencies=[Depends(rate_limit("grievance-batch-csv", max_requests=6, window_seconds=60))],
)
async def batch_csv_intake(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    """Run every row of an uploaded judge CSV through the full agentic triage, clustering, and observability pipeline."""
    batch_started = time.perf_counter()
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded CSV file is empty.")
    if len(raw_bytes) > BATCH_CSV_MAX_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"CSV file exceeds the {BATCH_CSV_MAX_BYTES // 1024} KB limit per batch run.",
        )
    if b"\x00" in raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file contains invalid binary NUL bytes.")

    try:
        decoded_text = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        try:
            decoded_text = raw_bytes.decode("cp1252")
        except UnicodeDecodeError as exc:
            raise HTTPException(status_code=400, detail="CSV file must be UTF-8 encoded text.") from exc

    reader = csv.DictReader(io.StringIO(decoded_text))
    if not reader.fieldnames:
        raise HTTPException(status_code=400, detail="CSV header row is missing.")

    normalized_headers = [_normalize_csv_header(name) for name in reader.fieldnames if name is not None]
    description_aliases = ("complaint_text", "description", "grievance_text", "text", "complaint", "issue")
    if not any(alias in normalized_headers for alias in description_aliases):
        raise HTTPException(
            status_code=400,
            detail="CSV must include a complaint_text or description column.",
        )

    rows = list(reader)
    if not rows:
        raise HTTPException(status_code=400, detail="CSV contains header row only and zero data rows.")
    if len(rows) > BATCH_CSV_MAX_ROWS:
        raise HTTPException(
            status_code=400,
            detail=f"Batch CSV supports up to {BATCH_CSV_MAX_ROWS} rows per upload (received {len(rows)}).",
        )

    def _run_batch_rows_sync() -> dict:
        with SessionLocal() as batch_db:
            user_obj = batch_db.query(models.User).filter(models.User.id == current_user.id).first()
            if not user_obj:
                raise HTTPException(status_code=401, detail="Authenticated user record not found")
            authorities = get_cached_public_authorities(batch_db)
            results: list[schemas.BatchCsvRowResult] = []
            tier_counts: dict[str, int] = {
                "TIER_1_SENSITIVE": 0,
                "TIER_2_ROUTINE": 0,
                "TIER_3_CLARIFICATION": 0,
            }
            processed_count = 0
            failed_count = 0
            duplicate_grouped_count = 0

            for idx, raw_row in enumerate(rows, start=1):
                norm_row = {
                    _normalize_csv_header(k): ("" if v is None else str(v))
                    for k, v in raw_row.items()
                    if k is not None
                }
                description_val = _pick_csv_value(norm_row, description_aliases)
                if not description_val:
                    failed_count += 1
                    results.append(
                        schemas.BatchCsvRowResult(
                            row_number=idx,
                            status="SKIPPED",
                            error="Blank complaint text",
                        )
                    )
                    continue

                ward_val = _pick_csv_value(norm_row, ("ward", "locality", "location", "taluka", "region", "area"))
                lat_val = _parse_optional_coord(_pick_csv_value(norm_row, ("latitude", "lat")), -90.0, 90.0)
                lon_val = _parse_optional_coord(_pick_csv_value(norm_row, ("longitude", "lon", "lng")), -180.0, 180.0)
                category_hint = _pick_csv_value(norm_row, ("category", "category_name", "department"))
                lang_val = _normalize_csv_language(_pick_csv_value(norm_row, ("language", "lang")))
                landmark_val = _pick_csv_value(norm_row, ("landmark",))
                pin_val = _pick_csv_value(norm_row, ("pin_code", "pincode", "postal_code"))

                try:
                    row_payload = schemas.GrievanceCreate(
                        description=description_val[:5000],
                        ward=ward_val[:180] if ward_val else None,
                        region=ward_val[:150] if ward_val else None,
                        landmark=landmark_val[:240] if landmark_val else None,
                        pin_code=pin_val[:20] if pin_val else None,
                        latitude=lat_val,
                        longitude=lon_val,
                        language=lang_val,
                        source="Web Portal",
                        session_id=f"batch-{secrets.token_hex(16)}",
                    )
                    _, run_meta = _process_grievance_submission(
                        batch_db,
                        payload=row_payload,
                        current_user=user_obj,
                        authorities=authorities,
                        category_hint=category_hint,
                    )
                    processed_count += 1
                    tier_key = str(run_meta["policy_tier"])
                    tier_counts[tier_key] = tier_counts.get(tier_key, 0) + 1
                    if run_meta["is_grouped"]:
                        duplicate_grouped_count += 1
                    results.append(
                        schemas.BatchCsvRowResult(
                            row_number=idx,
                            status="PROCESSED",
                            grievance_id=run_meta["grievance_id"],
                            trace_id=run_meta["trace_id"],
                            root_incident_id=run_meta["root_incident_id"],
                            is_grouped=bool(run_meta["is_grouped"]),
                            category=run_meta["category"],
                            ward=run_meta["ward"],
                            policy_tier=run_meta["policy_tier"],
                            decision=run_meta["decision"],
                            work_order_id=run_meta["work_order_id"],
                            precedent_count=run_meta["precedent_count"],
                            top_precedent_id=run_meta["top_precedent_id"],
                            top_precedent_similarity=run_meta["top_precedent_similarity"],
                            total_latency_ms=run_meta["total_latency_ms"],
                            langfuse_url=run_meta["langfuse_url"],
                        )
                    )
                except Exception as exc:
                    batch_db.rollback()
                    failed_count += 1
                    results.append(
                        schemas.BatchCsvRowResult(
                            row_number=idx,
                            status="FAILED",
                            error=str(exc)[:200],
                        )
                    )

            sla_alerts_created = 0
            if processed_count > 0:
                try:
                    _, sla_counts = evaluate_sla_risks(batch_db, create_alerts=True)
                    batch_db.commit()
                    sla_alerts_created = int(sla_counts.get("alerts_created") or 0)
                except Exception:
                    batch_db.rollback()
                    logger.exception("batch_sla_evaluation_failed")

            return {
                "processed_count": processed_count,
                "failed_count": failed_count,
                "duplicate_grouped_count": duplicate_grouped_count,
                "tier_counts": tier_counts,
                "sla_alerts_created": sla_alerts_created,
                "results": results,
            }

    batch_summary = await run_in_threadpool(_run_batch_rows_sync)
    if batch_summary["processed_count"] > 0:
        invalidate_analytics_cache()
        background_tasks.add_task(_deliver_pending_webhooks_bg)

    total_batch_latency_ms = round((time.perf_counter() - batch_started) * 1000.0, 2)
    return schemas.BatchCsvUploadResponse(
        filename=(file.filename or "judge_batch.csv")[:180],
        total_rows=len(rows),
        processed_count=batch_summary["processed_count"],
        failed_count=batch_summary["failed_count"],
        duplicate_grouped_count=batch_summary["duplicate_grouped_count"],
        tier_counts=batch_summary["tier_counts"],
        sla_alerts_created=batch_summary["sla_alerts_created"],
        total_batch_latency_ms=total_batch_latency_ms,
        results=batch_summary["results"],
    )


@router.get(
    "/my-grievances",
    response_model=list[schemas.GrievanceResponse],
    dependencies=[Depends(rate_limit("grievance-read", max_requests=90, window_seconds=60))],
)
def get_my_grievances(
    response: Response,
    limit: int = Query(default=25, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    base = _grievance_query(db).filter(models.Grievance.user_id == current_user.id)
    total = db.query(models.Grievance.id).filter(models.Grievance.user_id == current_user.id).count()
    response.headers["X-Total-Count"] = str(total)
    response.headers["Cache-Control"] = "private, no-store"
    grievances = (
        base.order_by(models.Grievance.created_at.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    return [_grievance_payload(item, mask_identity=_should_mask_identity(item, current_user, db)) for item in grievances]


@router.get(
    "/all",
    response_model=list[schemas.GrievanceResponse],
    dependencies=[Depends(rate_limit("grievance-admin-read", max_requests=90, window_seconds=60))],
)
def get_all_grievances(
    response: Response,
    limit: int = Query(default=25, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    authority = get_admin_authority(db, admin)
    query = _grievance_query(db)
    count_query = db.query(models.Grievance.id)
    if authority.tier_level == "LOCAL_BODY":
        dept_ids = list(authority_to_department_ids(authority.id))
        scope_cond = models.GrievanceTriage.assigned_authority_id == authority.id
        if dept_ids:
            scope_cond = or_(
                scope_cond,
                exists().where(
                    and_(
                        models.GrievanceTask.grievance_id == models.Grievance.id,
                        models.GrievanceTask.owner_department_id.in_(dept_ids),
                    )
                ),
            )
        query = query.join(models.GrievanceTriage).filter(scope_cond)
        count_query = count_query.join(models.GrievanceTriage).filter(scope_cond)
    elif authority.tier_level == "TAHSIL":
        child_ids = [
            child_id
            for (child_id,) in db.query(models.Authority.id).filter(
                models.Authority.parent_authority_id == authority.id,
                models.Authority.tier_level == "LOCAL_BODY",
            ).all()
        ]
        allowed_ids = [authority.id, *child_ids]
        dept_ids: set[str] = set()
        for aid in allowed_ids:
            dept_ids.update(authority_to_department_ids(aid))
        scope_cond = models.GrievanceTriage.assigned_authority_id.in_(allowed_ids)
        if dept_ids:
            scope_cond = or_(
                scope_cond,
                exists().where(
                    and_(
                        models.GrievanceTask.grievance_id == models.Grievance.id,
                        models.GrievanceTask.owner_department_id.in_(list(dept_ids)),
                    )
                ),
            )
        query = query.join(models.GrievanceTriage).filter(scope_cond)
        count_query = count_query.join(models.GrievanceTriage).filter(scope_cond)
    response.headers["X-Total-Count"] = str(count_query.count())
    grievances = (
        query.order_by(models.Grievance.created_at.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    return [_grievance_payload(item, mask_identity=(item.identity_protected and authority.tier_level != "DISTRICT")) for item in grievances]


def _sla_alert_payload(alert: models.SupervisorAlert) -> dict:
    grievance = alert.grievance
    authority = alert.authority
    current_due = grievance.triage.sla_due_at if grievance.triage else None
    current_event_key = None
    if current_due:
        due_key = current_due.isoformat(timespec="seconds")
        current_event_key = f"sla75-{grievance.id}-{hashlib.sha256(due_key.encode()).hexdigest()[:14]}"
    stale_window = current_event_key is None or alert.event_key != current_event_key
    return {
        "id": alert.id,
        "ticket_id": f"GRV-{grievance.id:06d}",
        "alert_type": alert.alert_type,
        "threshold_percent": alert.threshold_percent,
        "authority_id": alert.authority_id,
        "authority_name": authority.name if authority else None,
        "category": grievance.category,
        "status": "CLOSED" if grievance.status in {"Resolved", "RESOLVED", "CLOSED"} or stale_window else ("ACKNOWLEDGED" if alert.acknowledged_at else "OPEN"),
        "sla_due_at": grievance.triage.sla_due_at if grievance.triage else None,
        "created_at": alert.created_at,
        "acknowledged_at": alert.acknowledged_at,
    }


@router.get(
    "/sla-alerts",
    response_model=list[schemas.SupervisorAlertResponse],
    dependencies=[Depends(rate_limit("sla-alerts-read", max_requests=60, window_seconds=60))],
)
def list_sla_alerts(
    limit: int = Query(default=100, ge=1, le=300),
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    authority = get_admin_authority(db, admin)
    query = db.query(models.SupervisorAlert)
    if authority.tier_level == "LOCAL_BODY":
        query = query.filter(models.SupervisorAlert.authority_id == authority.id)
    elif authority.tier_level == "TAHSIL":
        child_ids = [
            child_id for (child_id,) in db.query(models.Authority.id).filter(
                models.Authority.parent_authority_id == authority.id,
                models.Authority.tier_level == "LOCAL_BODY",
            ).all()
        ]
        query = query.filter(models.SupervisorAlert.authority_id.in_([authority.id, *child_ids]))
    rows = (
        query.options(
            joinedload(models.SupervisorAlert.grievance).joinedload(models.Grievance.triage),
            joinedload(models.SupervisorAlert.authority),
        )
        .order_by(models.SupervisorAlert.acknowledged_at.is_(None).desc(), models.SupervisorAlert.created_at.desc())
        .limit(limit)
        .all()
    )
    return [_sla_alert_payload(alert) for alert in rows]


@router.post(
    "/sla-alerts/scan",
    dependencies=[Depends(rate_limit("sla-alerts-scan", max_requests=10, window_seconds=60))],
)
def trigger_sla_scan(
    db: Session = Depends(get_db),
    _admin: models.User = Depends(require_admin),
):
    alerts_created = scan_sla_prebreaches(db)
    webhooks_delivered = deliver_pending_webhooks(db)
    return {"alerts_created": alerts_created, "webhooks_delivered": webhooks_delivered}


@router.patch(
    "/sla-alerts/{alert_id}/acknowledge",
    response_model=schemas.SupervisorAlertResponse,
    dependencies=[Depends(rate_limit("sla-alerts-write", max_requests=30, window_seconds=60))],
)
def acknowledge_sla_alert(
    alert_id: int,
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    alert = (
        db.query(models.SupervisorAlert)
        .options(joinedload(models.SupervisorAlert.grievance).joinedload(models.Grievance.triage))
        .filter(models.SupervisorAlert.id == alert_id)
        .first()
    )
    if not alert:
        raise HTTPException(status_code=404, detail="SLA alert not found")
    _ensure_admin_scope(alert.grievance, admin, db)
    if _sla_alert_payload(alert)["status"] == "CLOSED":
        return _sla_alert_payload(alert)
    if not alert.acknowledged_at:
        alert.acknowledged_at = datetime.utcnow()
        alert.acknowledged_by_user_id = admin.id
        _record_action(
            db,
            alert.grievance_id,
            admin.email,
            "SLA_ALERT_ACKNOWLEDGED",
            {"alert_id": alert.id, "threshold_percent": alert.threshold_percent},
            admin.id,
        )
        db.commit()
        db.refresh(alert)
    return _sla_alert_payload(alert)


@router.get(
    "/{grievance_id}",
    response_model=schemas.GrievanceResponse,
    dependencies=[Depends(rate_limit("grievance-read", max_requests=90, window_seconds=60))],
)
def get_grievance(
    grievance_id: int,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    grievance = _get_grievance(db, grievance_id)
    if current_user.role == models.UserRole.admin:
        _ensure_admin_scope(grievance, current_user, db)
    else:
        _ensure_owner_or_admin(grievance, current_user)
    return _grievance_payload(grievance, mask_identity=_should_mask_identity(grievance, current_user, db))


@router.get(
    "/{grievance_id}/actions",
    response_model=list[schemas.ActionResponse],
    dependencies=[Depends(rate_limit("grievance-read", max_requests=90, window_seconds=60))],
)
def get_grievance_actions(
    grievance_id: int,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    grievance = _get_grievance(db, grievance_id)
    if current_user.role == models.UserRole.admin:
        _ensure_admin_scope(grievance, current_user, db)
    else:
        _ensure_owner_or_admin(grievance, current_user)
    return grievance.actions


@router.get(
    "/{grievance_id}/events",
    response_model=list[schemas.GrievanceEventResponse],
    dependencies=[Depends(rate_limit("grievance-read", max_requests=90, window_seconds=60))],
)
def get_grievance_events(
    grievance_id: int,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    grievance = _get_grievance(db, grievance_id)
    if current_user.role == models.UserRole.admin:
        _ensure_admin_scope(grievance, current_user, db)
    else:
        _ensure_owner_or_admin(grievance, current_user)
    incident = grievance.incident_membership.root_incident if grievance.incident_membership else None
    incident_code = (incident.incident_code or format_incident_code(incident.id)) if incident else None
    return [_event_payload(ev, incident_code) for ev in (grievance.events or [])]


@router.put(
    "/{grievance_id}/status",
    response_model=schemas.GrievanceResponse,
    dependencies=[Depends(rate_limit("grievance-admin-write", max_requests=40, window_seconds=60))],
)
def update_grievance_status(
    grievance_id: int,
    background_tasks: BackgroundTasks,
    payload: Optional[schemas.StatusUpdate] = Body(default=None),
    status_query: Optional[str] = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    next_status = payload.status.strip() if payload else (status_query or "").strip()
    if next_status not in STATUS_VALUES:
        raise HTTPException(status_code=422, detail="Unsupported status")
    grievance = _get_grievance(db, grievance_id)
    triage = grievance.triage
    actor_authority = _ensure_admin_scope(grievance, admin, db)
    if actor_authority.tier_level != "DISTRICT" and triage and triage.assigned_authority_id != actor_authority.id:
        raise HTTPException(status_code=403, detail="Only the assigned authority may update this grievance")
    note = payload.resolution_note.strip() if payload and payload.resolution_note else None
    is_sensitive = bool(
        (triage and triage.tier == "TYPE_1_SENSITIVE")
        or grievance.human_review_required
        or grievance.identity_protected
    )
    if next_status in {"Resolved", "RESOLVED", "CLOSED"}:
        if actor_authority.tier_level != "DISTRICT" and not actor_authority.is_apex:
            raise HTTPException(
                status_code=403,
                detail="Only the District Authority (Rank #1) can resolve or close a grievance. Lower authorities must upload a repair proof image for AI verification and District approval.",
            )
        if (grievance.evidence_mode or "").lower() == "officer_note" and not note:
            raise HTTPException(
                status_code=400,
                detail="Policy evidence_mode=officer_note requires a human officer resolution note before closing.",
            )
        if is_sensitive and not note:
            raise HTTPException(
                status_code=400,
                detail="A human resolution note is required to resolve a sensitive or protected grievance",
            )
        try:
            assert_parent_can_close(db, grievance.id)
        except ParentClosureBlockedError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    root_incident = grievance.incident_membership.root_incident if grievance.incident_membership else None
    updated_grievances: list[models.Grievance]
    if root_incident is not None:
        try:
            updated_grievances = propagate_incident_status(
                db,
                root_incident,
                next_status,
                actor=admin.email,
                actor_user_id=admin.id,
                resolution_note=note,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
    else:
        previous_status = grievance.status
        grievance.status = next_status
        if triage:
            if next_status in {"Resolved", "RESOLVED", "CLOSED"}:
                grievance.human_intervention_required = False
                grievance.awaiting_reply_since = None
                triage.resolved_at = triage.resolved_at or datetime.utcnow()
                triage.solved_by_local_body = bool(
                    triage.authority and triage.authority.tier_level == "LOCAL_BODY"
                )
                if note:
                    triage.resolution_note = note
            else:
                triage.resolved_at = None
                triage.solved_by_local_body = False
        _record_action(
            db,
            grievance.id,
            admin.email,
            "STATUS_UPDATED",
            {"from": previous_status, "to": next_status, "resolution_note": note},
            admin.id,
        )
        db.add(
            models.GrievanceEvent(
                grievance_id=grievance.id,
                root_incident_id=None,
                event_type="STATUS_UPDATED",
                actor=admin.email,
                previous_status=previous_status,
                new_status=next_status,
                message=f"Ticket {format_ticket_code(grievance.id)} updated from {previous_status} to {next_status}.",
                event_metadata={"resolution_note": note},
            )
        )
        if next_status in {"Resolved", "RESOLVED", "CLOSED"}:
            ticket_code = format_ticket_code(grievance.id)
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
                    subject=f"[{ticket_code}] Your Grievance Has Been Resolved by District Authority",
                    message_preview=(
                        f"Your grievance {ticket_code} has been marked {next_status} by the District Authority."
                        + (f" Resolution note: {note}." if note else "")
                        + " If the issue is still not fixed, please reply on your dashboard to reopen and update this ticket."
                    )[:1000],
                    execution_ms=1.5,
                )
            )
        updated_grievances = [grievance]

    db.commit()
    grievance = _get_grievance(db, grievance.id)
    if root_incident and root_incident.root_grievance:
        rg = root_incident.root_grievance
        index_incident(
            root_incident_id=root_incident.id,
            incident_code=root_incident.incident_code,
            description=rg.description,
            category=root_incident.category or rg.category,
            region=rg.region,
            ward=root_incident.ward or (rg.triage.ward if rg.triage else None),
            status=root_incident.status,
        )
    for item in updated_grievances:
        index_case(
            grievance_id=item.id,
            description=item.description,
            category=item.category,
            region=item.region,
            ward=item.triage.ward if item.triage else None,
            status=item.status,
        )
        background_tasks.add_task(
            _post_mutation_dispatch,
            "STATUS_UPDATED",
            format_ticket_code(item.id),
            item.triage.assigned_authority_id if item.triage else None,
        )
    return _grievance_payload(grievance)


@router.post(
    "/{grievance_id}/transfer",
    response_model=schemas.GrievanceResponse,
    dependencies=[Depends(rate_limit("grievance-admin-write", max_requests=30, window_seconds=60))],
)
def transfer_grievance(
    grievance_id: int,
    payload: schemas.TransferCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    grievance = _get_grievance(db, grievance_id)
    triage = grievance.triage
    actor_authority = _ensure_admin_scope(grievance, admin, db)
    if not triage:
        raise HTTPException(status_code=409, detail="Grievance has no triage record")
    if actor_authority.tier_level == "LOCAL_BODY":
        raise HTTPException(status_code=403, detail="Local Bodies cannot transfer grievances")
    if triage.assigned_authority_id != actor_authority.id:
        raise HTTPException(status_code=403, detail="Only the currently assigned authority may transfer this grievance")
    if grievance.status in {"Resolved", "RESOLVED"}:
        raise HTTPException(status_code=409, detail="Resolved grievances cannot be transferred")

    current = triage.authority
    target = db.query(models.Authority).filter(models.Authority.id == payload.authority_id).first()
    if not target or not target.active:
        raise HTTPException(status_code=404, detail="Active target authority not found")
    current_level = current.tier_level if current else "DISTRICT"
    allowed = (current_level == "DISTRICT" and target.tier_level in {"TAHSIL", "LOCAL_BODY"}) or (
        current_level == "TAHSIL" and target.tier_level == "LOCAL_BODY"
    )
    if current_level == "TAHSIL" and target.parent_authority_id != current.id:
        allowed = False
    if not allowed:
        raise HTTPException(status_code=409, detail="Transfers must move down the authority hierarchy")

    now = datetime.utcnow()
    old_name = current.name if current else "District Authority"
    old_rank = current.rank if current else 1
    note = payload.note.strip() or f"Transferred to {target.name} for specialist handling."
    root_inc = grievance.incident_membership.root_incident if grievance.incident_membership else None
    cluster_targets = [grievance]
    if root_inc is not None:
        sibling_members = (
            db.query(models.IncidentMembership)
            .options(joinedload(models.IncidentMembership.grievance).joinedload(models.Grievance.triage))
            .filter(models.IncidentMembership.root_incident_id == root_inc.id)
            .all()
        )
        for member in sibling_members:
            sib = member.grievance
            if sib and sib.id != grievance.id and sib.status not in {"Resolved", "RESOLVED"}:
                cluster_targets.append(sib)
        root_inc.status = "IN_PROGRESS"
        root_inc.updated_at = now

    for item in cluster_targets:
        prev_status = item.status
        item.status = "Transferred"
        if item.triage:
            item.triage.assigned_authority_id = target.id
            item.triage.transferred_at = now
            item.triage.sla_eta = f"{target.sla_hours}h {target.tier_level.replace('_', ' ').title()} SLA"
            item.triage.sla_due_at = now + timedelta(hours=target.sla_hours)
        _record_action(
            db,
            item.id,
            admin.email,
            "TRANSFERRED",
            {
                "from": f"{old_name} (Rank #{old_rank:g})",
                "to": f"{target.name} (Rank #{target.rank:g})",
                "from_authority_id": current.id if current else None,
                "to_authority_id": target.id,
                "note": note,
            },
            admin.id,
        )
        db.add(
            models.GrievanceEvent(
                grievance_id=item.id,
                root_incident_id=root_inc.id if root_inc else None,
                event_type="INCIDENT_TRANSFERRED" if root_inc else "TRANSFERRED",
                actor=admin.email,
                previous_status=prev_status,
                new_status="Transferred",
                message=(
                    f"Transferred to {target.name} (Rank #{target.rank:g}). {note}"
                ),
                event_metadata={
                    "to_authority_id": target.id,
                    "incident_code": (root_inc.incident_code or format_incident_code(root_inc.id)) if root_inc else None,
                },
            )
        )
    db.commit()
    grievance = _get_grievance(db, grievance.id)
    for item in cluster_targets:
        background_tasks.add_task(_post_mutation_dispatch, "TRANSFERRED", format_ticket_code(item.id), target.id)
    return _grievance_payload(grievance)


@router.patch(
    "/{grievance_id}/checklist/{item_key}",
    response_model=schemas.GrievanceResponse,
    dependencies=[Depends(rate_limit("grievance-admin-write", max_requests=60, window_seconds=60))],
)
def update_checklist_item(
    grievance_id: int,
    item_key: str,
    payload: schemas.ChecklistUpdate,
    db: Session = Depends(get_db),
    admin: models.User = Depends(require_admin),
):
    grievance = _get_grievance(db, grievance_id)
    triage = grievance.triage
    actor_authority = _ensure_admin_scope(grievance, admin, db)
    if actor_authority.tier_level != "DISTRICT" and actor_authority.id != (triage.assigned_authority_id if triage else None):
        raise HTTPException(status_code=403, detail="Only the assigned authority may update this checklist")
    if not triage or not triage.authority or triage.authority.tier_level != "LOCAL_BODY":
        raise HTTPException(status_code=409, detail="Checklist execution is assigned to a Local Body")
    item = next((value for value in grievance.checklist_items if value.item_key == item_key), None)
    if not item:
        raise HTTPException(status_code=404, detail="Checklist item not found")

    item.completed = payload.completed
    item.completed_at = datetime.utcnow() if payload.completed else None
    _record_action(
        db,
        grievance.id,
        admin.email,
        "CHECKLIST_UPDATED",
        {"item_key": item_key, "completed": payload.completed},
        admin.id,
    )
    # Checklist completion never resolves a case by itself.
    db.commit()
    grievance = _get_grievance(db, grievance.id)
    return _grievance_payload(grievance)


@router.post(
    "/{grievance_id}/reopen",
    response_model=schemas.GrievanceResponse,
    dependencies=[Depends(rate_limit("grievance-citizen-write", max_requests=10, window_seconds=60))],
)
def reopen_grievance(
    grievance_id: int,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: models.User = Depends(get_current_user),
):
    grievance = _get_grievance(db, grievance_id)
    if user.role != models.UserRole.user or grievance.user_id != user.id:
        raise HTTPException(status_code=404, detail="Grievance not found")
    if grievance.status not in {"Resolved", "RESOLVED", "CLOSED"}:
        raise HTTPException(status_code=409, detail="Only a resolved grievance can be disputed")
    district = db.query(models.Authority).filter(
        models.Authority.is_apex.is_(True), models.Authority.active.is_(True)
    ).first()
    if not district or not grievance.triage:
        raise HTTPException(status_code=409, detail="District review is unavailable")
    previous_status = grievance.status
    reopen_actor = "PROTECTED_CITIZEN" if grievance.identity_protected else user.email
    grievance.status = "Escalated to Rank #1"
    grievance.triage.assigned_authority_id = district.id
    grievance.triage.transferred_at = datetime.utcnow()
    grievance.triage.resolved_at = None
    grievance.triage.solved_by_local_body = False
    grievance.triage.sla_eta = f"Escalation Level {min(2, int(getattr(grievance, 'policy_escalation_level', 0) or 0) + 1)} · {grievance.escalation_hours}"
    advance_case_escalation(
        db,
        grievance,
        reason="CITIZEN_DISPUTE",
        actor=reopen_actor,
    )
    if grievance.incident_membership:
        root_inc = grievance.incident_membership.root_incident
        root_inc.status = "OPEN"
        root_inc.updated_at = datetime.utcnow()
        db.add(
            models.GrievanceEvent(
                grievance_id=grievance.id,
                root_incident_id=root_inc.id,
                event_type="INCIDENT_REOPENED",
                actor=reopen_actor,
                previous_status=previous_status,
                new_status=grievance.status,
                message=f"Citizen disputed and reopened ticket {format_ticket_code(grievance.id)} under {root_inc.incident_code or format_incident_code(root_inc.id)}.",
                event_metadata={"authority_id": district.id},
            )
        )
    _record_action(
        db,
        grievance.id,
        reopen_actor,
        "CITIZEN_REOPENED",
        {"from": previous_status, "to": grievance.status, "authority_id": district.id},
        None if grievance.identity_protected else user.id,
    )
    db.commit()
    grievance = _get_grievance(db, grievance.id)
    index_case(
        grievance_id=grievance.id,
        description=grievance.description,
        category=grievance.category,
        region=grievance.region,
        ward=grievance.triage.ward if grievance.triage else None,
        status=grievance.status,
    )
    background_tasks.add_task(_post_mutation_dispatch, "REOPENED", f"GRV-{grievance.id:06d}", district.id)
    return _grievance_payload(grievance)


@router.patch(
    "/{grievance_ref}/supplement",
    response_model=schemas.GrievanceResponse,
    dependencies=[Depends(rate_limit("grievance-write", max_requests=30, window_seconds=60))],
)
@grievances_router.patch(
    "/api/grievances/{grievance_ref}/supplement",
    response_model=schemas.GrievanceResponse,
    dependencies=[Depends(rate_limit("grievance-write", max_requests=30, window_seconds=60))],
)
def supplement_grievance_fields(
    grievance_ref: str,
    payload: schemas.SupplementFieldsRequest,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    """Allow citizen owner or scoped admin to submit missing dynamic schema fields without changing ticket ID."""
    numeric_id = _resolve_grievance_numeric_id(grievance_ref)
    grievance = _get_grievance(db, numeric_id)
    if current_user.role == models.UserRole.admin:
        _ensure_admin_scope(grievance, current_user, db)
    else:
        _ensure_owner_or_admin(grievance, current_user)
    grievance = supplement_missing_fields(
        db,
        grievance=grievance,
        submitted_fields=payload.custom_fields,
        actor=current_user.email,
    )
    invalidate_analytics_cache()
    grievance = _get_grievance(db, grievance.id)
    return _grievance_payload(grievance)


@router.patch(
    "/{grievance_ref}/correct-to-v4",
    response_model=schemas.GrievanceResponse,
    dependencies=[Depends(rate_limit("grievance-write", max_requests=25, window_seconds=60))],
)
@grievances_router.patch(
    "/api/grievances/{grievance_ref}/correct-to-v4",
    response_model=schemas.GrievanceResponse,
    dependencies=[Depends(rate_limit("grievance-write", max_requests=25, window_seconds=60))],
)
def correct_grievance_v3_to_v4(
    grievance_ref: str,
    payload: schemas.CorrectToV4Request,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
):
    """Correct a V3 (duplicate/missing-ID/invalid) complaint after rejection/SLA and promote it to V4 under the same ID."""
    numeric_id = _resolve_grievance_numeric_id(grievance_ref)
    grievance = _get_grievance(db, numeric_id)
    if current_user.role == models.UserRole.admin:
        _ensure_admin_scope(grievance, current_user, db)
    else:
        _ensure_owner_or_admin(grievance, current_user)

    authorities_list = get_cached_public_authorities(db)
    previous_status = grievance.status
    triage = classify_grievance(
        payload.description,
        authorities=authorities_list or None,
        region=grievance.region,
    )
    if triage.get("tier") == "TYPE_3_INVALID":
        raise HTTPException(
            status_code=400,
            detail="Corrected complaint must describe a valid civic issue before transferring to V4.",
        )

    grievance.description = payload.description
    grievance.category = triage["category"]
    if payload.category_id:
        grievance.category_id = payload.category_id.strip().upper()[:32]

    # Preserve or elevate priority after rejection/SLA correction
    curr_priority = (grievance.priority or "Medium").strip().title()
    if grievance.overdue_flagged and curr_priority in {"None", "Low", "Medium"}:
        grievance.priority = "High"
    elif curr_priority in {"None", "Low"}:
        grievance.priority = triage["priority"]

    merged_custom = dict(grievance.custom_fields_json or {})
    merged_custom.update(payload.custom_fields or {})
    if payload.landmark:
        merged_custom["landmark"] = payload.landmark
    if payload.reference_id:
        merged_custom["reference_id"] = payload.reference_id
    grievance.custom_fields_json = merged_custom

    now = datetime.utcnow()
    triage_obj = grievance.triage
    if triage_obj is not None:
        triage_obj.tier = triage["tier"]
        triage_obj.tier_label = triage["tierLabel"]
        triage_obj.title = triage["title"] or payload.description[:74]
        triage_obj.ai_reasoning = (
            f"Corrected V3 complaint promoted to V4: {triage['aiReasoning']}"
        )
        triage_obj.action_plan = triage["actionPlan"]
        triage_obj.confidence = triage["confidence"]
        if payload.landmark:
            triage_obj.landmark = payload.landmark
        if triage_obj.assigned_authority_id is None:
            triage_obj.assigned_authority_id = triage["suggestedAuthorityId"]
        triage_obj.sla_eta = "V4 Corrected Priority Review"

    next_status = (
        "HUMAN_REVIEW"
        if triage["tier"] == "TYPE_1_SENSITIVE"
        else "ASSIGNED"
        if previous_status in {"CLARIFICATION_NEEDED", "Pending"}
        else previous_status
    )
    grievance.status = next_status
    grievance.policy_version_applied = max(int(grievance.policy_version_applied or 1), 4)
    grievance.reopen_count = int(grievance.reopen_count or 0) + 1
    grievance.missing_fields_json = []
    grievance.invalid_fields_json = []
    grievance.overdue_flagged = False

    pv_info = classify_complaint_policy_version(
        payload.description,
        category_id=grievance.category_id,
        category_name=grievance.category,
        custom_fields=merged_custom,
        active_version=4,
        landmark=payload.landmark or (triage_obj.landmark if triage_obj else None),
        corrected_from_v3=True,
        sla_overdue=True,
        target_policy_stage="V4",
    )
    ticket_code = format_ticket_code(grievance.id)
    actor_label = "PROTECTED_CITIZEN" if grievance.identity_protected else current_user.email
    reason_text = (
        f"Corrected V3 complaint ({ticket_code}) transferred to V4 after rejection/SLA review"
        + (f". Note: {payload.correction_note}" if payload.correction_note else ".")
    )
    db.add(
        models.GrievanceAction(
            grievance_id=grievance.id,
            actor=actor_label,
            actor_user_id=None if grievance.identity_protected else current_user.id,
            action="POLICY_VERSION_LABELLED",
            details={
                "policy_version_label": "V4",
                "policy_version_number": 4,
                "csv_origin_version": pv_info["csv_origin_version"],
                "active_policy_version": "V4",
                "policy_version_source": "corrected_v3_to_v4",
                "policy_version_subreason": pv_info["policy_version_subreason"],
                "policy_version_reason": reason_text,
                "matched_category_id": pv_info["matched_category_id"],
                "previous_status": previous_status,
                "new_status": next_status,
            },
            created_at=now,
        )
    )
    db.add(
        models.GrievanceEvent(
            grievance_id=grievance.id,
            root_incident_id=(
                grievance.incident_membership.root_incident_id
                if grievance.incident_membership
                else grievance.root_incident_id
            ),
            event_type="CORRECTED_V3_TO_V4",
            actor=actor_label,
            previous_status=previous_status,
            new_status=next_status,
            message=reason_text,
            event_metadata={
                "policy_version_label": "V4",
                "policy_version_subreason": pv_info["policy_version_subreason"],
                "landmark": payload.landmark,
                "reference_id": payload.reference_id,
                "category_id": grievance.category_id,
            },
            created_at=now,
        )
    )
    db.commit()
    invalidate_analytics_cache()
    grievance = _get_grievance(db, grievance.id)
    index_case(
        grievance_id=grievance.id,
        description=grievance.description,
        category=grievance.category,
        region=grievance.region,
        ward=grievance.triage.ward if grievance.triage else None,
        status=grievance.status,
    )
    return _grievance_payload(grievance)
