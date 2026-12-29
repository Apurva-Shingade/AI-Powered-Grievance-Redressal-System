from __future__ import annotations

import asyncio
from datetime import datetime, timedelta
import csv
import hashlib
import hmac
import ipaddress
import json
import logging
import os
import secrets
import smtplib
import threading
import time
from email.message import EmailMessage
from typing import Any, Callable, Coroutine, Literal, Optional, TypeVar
from urllib.parse import urlparse

import httpx
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from app import config
from app.db import models
from app.db.connection import SessionLocal
from app.services.incident_service import (
    _norm,
    format_incident_code,
    format_ticket_code,
)
from app.services.observability_service import record_tool_execution


logger = logging.getLogger("lokvani.agent_tools")
_T = TypeVar("_T")

TOOL_STATES = {
    "OPEN",
    "ASSIGNED",
    "HUMAN_REVIEW",
    "IN_PROGRESS",
    "RESOLVED",
    "CLARIFICATION_NEEDED",
    "Pending",
    "Escalated to Rank #1",
    "Transferred",
    "AI Auto-Dispatched",
    "In Progress",
    "Resolved",
    "REOPENED_ESCALATED",
    "HUMAN_INTERVENTION_REQUIRED",
    "NEEDS_SENIOR_INTERVENTION",
}

_STATE_ALIAS_TO_INCIDENT = {
    "OPEN": "OPEN",
    "PENDING": "OPEN",
    "HUMAN_REVIEW": "ESCALATED",
    "HUMAN_INTERVENTION_REQUIRED": "ESCALATED",
    "NEEDS_SENIOR_INTERVENTION": "ESCALATED",
    "REOPENED_ESCALATED": "ESCALATED",
    "ESCALATED TO RANK #1": "ESCALATED",
    "ESCALATED_TO_RANK_#1": "ESCALATED",
    "CLARIFICATION_NEEDED": "OPEN",
    "ASSIGNED": "IN_PROGRESS",
    "AI AUTO-DISPATCHED": "IN_PROGRESS",
    "AI_AUTO-DISPATCHED": "IN_PROGRESS",
    "TRANSFERRED": "IN_PROGRESS",
    "IN_PROGRESS": "IN_PROGRESS",
    "IN PROGRESS": "IN_PROGRESS",
    "RESOLVED": "RESOLVED",
}

DEFAULT_DEPARTMENT_ASSIGNEES: list[dict[str, Any]] = [
    {
        "authority_id": "auth-district-collector",
        "department": "District Collectorate Apex",
        "category": "Critical Civic Escalation",
        "ward": "*",
        "officer_name": "IAS Rahul Deshmukh",
        "officer_role": "District Magistrate & Collector",
        "officer_email": "district.collector@nanded.gov.in",
        "officer_whatsapp": "+91-98000-00101",
    },
    {
        "authority_id": "auth-tahsil-nanded",
        "department": "Nanded Urban Tahsil Authority",
        "category": "Needs Manual Review",
        "ward": "*",
        "officer_name": "Snehal Jadhav",
        "officer_role": "Tahsildar & Town Nodal Officer",
        "officer_email": "tahsil.nanded@nanded.gov.in",
        "officer_whatsapp": "+91-98000-00201",
    },
    {
        "authority_id": "auth-health",
        "department": "District Civil Hospital Management",
        "category": "Health Services",
        "ward": "*",
        "officer_name": "Dr. Kavita Shinde",
        "officer_role": "Medical Superintendent",
        "officer_email": "hospital.body@nanded.gov.in",
        "officer_whatsapp": "+91-98000-00301",
    },
    {
        "authority_id": "auth-fire",
        "department": "Fire Brigade & Emergency Rescue",
        "category": "Fire & Electrical Hazard",
        "ward": "*",
        "officer_name": "Vikram Patwardhan",
        "officer_role": "Chief Fire Officer",
        "officer_email": "fire.body@nanded.gov.in",
        "officer_whatsapp": "+91-98000-00401",
    },
    {
        "authority_id": "auth-water",
        "department": "Water Supply & Drainage Board",
        "category": "Water Supply & Drainage",
        "ward": "*",
        "officer_name": "Er. Rajesh Kulkarni",
        "officer_role": "Executive Water Engineer",
        "officer_email": "water.body@nanded.gov.in",
        "officer_whatsapp": "+91-98000-00501",
    },
    {
        "authority_id": "auth-water",
        "department": "Water Supply & Drainage Board",
        "category": "Water Supply & Drainage",
        "ward": "Ward 4",
        "officer_name": "Er. Aniket Sawant",
        "officer_role": "Assistant Water Engineer · Ward 4",
        "officer_email": "water.ward4@nanded.gov.in",
        "officer_whatsapp": "+91-98000-00504",
    },
    {
        "authority_id": "auth-water",
        "department": "Water Supply & Drainage Board",
        "category": "Water Supply & Drainage",
        "ward": "Ward 5",
        "officer_name": "Er. Prachi Chavan",
        "officer_role": "Sub-Divisional Water Engineer · Ward 5",
        "officer_email": "water.ward5@nanded.gov.in",
        "officer_whatsapp": "+91-98000-00505",
    },
    {
        "authority_id": "auth-sanitation",
        "department": "Solid Waste & Sanitation Wing",
        "category": "Sanitation & Solid Waste",
        "ward": "*",
        "officer_name": "Nitin Gaikwad",
        "officer_role": "Chief Sanitary Inspector",
        "officer_email": "sanitation.body@nanded.gov.in",
        "officer_whatsapp": "+91-98000-00601",
    },
    {
        "authority_id": "auth-sanitation",
        "department": "Solid Waste & Sanitation Wing",
        "category": "Sanitation & Solid Waste",
        "ward": "Cidco Colony",
        "officer_name": "Smita Suryawanshi",
        "officer_role": "Zone Sanitary Inspector · Cidco",
        "officer_email": "sanitation.cidco@nanded.gov.in",
        "officer_whatsapp": "+91-98000-00609",
    },
    {
        "authority_id": "auth-pwd",
        "department": "PWD Roads & Bridges Division",
        "category": "Roads & Civil Patchwork",
        "ward": "*",
        "officer_name": "Er. Mahesh Deshpande",
        "officer_role": "Superintending Engineer (PWD)",
        "officer_email": "pwd.body@nanded.gov.in",
        "officer_whatsapp": "+91-98000-00701",
    },
    {
        "authority_id": "auth-msedcl",
        "department": "MSEDCL Electrical & Streetlight Grid",
        "category": "Streetlights & Grid Maintenance",
        "ward": "*",
        "officer_name": "Er. Rohini Joshi",
        "officer_role": "Divisional Electrical Engineer",
        "officer_email": "msedcl.body@nanded.gov.in",
        "officer_whatsapp": "+91-98000-00801",
    },
]


class UpdateGrievanceStateInput(BaseModel):
    grievance_id: int = Field(gt=0)
    new_status: str = Field(min_length=1, max_length=50)
    actor: str = Field(default="AI_SYSTEM", min_length=1, max_length=180)
    reason: str = Field(default="", max_length=1000)

    @field_validator("new_status")
    @classmethod
    def validate_status(cls, value: str) -> str:
        cleaned = value.strip()
        if cleaned not in TOOL_STATES:
            raise ValueError(f"Unsupported grievance status: {cleaned}")
        return cleaned


class AssignDepartmentInput(BaseModel):
    grievance_id: int = Field(gt=0)
    department: str = Field(min_length=1, max_length=220)
    ward: Optional[str] = Field(default=None, max_length=180)


class DispatchWebhookInput(BaseModel):
    event_type: str = Field(min_length=2, max_length=80)
    payload: dict[str, Any] = Field(default_factory=dict)


class SendNotificationInput(BaseModel):
    grievance_id: Optional[int] = Field(default=None, gt=0)
    recipient: str = Field(min_length=2, max_length=180)
    channel: Literal["EMAIL", "WHATSAPP"]
    message: str = Field(min_length=1, max_length=2000)

    @field_validator("channel", mode="before")
    @classmethod
    def normalize_channel(cls, value: str) -> str:
        cleaned = str(value or "").strip().upper()
        if cleaned not in {"EMAIL", "WHATSAPP"}:
            raise ValueError("channel must be EMAIL or WHATSAPP")
        return cleaned


class ToolExecutionReceipt(BaseModel):
    action_log_id: Optional[int] = None
    tool_name: str
    grievance_id: Optional[int] = None
    ticket_id: Optional[str] = None
    result_status: Literal["SUCCESS", "SIMULATED", "FAILED"]
    result_summary: str
    execution_ms: float
    actor: str
    trace_id: Optional[str] = None
    data: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


def _run_async_coro(coro_factory: Callable[[], Coroutine[Any, Any, _T]]) -> _T:
    """Execute an async coroutine safely whether invoked inside an active event loop or sync worker."""
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro_factory())

    box: dict[str, Any] = {}

    def _runner() -> None:
        try:
            box["result"] = asyncio.run(coro_factory())
        except BaseException as exc:
            box["error"] = exc

    worker = threading.Thread(target=_runner, daemon=True)
    worker.start()
    worker.join(timeout=15.0)
    if "error" in box:
        raise box["error"]
    if "result" not in box:
        raise TimeoutError("Timed out awaiting async tool execution")
    return box["result"]


def _validate_external_webhook_url(raw_url: str | None) -> tuple[bool, Optional[str], Optional[str]]:
    """Enforce SSRF protections: allow HTTPS (public hosts) or explicit local test loopback URLs."""
    value = (raw_url or "").strip()
    if not value:
        return False, None, "WEBHOOK_URL not configured"
    parsed = urlparse(value)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        return False, None, "Invalid webhook URL scheme or host"
    host = parsed.hostname.lower()
    is_loopback_name = host in {"localhost", "127.0.0.1", "::1"}
    try:
        ip_obj = ipaddress.ip_address(host)
        if ip_obj.is_link_local or ip_obj.is_multicast or ip_obj.is_unspecified:
            return False, None, f"Blocked restricted webhook target IP ({host})"
        if ip_obj.is_private and not ip_obj.is_loopback:
            return False, None, f"Blocked internal network webhook target ({host})"
    except ValueError:
        if host.endswith(".internal") or host == "metadata.google.internal":
            return False, None, f"Blocked internal hostname ({host})"
    if parsed.scheme != "https" and not is_loopback_name:
        return False, None, "External webhook URLs must use HTTPS"
    return True, value, None


def redact_webhook_url(raw_url: str | None) -> Optional[str]:
    cleaned = (raw_url or "").strip()
    if not cleaned:
        return None
    parsed = urlparse(cleaned)
    if not parsed.hostname:
        return None
    return f"{parsed.scheme}://{parsed.netloc}{parsed.path[:32]}"


_CATEGORY_SHEET_DEPT_TO_AUTH: dict[str, str] = {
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


def seed_department_assignees_if_empty(db: Session) -> int:
    """Seed `department_assignees` idempotently from bundled defaults + Category Master & Department Directory CSVs."""
    known_auths = {a.id for a in db.query(models.Authority.id).all()}
    existing_keys = {
        (row.department, row.ward)
        for row in db.query(models.DepartmentAssignee.department, models.DepartmentAssignee.ward).all()
    }
    inserted = 0

    def _add_entry(entry: dict[str, Any]) -> None:
        nonlocal inserted
        key = (entry["department"][:220], entry["ward"][:180])
        if key in existing_keys:
            return
        existing_keys.add(key)
        auth_id = entry["authority_id"] if entry["authority_id"] in known_auths else None
        db.add(
            models.DepartmentAssignee(
                authority_id=auth_id,
                department=key[0],
                category=(entry.get("category") or "")[:100] or None,
                ward=key[1],
                officer_name=entry["officer_name"][:160],
                officer_role=entry["officer_role"][:160],
                officer_email=entry["officer_email"][:180],
                officer_whatsapp=entry["officer_whatsapp"][:40],
                active=True,
            )
        )
        inserted += 1

    for entry in DEFAULT_DEPARTMENT_ASSIGNEES:
        _add_entry(entry)

    # Also ingest Department Directory + Category Master Sheet mappings if present
    dir_path = config.BACKEND_DIR / "data" / "department_directory.csv"
    cat_path = config.BACKEND_DIR / "data" / "grievance_category_master.csv"
    dept_contacts: dict[str, dict[str, str]] = {}
    if dir_path.exists():
        with dir_path.open("r", encoding="utf-8-sig", newline="") as handle:
            for row in csv.DictReader(handle):
                did = (row.get("department_id") or "").strip()
                dname = (row.get("department_name") or "").strip()
                email = (row.get("contact_email_demo") or "").strip()
                if did and dname:
                    dept_contacts[did] = {"department_name": dname, "email": email}
                    idx_num = "".join(ch for ch in did if ch.isdigit()).zfill(3)
                    _add_entry(
                        {
                            "authority_id": _CATEGORY_SHEET_DEPT_TO_AUTH.get(did),
                            "department": dname,
                            "category": (row.get("service_scope") or "").split(",")[0].strip() or dname,
                            "ward": "*",
                            "officer_name": f"{dname} - Duty Officer",
                            "officer_role": f"Nodal Duty Officer ({did})",
                            "officer_email": email or f"{did.lower()}@nanded.gov.in",
                            "officer_whatsapp": f"+91-98000-01{idx_num}",
                        }
                    )

    if cat_path.exists():
        with cat_path.open("r", encoding="utf-8-sig", newline="") as handle:
            for row in csv.DictReader(handle):
                did = (row.get("responsible_department_id") or "").strip()
                dname = (row.get("responsible_department") or "").strip()
                cname = (row.get("category") or "").strip()
                assignee = (row.get("default_assignee") or "").strip()
                if dname and cname:
                    contact = dept_contacts.get(did, {})
                    idx_num = "".join(ch for ch in did if ch.isdigit()).zfill(3)
                    _add_entry(
                        {
                            "authority_id": _CATEGORY_SHEET_DEPT_TO_AUTH.get(did),
                            "department": f"{dname} ({cname})" if (dname, "*") in existing_keys else dname,
                            "category": cname,
                            "ward": "*",
                            "officer_name": assignee or f"{dname} - Duty Officer",
                            "officer_role": f"Master Sheet Lead · {cname}",
                            "officer_email": contact.get("email") or f"{did.lower()}@nanded.gov.in",
                            "officer_whatsapp": f"+91-98000-01{idx_num}",
                        }
                    )

    if inserted:
        db.commit()
    return inserted


def _resolve_authority(
    db: Session,
    *,
    department: str,
    category: str | None = None,
    authority_id: str | None = None,
) -> Optional[models.Authority]:
    candidates = db.query(models.Authority).filter(models.Authority.active.is_(True)).all()
    if authority_id:
        match = next((a for a in candidates if a.id == authority_id), None)
        if match:
            return match
    dept_norm = _norm(department)
    if dept_norm:
        for attr in ("id", "name", "department"):
            match = next(
                (a for a in candidates if _norm(getattr(a, attr, "")) == dept_norm),
                None,
            )
            if match:
                return match
        match = next(
            (
                a
                for a in candidates
                if dept_norm in _norm(a.name) or dept_norm in _norm(a.department)
            ),
            None,
        )
        if match:
            return match
    cat_norm = _norm(category)
    if cat_norm:
        cat_match = next(
            (
                a
                for a in candidates
                if cat_norm in _norm(a.department) or cat_norm in _norm(a.name)
            ),
            None,
        )
        if cat_match:
            return cat_match
    return next((a for a in candidates if a.id == "auth-tahsil-nanded"), None) or (
        candidates[0] if candidates else None
    )


def resolve_department_assignee(
    db: Session,
    *,
    department: str,
    ward: Optional[str] = None,
    category: Optional[str] = None,
    authority_id: Optional[str] = None,
) -> dict[str, Any]:
    """Find best matching officer in `department_assignees` by (department/category, ward) or `*` fallback."""
    rows = (
        db.query(models.DepartmentAssignee)
        .filter(models.DepartmentAssignee.active.is_(True))
        .all()
    )
    if not rows:
        seed_department_assignees_if_empty(db)
        rows = (
            db.query(models.DepartmentAssignee)
            .filter(models.DepartmentAssignee.active.is_(True))
            .all()
        )

    dept_norm = _norm(department)
    ward_norm = _norm(ward)
    cat_norm = _norm(category)

    authority = _resolve_authority(
        db,
        department=department,
        category=category,
        authority_id=authority_id,
    )
    resolved_auth_id = authority.id if authority else authority_id

    dept_matches = [
        row
        for row in rows
        if (resolved_auth_id and row.authority_id == resolved_auth_id)
        or (dept_norm and (dept_norm == _norm(row.department) or dept_norm in _norm(row.department)))
        or (cat_norm and row.category and (cat_norm == _norm(row.category) or cat_norm in _norm(row.category)))
    ]

    if ward_norm:
        ward_exact = next((r for r in dept_matches if _norm(r.ward) == ward_norm), None)
        if ward_exact:
            return {
                "authority": authority,
                "authority_id": ward_exact.authority_id or resolved_auth_id,
                "department": ward_exact.department,
                "officer_name": ward_exact.officer_name,
                "officer_role": ward_exact.officer_role,
                "officer_email": ward_exact.officer_email,
                "officer_whatsapp": ward_exact.officer_whatsapp,
                "matched_ward": ward_exact.ward,
            }

    default_row = next((r for r in dept_matches if r.ward == "*"), None) or (
        dept_matches[0] if dept_matches else None
    )
    if default_row:
        return {
            "authority": authority,
            "authority_id": default_row.authority_id or resolved_auth_id,
            "department": default_row.department,
            "officer_name": default_row.officer_name,
            "officer_role": default_row.officer_role,
            "officer_email": default_row.officer_email,
            "officer_whatsapp": default_row.officer_whatsapp,
            "matched_ward": default_row.ward,
        }

    return {
        "authority": authority,
        "authority_id": authority.id if authority else resolved_auth_id,
        "department": authority.name if authority else department,
        "officer_name": authority.head_title if authority else "Municipal Duty Officer",
        "officer_role": authority.head_title if authority else "Assigned Nodal Officer",
        "officer_email": authority.contact_email if authority else "nodal.officer@nanded.gov.in",
        "officer_whatsapp": "+91-98000-00999",
        "matched_ward": "*",
    }


def _record_action_log(
    db: Session,
    *,
    grievance_id: Optional[int],
    tool_name: str,
    arguments: dict[str, Any],
    result_status: Literal["SUCCESS", "SIMULATED", "FAILED"],
    result_summary: str,
    execution_ms: float,
    actor: str,
    trace_id: Optional[str],
    telemetry_meta: Optional[dict[str, Any]] = None,
) -> models.AgentActionLog:
    row = models.AgentActionLog(
        grievance_id=grievance_id,
        tool_name=tool_name[:80],
        arguments_json=arguments,
        result_status=result_status[:30],
        result_summary=result_summary[:1000],
        execution_ms=round(max(0.0, float(execution_ms)), 2),
        actor=(actor or "AI_SYSTEM")[:180],
        trace_id=trace_id[:64] if trace_id else None,
    )
    db.add(row)
    db.flush()
    record_tool_execution(
        trace_id=trace_id,
        tool_name=tool_name,
        result_status=result_status,
        execution_ms=row.execution_ms,
        grievance_id=grievance_id,
        metadata=telemetry_meta,
    )
    return row


def update_grievance_state(
    grievance_id: int,
    new_status: str,
    actor: str = "AI_SYSTEM",
    reason: str = "",
    *,
    db: Optional[Session] = None,
    trace_id: Optional[str] = None,
    auto_commit: bool = True,
) -> dict[str, Any]:
    """Tool 1: Directly updates grievance status in PostgreSQL and appends to `grievance_events` + `agent_action_logs`."""
    started = time.perf_counter()
    validated = UpdateGrievanceStateInput(
        grievance_id=grievance_id,
        new_status=new_status,
        actor=actor,
        reason=reason,
    )
    owns_session = db is None
    session = db or SessionLocal()
    try:
        grievance = (
            session.query(models.Grievance)
            .options(
                joinedload(models.Grievance.triage).joinedload(models.GrievanceTriage.authority),
                joinedload(models.Grievance.incident_membership).joinedload(models.IncidentMembership.root_incident),
            )
            .filter(models.Grievance.id == validated.grievance_id)
            .first()
        )
        if not grievance:
            elapsed_ms = (time.perf_counter() - started) * 1000.0
            _record_action_log(
                session,
                grievance_id=None,
                tool_name="update_grievance_state",
                arguments=validated.model_dump(),
                result_status="FAILED",
                result_summary=f"Grievance {validated.grievance_id} not found.",
                execution_ms=elapsed_ms,
                actor=validated.actor,
                trace_id=trace_id,
            )
            if owns_session or auto_commit:
                session.commit()
            raise ValueError(f"Grievance {validated.grievance_id} not found")

        now = datetime.utcnow()
        if validated.new_status in {"RESOLVED", "Resolved"}:
            from app.services.task_orchestrator import assert_parent_can_close

            try:
                assert_parent_can_close(session, grievance.id)
            except ValueError as exc:
                elapsed_ms = (time.perf_counter() - started) * 1000.0
                _record_action_log(
                    session,
                    grievance_id=grievance.id,
                    tool_name="update_grievance_state",
                    arguments=validated.model_dump(),
                    result_status="FAILED",
                    result_summary=str(exc),
                    execution_ms=elapsed_ms,
                    actor=validated.actor,
                    trace_id=trace_id,
                )
                if owns_session or auto_commit:
                    session.commit()
                raise
        previous_status = grievance.status
        grievance.status = validated.new_status
        triage = grievance.triage
        if triage:
            if validated.new_status in {"RESOLVED", "Resolved"}:
                triage.resolved_at = triage.resolved_at or now
            else:
                triage.resolved_at = None

        root_incident = (
            grievance.incident_membership.root_incident
            if grievance.incident_membership
            else None
        )
        if root_incident:
            mapped_inc_status = _STATE_ALIAS_TO_INCIDENT.get(validated.new_status.upper())
            if mapped_inc_status:
                root_incident.status = mapped_inc_status
                root_incident.updated_at = now

        ticket_id = format_ticket_code(grievance.id)
        incident_code = (
            (root_incident.incident_code or format_incident_code(root_incident.id))
            if root_incident
            else None
        )
        reason_text = validated.reason.strip() or f"Autonomous transition to {validated.new_status}"
        event_type = (
            "HUMAN_REVIEW_LOCKED"
            if validated.new_status == "HUMAN_REVIEW"
            else "STATE_CHANGED"
        )
        session.add(
            models.GrievanceEvent(
                grievance_id=grievance.id,
                root_incident_id=root_incident.id if root_incident else None,
                event_type=event_type,
                actor=validated.actor,
                previous_status=previous_status,
                new_status=validated.new_status,
                message=f"{ticket_id} state updated to {validated.new_status}: {reason_text}",
                event_metadata={
                    "tool": "update_grievance_state",
                    "reason": reason_text,
                    "root_incident_id": incident_code,
                },
            )
        )
        session.add(
            models.GrievanceAction(
                grievance_id=grievance.id,
                actor=validated.actor,
                action="STATE_UPDATED_BY_AGENT",
                details={
                    "from": previous_status,
                    "to": validated.new_status,
                    "reason": reason_text,
                },
            )
        )
        elapsed_ms = (time.perf_counter() - started) * 1000.0
        summary = f"{ticket_id} transitioned {previous_status} -> {validated.new_status}"
        log_row = _record_action_log(
            session,
            grievance_id=grievance.id,
            tool_name="update_grievance_state",
            arguments={
                **validated.model_dump(),
                "ticket_id": ticket_id,
                "previous_status": previous_status,
            },
            result_status="SUCCESS",
            result_summary=summary,
            execution_ms=elapsed_ms,
            actor=validated.actor,
            trace_id=trace_id,
            telemetry_meta={"previous_status": previous_status, "new_status": validated.new_status},
        )
        if owns_session or auto_commit:
            session.commit()
        return ToolExecutionReceipt(
            action_log_id=log_row.id,
            tool_name="update_grievance_state",
            grievance_id=grievance.id,
            ticket_id=ticket_id,
            result_status="SUCCESS",
            result_summary=summary,
            execution_ms=round(elapsed_ms, 2),
            actor=validated.actor,
            trace_id=trace_id,
            data={"previous_status": previous_status, "new_status": validated.new_status},
            created_at=log_row.created_at,
        ).model_dump()
    finally:
        if owns_session:
            session.close()


def assign_department_and_assignee(
    grievance_id: int,
    department: str,
    ward: Optional[str] = None,
    *,
    db: Optional[Session] = None,
    actor: str = "AI_SYSTEM",
    authority_id: Optional[str] = None,
    create_work_order: bool = True,
    duplicate_work_order_id: Optional[str] = None,
    trace_id: Optional[str] = None,
    auto_commit: bool = True,
) -> dict[str, Any]:
    """Tool 2: Assigns department & officer from `department_assignees` and issues `WO-XXXX` for routine cases."""
    started = time.perf_counter()
    validated = AssignDepartmentInput(
        grievance_id=grievance_id,
        department=department,
        ward=ward,
    )
    owns_session = db is None
    session = db or SessionLocal()
    try:
        grievance = (
            session.query(models.Grievance)
            .options(
                joinedload(models.Grievance.triage),
                joinedload(models.Grievance.incident_membership).joinedload(models.IncidentMembership.root_incident),
            )
            .filter(models.Grievance.id == validated.grievance_id)
            .first()
        )
        if not grievance:
            elapsed_ms = (time.perf_counter() - started) * 1000.0
            _record_action_log(
                session,
                grievance_id=None,
                tool_name="assign_department_and_assignee",
                arguments=validated.model_dump(),
                result_status="FAILED",
                result_summary=f"Grievance {validated.grievance_id} not found.",
                execution_ms=elapsed_ms,
                actor=actor,
                trace_id=trace_id,
            )
            if owns_session or auto_commit:
                session.commit()
            raise ValueError(f"Grievance {validated.grievance_id} not found")

        triage = grievance.triage
        effective_ward = validated.ward or (triage.ward if triage else None) or grievance.region
        resolved = resolve_department_assignee(
            session,
            department=validated.department,
            ward=effective_ward,
            category=grievance.category,
            authority_id=authority_id or (triage.assigned_authority_id if triage else None),
        )
        authority: Optional[models.Authority] = resolved["authority"]
        target_authority_id = resolved["authority_id"] or (triage.assigned_authority_id if triage else None)
        sla_hours = int(authority.sla_hours) if authority else 24
        now = datetime.utcnow()

        root_incident = (
            grievance.incident_membership.root_incident
            if grievance.incident_membership
            else None
        )
        work_order_id = triage.work_order_id if triage else None
        created_new_wo = False
        if not work_order_id and create_work_order:
            work_order_id = f"WO-{secrets.token_hex(3).upper()}"
            created_new_wo = True
        effective_wo_id = work_order_id or duplicate_work_order_id or (root_incident.work_order_id if root_incident else None)

        grievance.status = "ASSIGNED"
        if triage:
            if target_authority_id:
                triage.assigned_authority_id = target_authority_id
            if validated.ward:
                triage.ward = validated.ward
            triage.assigned_officer_name = resolved["officer_name"]
            triage.assigned_officer_role = resolved["officer_role"]
            triage.sla_eta = f"{sla_hours}h Auto-Assigned SLA"
            triage.sla_due_at = triage.sla_due_at or (now + timedelta(hours=sla_hours))
            if work_order_id:
                triage.work_order_id = work_order_id
            if work_order_id and "Automated Work Order" not in (triage.action_plan or ""):
                triage.action_plan = f"Automated Work Order {work_order_id} ({resolved['officer_name']}): {triage.action_plan}"

        if root_incident:
            root_incident.status = "IN_PROGRESS"
            root_incident.updated_at = now
            if work_order_id and not root_incident.work_order_id:
                root_incident.work_order_id = work_order_id

        ticket_id = format_ticket_code(grievance.id)
        session.add(
            models.GrievanceAction(
                grievance_id=grievance.id,
                actor=actor,
                action="AUTONOMOUS_ASSIGNMENT",
                details={
                    "authority_id": target_authority_id,
                    "department": resolved["department"],
                    "officer_name": resolved["officer_name"],
                    "officer_role": resolved["officer_role"],
                    "work_order_id": effective_wo_id,
                    "ward": effective_ward,
                },
            )
        )
        if created_new_wo and work_order_id:
            session.add(
                models.GrievanceAction(
                    grievance_id=grievance.id,
                    actor=actor,
                    action="WORK_ORDER_CREATED",
                    details={
                        "work_order_id": work_order_id,
                        "authority_id": target_authority_id,
                        "officer_name": resolved["officer_name"],
                    },
                )
            )

        elapsed_ms = (time.perf_counter() - started) * 1000.0
        wo_note = f" · {effective_wo_id}" if effective_wo_id else ""
        summary = (
            f"Assigned {ticket_id} to {resolved['officer_name']} ({resolved['department']}){wo_note}"
        )
        log_row = _record_action_log(
            session,
            grievance_id=grievance.id,
            tool_name="assign_department_and_assignee",
            arguments={
                "grievance_id": grievance.id,
                "ticket_id": ticket_id,
                "department": resolved["department"],
                "authority_id": target_authority_id,
                "ward": effective_ward,
                "work_order_id": effective_wo_id,
                "officer_name": resolved["officer_name"],
            },
            result_status="SUCCESS",
            result_summary=summary,
            execution_ms=elapsed_ms,
            actor=actor,
            trace_id=trace_id,
            telemetry_meta={
                "authority_id": target_authority_id,
                "work_order_id": effective_wo_id,
                "status": grievance.status,
            },
        )
        if owns_session or auto_commit:
            session.commit()

        return ToolExecutionReceipt(
            action_log_id=log_row.id,
            tool_name="assign_department_and_assignee",
            grievance_id=grievance.id,
            ticket_id=ticket_id,
            result_status="SUCCESS",
            result_summary=summary,
            execution_ms=round(elapsed_ms, 2),
            actor=actor,
            trace_id=trace_id,
            data={
                "authority_id": target_authority_id,
                "department": resolved["department"],
                "officer_name": resolved["officer_name"],
                "officer_role": resolved["officer_role"],
                "officer_email": resolved["officer_email"],
                "officer_whatsapp": resolved["officer_whatsapp"],
                "work_order_id": effective_wo_id,
                "status": grievance.status,
            },
            created_at=log_row.created_at,
        ).model_dump()
    finally:
        if owns_session:
            session.close()


async def dispatch_webhook(
    event_type: str,
    payload: dict[str, Any],
    *,
    grievance_id: Optional[int] = None,
    target_url: Optional[str] = None,
    db: Optional[Session] = None,
    actor: str = "AI_SYSTEM",
    trace_id: Optional[str] = None,
    auto_commit: bool = True,
    transport: Optional[httpx.AsyncBaseTransport] = None,
) -> dict[str, Any]:
    """Tool 3: Asynchronously POSTs signed webhook JSON via httpx (timeout<=5s) with local simulation fallback."""
    started = time.perf_counter()
    validated = DispatchWebhookInput(event_type=event_type, payload=payload)
    configured_raw = target_url if target_url is not None else config.WEBHOOK_URL
    is_valid_url, safe_url, rejection_reason = _validate_external_webhook_url(configured_raw)

    delivery_status: Literal["DELIVERED", "SIMULATED", "FAILED"] = "SIMULATED"
    action_status: Literal["SUCCESS", "SIMULATED", "FAILED"] = "SIMULATED"
    http_code: Optional[int] = 200
    response_preview: str
    recorded_target = "local://simulated-webhook-receiver"

    if is_valid_url and safe_url:
        recorded_target = safe_url[:500]
        body_bytes = json.dumps(validated.payload, separators=(",", ":"), sort_keys=True, default=str).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "X-LokVani-Event": validated.event_type,
            "User-Agent": "LokVani-IGRS-Agent/2.0",
        }
        secret = (config.WEBHOOK_SECRET or "").strip()
        if secret:
            sig = hmac.new(secret.encode("utf-8"), body_bytes, hashlib.sha256).hexdigest()
            headers["X-Webhook-Signature"] = f"sha256={sig}"

        timeout_s = min(5.0, float(config.WEBHOOK_TIMEOUT_SECONDS))
        try:
            client_kwargs: dict[str, Any] = {
                "timeout": timeout_s,
                "follow_redirects": False,
            }
            if transport is not None:
                client_kwargs["transport"] = transport
            response: Optional[httpx.Response] = None
            last_exc: Optional[Exception] = None
            async with httpx.AsyncClient(**client_kwargs) as client:
                for attempt in range(2):
                    try:
                        response = await client.post(safe_url, content=body_bytes, headers=headers)
                        if response.status_code < 500 or attempt == 1:
                            break
                    except Exception as exc:
                        last_exc = exc
                        if attempt == 1:
                            raise
                    await asyncio.sleep(0.25 * (attempt + 1))
            if response is None:
                raise last_exc or RuntimeError("No HTTP response received")
            http_code = response.status_code
            preview_body = (response.text or "").strip().replace("\n", " ")[:400]
            if 200 <= response.status_code < 300:
                delivery_status = "DELIVERED"
                action_status = "SUCCESS"
                response_preview = preview_body or f"HTTP {response.status_code} accepted by remote receiver."
            else:
                delivery_status = "SIMULATED"
                action_status = "SIMULATED"
                response_preview = (
                    f"Simulated fallback after remote HTTP {response.status_code}: "
                    f"{preview_body or 'non-2xx response'}"
                )
        except Exception as exc:
            http_code = None
            delivery_status = "SIMULATED"
            action_status = "SIMULATED"
            response_preview = (
                f"Simulated local receipt after async POST fallback ({type(exc).__name__})."
            )
    else:
        http_code = 200 if not configured_raw else None
        delivery_status = "SIMULATED"
        action_status = "SIMULATED"
        recorded_target = (
            redact_webhook_url(configured_raw) or "local://simulated-webhook-receiver"
            if configured_raw
            else "local://simulated-webhook-receiver"
        )
        response_preview = (
            f"Simulated local webhook capture ({rejection_reason})."
            if rejection_reason
            else "Simulated local webhook capture (WEBHOOK_URL not configured)."
        )

    elapsed_ms = (time.perf_counter() - started) * 1000.0
    owns_session = db is None
    session = db or SessionLocal()
    try:
        delivery_row = models.WebhookDelivery(
            grievance_id=grievance_id,
            event_type=validated.event_type[:80],
            target_url=recorded_target[:500],
            payload_json=validated.payload,
            status=delivery_status,
            http_status_code=http_code,
            response_preview=response_preview[:1000],
            execution_ms=round(elapsed_ms, 2),
        )
        session.add(delivery_row)
        session.flush()

        ticket_id = format_ticket_code(grievance_id) if grievance_id else None
        summary = (
            f"Webhook '{validated.event_type}' {delivery_status.lower()}"
            + (f" (HTTP {http_code})" if http_code else "")
        )
        log_row = _record_action_log(
            session,
            grievance_id=grievance_id,
            tool_name="dispatch_webhook",
            arguments={
                "event_type": validated.event_type,
                "target_url": redact_webhook_url(recorded_target) or recorded_target,
                "webhook_delivery_id": delivery_row.id,
                "ticket_id": ticket_id,
            },
            result_status=action_status,
            result_summary=summary,
            execution_ms=elapsed_ms,
            actor=actor,
            trace_id=trace_id,
            telemetry_meta={
                "event_type": validated.event_type,
                "http_status_code": http_code,
                "simulated": delivery_status == "SIMULATED",
            },
        )
        if owns_session or auto_commit:
            session.commit()
        return ToolExecutionReceipt(
            action_log_id=log_row.id,
            tool_name="dispatch_webhook",
            grievance_id=grievance_id,
            ticket_id=ticket_id,
            result_status=action_status,
            result_summary=summary,
            execution_ms=round(elapsed_ms, 2),
            actor=actor,
            trace_id=trace_id,
            data={
                "delivery_id": delivery_row.id,
                "event_type": delivery_row.event_type,
                "target_url": delivery_row.target_url,
                "status": delivery_row.status,
                "http_status_code": delivery_row.http_status_code,
                "response_preview": delivery_row.response_preview,
                "payload_json": delivery_row.payload_json,
                "created_at": delivery_row.created_at,
            },
            created_at=log_row.created_at,
        ).model_dump()
    finally:
        if owns_session:
            session.close()


def dispatch_webhook_sync(
    event_type: str,
    payload: dict[str, Any],
    *,
    grievance_id: Optional[int] = None,
    target_url: Optional[str] = None,
    db: Optional[Session] = None,
    actor: str = "AI_SYSTEM",
    trace_id: Optional[str] = None,
    auto_commit: bool = True,
) -> dict[str, Any]:
    """Synchronous bridge invoking `dispatch_webhook` without blocking async loops."""
    return _run_async_coro(
        lambda: dispatch_webhook(
            event_type,
            payload,
            grievance_id=grievance_id,
            target_url=target_url,
            db=db,
            actor=actor,
            trace_id=trace_id,
            auto_commit=auto_commit,
        )
    )


def _try_send_smtp_email(recipient: str, subject: str, body: str) -> bool:
    smtp_host = os.getenv("SMTP_HOST", "").strip()
    smtp_from = os.getenv("SMTP_FROM", "noreply@lokvani.gov.in").strip()
    if not smtp_host or config.SIMULATE_NOTIFICATIONS:
        return False
    port = int(os.getenv("SMTP_PORT", "587"))
    username = os.getenv("SMTP_USER", "").strip()
    password = os.getenv("SMTP_PASSWORD", "").strip()
    msg = EmailMessage()
    msg["From"] = smtp_from
    msg["To"] = recipient
    msg["Subject"] = subject
    msg.set_content(body)
    with smtplib.SMTP(smtp_host, port, timeout=4.0) as server:
        if os.getenv("SMTP_TLS", "true").strip().lower() in {"1", "true", "yes"}:
            server.starttls()
        if username and password:
            server.login(username, password)
        server.send_message(msg)
    return True


def send_status_notification(
    grievance_id: Optional[int],
    recipient: str,
    channel: str,
    message: str,
    *,
    recipient_role: str = "CITIZEN",
    subject: Optional[str] = None,
    db: Optional[Session] = None,
    actor: str = "AI_SYSTEM",
    trace_id: Optional[str] = None,
    auto_commit: bool = True,
) -> dict[str, Any]:
    """Tool 4: Sends Email or WhatsApp update (simulated when offline/SIMULATE_NOTIFICATIONS=true) & logs receipt."""
    started = time.perf_counter()
    validated = SendNotificationInput(
        grievance_id=grievance_id,
        recipient=recipient,
        channel=channel,
        message=message,
    )
    delivery_status: Literal["DELIVERED", "SIMULATED", "FAILED"] = "SIMULATED"
    action_status: Literal["SUCCESS", "SIMULATED", "FAILED"] = "SIMULATED"
    ticket_id = format_ticket_code(validated.grievance_id) if validated.grievance_id else None
    resolved_subject = subject or (
        f"[LokVani IGRS] Update on {ticket_id}" if ticket_id else "[LokVani IGRS] Status Update"
    )

    if not config.SIMULATE_NOTIFICATIONS and validated.channel == "EMAIL":
        try:
            if _try_send_smtp_email(validated.recipient, resolved_subject, validated.message):
                delivery_status = "DELIVERED"
                action_status = "SUCCESS"
        except Exception as exc:
            logger.warning("smtp_delivery_fallback err=%s", type(exc).__name__)
            delivery_status = "SIMULATED"
            action_status = "SIMULATED"

    elapsed_ms = (time.perf_counter() - started) * 1000.0
    owns_session = db is None
    session = db or SessionLocal()
    try:
        notif_row = models.NotificationLog(
            grievance_id=validated.grievance_id,
            recipient=validated.recipient[:180],
            recipient_role=recipient_role[:60],
            channel=validated.channel,
            delivery_status=delivery_status,
            subject=resolved_subject[:240] if validated.channel == "EMAIL" else None,
            message_preview=validated.message[:2000],
            execution_ms=round(elapsed_ms, 2),
        )
        session.add(notif_row)
        session.flush()

        summary = (
            f"{validated.channel} {delivery_status.lower()} to {validated.recipient}"
            + (f" for {ticket_id}" if ticket_id else "")
        )
        log_row = _record_action_log(
            session,
            grievance_id=validated.grievance_id,
            tool_name="send_status_notification",
            arguments={
                "grievance_id": validated.grievance_id,
                "ticket_id": ticket_id,
                "recipient": validated.recipient,
                "recipient_role": recipient_role,
                "channel": validated.channel,
                "notification_id": notif_row.id,
            },
            result_status=action_status,
            result_summary=summary,
            execution_ms=elapsed_ms,
            actor=actor,
            trace_id=trace_id,
            telemetry_meta={
                "channel": validated.channel,
                "simulated": delivery_status == "SIMULATED",
            },
        )
        if owns_session or auto_commit:
            session.commit()
        return ToolExecutionReceipt(
            action_log_id=log_row.id,
            tool_name="send_status_notification",
            grievance_id=validated.grievance_id,
            ticket_id=ticket_id,
            result_status=action_status,
            result_summary=summary,
            execution_ms=round(elapsed_ms, 2),
            actor=actor,
            trace_id=trace_id,
            data={
                "notification_id": notif_row.id,
                "channel": notif_row.channel,
                "recipient": notif_row.recipient,
                "delivery_status": notif_row.delivery_status,
                "subject": notif_row.subject,
            },
            created_at=log_row.created_at,
        ).model_dump()
    finally:
        if owns_session:
            session.close()


TOOL_REGISTRY: dict[str, dict[str, Any]] = {
    "update_grievance_state": {
        "fn": update_grievance_state,
        "schema": UpdateGrievanceStateInput,
        "description": "Directly update grievance status in DB and append immutable event log.",
    },
    "assign_department_and_assignee": {
        "fn": assign_department_and_assignee,
        "schema": AssignDepartmentInput,
        "description": "Assign department + officer from department_assignees and issue WO-XXXX.",
    },
    "dispatch_webhook": {
        "fn": dispatch_webhook,
        "schema": DispatchWebhookInput,
        "description": "Asynchronously POST signed JSON event to external WEBHOOK_URL with offline fallback.",
    },
    "send_status_notification": {
        "fn": send_status_notification,
        "schema": SendNotificationInput,
        "description": "Deliver Email/WhatsApp status update and persist receipt in notification_logs.",
    },
}


def list_registered_tools() -> list[str]:
    return list(TOOL_REGISTRY.keys())
