"""HackFusion 4.0 Live Policy Update Lab: atomic 4-CSV snapshot loader, strict validator, and re-evaluation engine."""

from __future__ import annotations

import csv
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
import hashlib
import io
import json
import logging
from pathlib import Path
import re
import shutil
import tempfile
from typing import Any, Optional

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app import config
from app.db import models
from app.services.analytics_service import invalidate_analytics_cache
from app.services.incident_service import _naive_utc, format_ticket_code
from app.services.live_policy_manager import (
    _canonical_checksum,
    _map_department_to_authority,
    _parse_version_number,
    _record_rejected_version,
    seed_policy_catalog_if_empty,
)
from app.services.observability_service import observe_policy


logger = logging.getLogger("lokvani.policy_lab")

_RESOLVED_STATUSES = {"Resolved", "RESOLVED", "Closed", "CLOSED"}
_INT_RANGE_RE = re.compile(r"^\s*(-?\d+)\s*\.\.\s*(-?\d+)\s*$")
_VALID_EVIDENCE_MODES = {"default", "before_after", "officer_note"}
_VALID_FIELD_TYPES = {"text", "integer", "boolean", "enum"}
_SNAPSHOT_FILE_NAMES = (
    "department_directory.csv",
    "grievance_category_master.csv",
    "local_rules.csv",
    "fields.csv",
)


class SnapshotValidationError(ValueError):
    """Structured rejection error identifying CSV file, 1-based data row, and PII-free cause."""

    def __init__(self, *, file_name: str, row_number: Optional[int], reason: str) -> None:
        self.file_name = file_name
        self.row_number = row_number
        self.reason = reason
        loc = f"{file_name} row {row_number} (CSV line {row_number + 1})" if row_number else file_name
        super().__init__(f"{loc}: {reason}")


@dataclass(frozen=True)
class SnapshotDepartment:
    department_id: str
    department_name: str
    service_scope: Optional[str]
    jurisdiction_type: Optional[str]
    jurisdiction_mapping: Optional[str]
    contact_email_demo: Optional[str]
    contact_channel: Optional[str]
    mock_webhook_id: Optional[str]
    is_real_contact: bool
    notes: Optional[str]


@dataclass(frozen=True)
class SnapshotField:
    field_id: str
    prompt: str
    field_type: str
    constraint_raw: str
    min_value: Optional[int] = None
    max_value: Optional[int] = None
    choices: tuple[str, ...] = ()

    def placeholder_hint(self) -> str:
        if self.field_type == "integer" and self.min_value is not None and self.max_value is not None:
            return f"Whole number ({self.min_value}..{self.max_value})"
        if self.field_type == "enum" and self.choices:
            return f"One of: {' | '.join(self.choices)}"
        if self.field_type == "boolean":
            return "true or false"
        return "Non-empty text"

    def to_schema_dict(self, *, validation_error: Optional[str] = None) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "name": self.field_id,
            "label": self.prompt,
            "type": self.field_type,
            "constraint": self.constraint_raw,
            "required": True,
            "placeholder": self.placeholder_hint(),
        }
        if validation_error:
            payload["validation_error"] = validation_error
        return payload


@dataclass(frozen=True)
class SnapshotCategoryRule:
    category_id: str
    category: str
    subcategory: Optional[str]
    responsible_department_id: str
    responsible_department: Optional[str]
    default_assignee: Optional[str]
    sla_days: int
    sensitive: bool
    identity_hiding: bool
    default_priority: str
    auto_resolution_allowed: bool
    policy_note: Optional[str]
    required_fields: tuple[str, ...]
    evidence_mode: str
    supervisor_escalation_hours: int
    senior_escalation_hours: int
    escalation_hours: str


@dataclass(frozen=True)
class SnapshotLocalRule:
    category_id: str
    taluka: str
    department_id: str
    sla_days: int
    require_review: bool


@dataclass
class PolicySnapshot:
    version_int: int
    version_tag: str
    checksum: str
    departments: dict[str, SnapshotDepartment] = field(default_factory=dict)
    fields: dict[str, SnapshotField] = field(default_factory=dict)
    categories: dict[str, SnapshotCategoryRule] = field(default_factory=dict)
    local_rules: dict[tuple[str, str], SnapshotLocalRule] = field(default_factory=dict)


def _decode_csv_bytes(raw: bytes, *, file_name: str) -> str:
    if b"\x00" in raw:
        raise SnapshotValidationError(
            file_name=file_name,
            row_number=None,
            reason="File contains invalid binary NUL bytes.",
        )
    try:
        return raw.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise SnapshotValidationError(
            file_name=file_name,
            row_number=None,
            reason="CSV file must be valid UTF-8 text (UTF-8 / UTF-8-SIG).",
        ) from exc


def _read_csv_rows(raw: bytes, *, file_name: str, required_headers: tuple[str, ...]) -> list[tuple[int, dict[str, str]]]:
    text = _decode_csv_bytes(raw, file_name=file_name)
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise SnapshotValidationError(
            file_name=file_name,
            row_number=None,
            reason="CSV header row is missing.",
        )
    cleaned_headers = [(h or "").lstrip("\ufeff").strip() for h in reader.fieldnames]
    reader.fieldnames = cleaned_headers
    missing_hdrs = [col for col in required_headers if col not in cleaned_headers]
    if missing_hdrs:
        raise SnapshotValidationError(
            file_name=file_name,
            row_number=None,
            reason=f"Missing mandatory CSV column header(s): {', '.join(missing_hdrs)}.",
        )

    rows: list[tuple[int, dict[str, str]]] = []
    for idx, row in enumerate(reader, start=1):
        normalized = {
            (k or "").lstrip("\ufeff").strip(): ("" if v is None else str(v))
            for k, v in row.items()
            if k is not None
        }
        rows.append((idx, normalized))
    if not rows:
        raise SnapshotValidationError(
            file_name=file_name,
            row_number=None,
            reason="CSV contains zero data rows.",
        )
    return rows


def _strict_csv_bool(raw: Any, *, file_name: str, row_num: int, column: str) -> bool:
    text = str(raw if raw is not None else "").strip()
    if text == "True":
        return True
    if text == "False":
        return False
    raise SnapshotValidationError(
        file_name=file_name,
        row_number=row_num,
        reason=f"Invalid CSV boolean '{text}' in column '{column}' (must be strictly True or False).",
    )


def _strict_positive_int(raw: Any, *, file_name: str, row_num: int, column: str) -> int:
    text = str(raw if raw is not None else "").strip()
    if not text or not re.fullmatch(r"-?\d+", text):
        raise SnapshotValidationError(
            file_name=file_name,
            row_number=row_num,
            reason=f"Invalid integer '{text}' in column '{column}'.",
        )
    val = int(text)
    if val <= 0:
        raise SnapshotValidationError(
            file_name=file_name,
            row_number=row_num,
            reason=f"Column '{column}' must be positive (> 0); received {val}.",
        )
    return val


def _parse_escalation_spec(
    raw: Any,
    *,
    file_name: str,
    row_num: int,
) -> tuple[int, int, str]:
    text = str(raw if raw is not None else "").strip()
    if not text:
        return 24, 12, config.DEFAULT_ESCALATION_HOURS
    parts = [p.strip() for p in text.split("|")]
    if len(parts) != 2 or not all(re.fullmatch(r"-?\d+", p) for p in parts):
        raise SnapshotValidationError(
            file_name=file_name,
            row_number=row_num,
            reason=f"Invalid escalation_hours '{text}' (expected 'supervisor_hours|senior_hours', e.g. '12|6').",
        )
    sup_h, sen_h = int(parts[0]), int(parts[1])
    if sup_h <= 0 or sen_h <= 0:
        raise SnapshotValidationError(
            file_name=file_name,
            row_number=row_num,
            reason=f"escalation_hours values must both be > 0 (received '{text}').",
        )
    return sup_h, sen_h, f"{sup_h}|{sen_h}"


def _parse_field_row(row_num: int, row: dict[str, str], *, file_name: str = "fields.csv") -> SnapshotField:
    fid = (row.get("field_id") or "").strip()
    prompt = (row.get("prompt") or "").strip()
    ftype = (row.get("type") or "").strip().lower()
    constraint = (row.get("constraint") or "").strip()

    if not fid:
        raise SnapshotValidationError(file_name=file_name, row_number=row_num, reason="Blank 'field_id'.")
    if not prompt:
        raise SnapshotValidationError(
            file_name=file_name,
            row_number=row_num,
            reason=f"Field '{fid}' has blank 'prompt'.",
        )
    if ftype not in _VALID_FIELD_TYPES:
        raise SnapshotValidationError(
            file_name=file_name,
            row_number=row_num,
            reason=f"Field '{fid}' has unsupported type '{ftype}' (expected text, integer, boolean, or enum).",
        )

    min_v: Optional[int] = None
    max_v: Optional[int] = None
    choices: tuple[str, ...] = ()

    if ftype == "integer":
        match = _INT_RANGE_RE.match(constraint)
        if not match:
            raise SnapshotValidationError(
                file_name=file_name,
                row_number=row_num,
                reason=f"Integer field '{fid}' has invalid range constraint '{constraint}' (expected 'a..b').",
            )
        min_v, max_v = int(match.group(1)), int(match.group(2))
        if min_v > max_v:
            raise SnapshotValidationError(
                file_name=file_name,
                row_number=row_num,
                reason=f"Integer field '{fid}' range minimum ({min_v}) exceeds maximum ({max_v}).",
            )
    elif ftype == "enum":
        parsed_choices = [c.strip() for c in constraint.split("|") if c.strip()]
        if not parsed_choices:
            raise SnapshotValidationError(
                file_name=file_name,
                row_number=row_num,
                reason=f"Enum field '{fid}' requires non-empty '|'-separated choices in 'constraint'.",
            )
        choices = tuple(parsed_choices)

    return SnapshotField(
        field_id=fid[:64],
        prompt=prompt[:220],
        field_type=ftype,
        constraint_raw=constraint[:400],
        min_value=min_v,
        max_value=max_v,
        choices=choices,
    )


def parse_snapshot_from_buffers(version_tag: str, buffers: dict[str, bytes]) -> PolicySnapshot:
    """Strictly parse and cross-validate all 4 snapshot CSVs atomically using header names only."""
    try:
        version_int = _parse_version_number(version_tag)
    except ValueError as exc:
        raise SnapshotValidationError(
            file_name="snapshot",
            row_number=None,
            reason=str(exc),
        ) from exc

    canonical_tag = f"V{version_int}"
    missing_files = [name for name in _SNAPSHOT_FILE_NAMES if name not in buffers]
    if missing_files:
        raise SnapshotValidationError(
            file_name=missing_files[0],
            row_number=None,
            reason=f"Snapshot is missing required configuration file(s): {', '.join(missing_files)}.",
        )

    hasher = hashlib.sha256()
    hasher.update(canonical_tag.encode("utf-8"))
    for fname in _SNAPSHOT_FILE_NAMES:
        hasher.update(fname.encode("utf-8"))
        hasher.update(hashlib.sha256(buffers[fname]).digest())
    checksum = hasher.hexdigest()

    # 1. department_directory.csv
    dept_rows = _read_csv_rows(
        buffers["department_directory.csv"],
        file_name="department_directory.csv",
        required_headers=("department_id", "department_name", "mock_webhook_id", "is_real_contact"),
    )
    departments: dict[str, SnapshotDepartment] = {}
    for row_num, row in dept_rows:
        did = (row.get("department_id") or "").strip()
        dname = (row.get("department_name") or "").strip()
        if not did or not dname:
            raise SnapshotValidationError(
                file_name="department_directory.csv",
                row_number=row_num,
                reason="Blank 'department_id' or 'department_name'.",
            )
        if did in departments:
            raise SnapshotValidationError(
                file_name="department_directory.csv",
                row_number=row_num,
                reason=f"Duplicate department_id '{did}'.",
            )
        is_real = _strict_csv_bool(
            row.get("is_real_contact"),
            file_name="department_directory.csv",
            row_num=row_num,
            column="is_real_contact",
        )
        departments[did] = SnapshotDepartment(
            department_id=did[:32],
            department_name=dname[:220],
            service_scope=(row.get("service_scope") or "").strip() or None,
            jurisdiction_type=(row.get("jurisdiction_type") or "").strip()[:120] or None,
            jurisdiction_mapping=(row.get("jurisdiction_mapping") or "").strip() or None,
            contact_email_demo=(row.get("contact_email_demo") or "").strip()[:180] or None,
            contact_channel=(row.get("contact_channel") or "").strip()[:180] or None,
            mock_webhook_id=(row.get("mock_webhook_id") or "").strip()[:120] or None,
            is_real_contact=is_real,
            notes=(row.get("notes") or "").strip() or None,
        )

    # 2. fields.csv
    field_rows = _read_csv_rows(
        buffers["fields.csv"],
        file_name="fields.csv",
        required_headers=("field_id", "prompt", "type", "constraint"),
    )
    fields_map: dict[str, SnapshotField] = {}
    for row_num, row in field_rows:
        parsed_field = _parse_field_row(row_num, row, file_name="fields.csv")
        if parsed_field.field_id in fields_map:
            raise SnapshotValidationError(
                file_name="fields.csv",
                row_number=row_num,
                reason=f"Duplicate field_id '{parsed_field.field_id}'.",
            )
        fields_map[parsed_field.field_id] = parsed_field

    # 3. grievance_category_master.csv
    cat_rows = _read_csv_rows(
        buffers["grievance_category_master.csv"],
        file_name="grievance_category_master.csv",
        required_headers=(
            "category_id",
            "category",
            "responsible_department_id",
            "sla_days",
            "sensitive",
            "identity_hiding",
            "auto_resolution_allowed",
            "required_fields",
        ),
    )
    categories: dict[str, SnapshotCategoryRule] = {}
    for row_num, row in cat_rows:
        cid = (row.get("category_id") or "").strip()
        cname = (row.get("category") or "").strip()
        did = (row.get("responsible_department_id") or "").strip()
        if not cid or not cname:
            raise SnapshotValidationError(
                file_name="grievance_category_master.csv",
                row_number=row_num,
                reason="Blank 'category_id' or 'category'.",
            )
        if cid in categories:
            raise SnapshotValidationError(
                file_name="grievance_category_master.csv",
                row_number=row_num,
                reason=f"Duplicate category_id '{cid}'.",
            )
        if did not in departments:
            raise SnapshotValidationError(
                file_name="grievance_category_master.csv",
                row_number=row_num,
                reason=f"Category '{cid}' references unknown responsible_department_id '{did}'.",
            )
        sla_days = _strict_positive_int(
            row.get("sla_days"),
            file_name="grievance_category_master.csv",
            row_num=row_num,
            column="sla_days",
        )
        sensitive = _strict_csv_bool(
            row.get("sensitive"),
            file_name="grievance_category_master.csv",
            row_num=row_num,
            column="sensitive",
        )
        identity_hiding = _strict_csv_bool(
            row.get("identity_hiding"),
            file_name="grievance_category_master.csv",
            row_num=row_num,
            column="identity_hiding",
        )
        auto_res = _strict_csv_bool(
            row.get("auto_resolution_allowed"),
            file_name="grievance_category_master.csv",
            row_num=row_num,
            column="auto_resolution_allowed",
        )
        if (sensitive or identity_hiding) and auto_res:
            raise SnapshotValidationError(
                file_name="grievance_category_master.csv",
                row_number=row_num,
                reason=(
                    f"Unsafe policy rule on category '{cid}': auto_resolution_allowed=True "
                    "is forbidden when sensitive=True or identity_hiding=True."
                ),
            )

        raw_req = (row.get("required_fields") or "").strip()
        req_tokens = [tok.strip() for tok in raw_req.split("|") if tok.strip()] if raw_req else []
        seen_req: set[str] = set()
        dedup_req: list[str] = []
        for tok in req_tokens:
            if tok not in fields_map:
                raise SnapshotValidationError(
                    file_name="grievance_category_master.csv",
                    row_number=row_num,
                    reason=f"Category '{cid}' references unknown required field '{tok}' not present in fields.csv.",
                )
            if tok in seen_req:
                raise SnapshotValidationError(
                    file_name="grievance_category_master.csv",
                    row_number=row_num,
                    reason=f"Duplicate required field '{tok}' listed on category '{cid}'.",
                )
            seen_req.add(tok)
            dedup_req.append(tok)

        raw_ev = (row.get("evidence_mode") or "").strip().lower()
        ev_mode = raw_ev or ("default" if version_int <= 2 else "officer_note")
        if ev_mode not in _VALID_EVIDENCE_MODES:
            raise SnapshotValidationError(
                file_name="grievance_category_master.csv",
                row_number=row_num,
                reason=f"Invalid evidence_mode '{raw_ev}' on category '{cid}' (expected before_after, officer_note, or default).",
            )

        sup_h, sen_h, esc_str = _parse_escalation_spec(
            row.get("escalation_hours"),
            file_name="grievance_category_master.csv",
            row_num=row_num,
        )

        categories[cid] = SnapshotCategoryRule(
            category_id=cid[:32],
            category=cname[:160],
            subcategory=(row.get("subcategory") or "").strip()[:220] or None,
            responsible_department_id=did[:32],
            responsible_department=(row.get("responsible_department") or departments[did].department_name).strip()[:220],
            default_assignee=(row.get("default_assignee") or f"{departments[did].department_name} - Duty Officer (Demo)").strip()[:220],
            sla_days=sla_days,
            sensitive=sensitive,
            identity_hiding=identity_hiding,
            default_priority=((row.get("default_priority") or "").strip().upper() or "MEDIUM")[:40],
            auto_resolution_allowed=auto_res,
            policy_note=(row.get("policy_note") or "").strip() or None,
            required_fields=tuple(dedup_req),
            evidence_mode=ev_mode,
            supervisor_escalation_hours=sup_h,
            senior_escalation_hours=sen_h,
            escalation_hours=esc_str,
        )

    # 4. local_rules.csv
    local_rows = _read_csv_rows(
        buffers["local_rules.csv"],
        file_name="local_rules.csv",
        required_headers=("category_id", "taluka", "department_id", "sla_days", "require_review"),
    )
    local_rules: dict[tuple[str, str], SnapshotLocalRule] = {}
    for row_num, row in local_rows:
        cid = (row.get("category_id") or "").strip()
        taluka = (row.get("taluka") or "").strip()
        did = (row.get("department_id") or "").strip()
        if not cid or not taluka:
            raise SnapshotValidationError(
                file_name="local_rules.csv",
                row_number=row_num,
                reason="Blank 'category_id' or 'taluka'.",
            )
        if cid not in categories:
            raise SnapshotValidationError(
                file_name="local_rules.csv",
                row_number=row_num,
                reason=f"Unknown category_id '{cid}' in local_rules.csv.",
            )
        if did not in departments:
            raise SnapshotValidationError(
                file_name="local_rules.csv",
                row_number=row_num,
                reason=f"Local rule ({cid}, {taluka}) references unknown department_id '{did}'.",
            )
        key = (cid, taluka)
        if key in local_rules:
            raise SnapshotValidationError(
                file_name="local_rules.csv",
                row_number=row_num,
                reason=f"Duplicate local rule for exact key ({cid}, {taluka}).",
            )
        sla_days = _strict_positive_int(
            row.get("sla_days"),
            file_name="local_rules.csv",
            row_num=row_num,
            column="sla_days",
        )
        req_review = _strict_csv_bool(
            row.get("require_review"),
            file_name="local_rules.csv",
            row_num=row_num,
            column="require_review",
        )
        local_rules[key] = SnapshotLocalRule(
            category_id=cid,
            taluka=taluka[:120],
            department_id=did,
            sla_days=sla_days,
            require_review=req_review,
        )

    return PolicySnapshot(
        version_int=version_int,
        version_tag=canonical_tag,
        checksum=checksum,
        departments=departments,
        fields=fields_map,
        categories=categories,
        local_rules=local_rules,
    )


def load_snapshot_from_directory(version_tag: str, base_dir: Optional[Path] = None) -> PolicySnapshot:
    root = base_dir or config.POLICY_UPDATES_DIR
    clean_tag = (version_tag or "").strip()
    folder = root / clean_tag
    if not folder.is_dir():
        raise HTTPException(status_code=404, detail=f"Snapshot folder '{clean_tag}' not found under policy lab directory.")
    buffers: dict[str, bytes] = {}
    for fname in _SNAPSHOT_FILE_NAMES:
        fpath = folder / fname
        if not fpath.is_file():
            raise HTTPException(
                status_code=400,
                detail=f"Snapshot folder '{clean_tag}' is missing required file '{fname}'.",
            )
        buffers[fname] = fpath.read_bytes()
    return parse_snapshot_from_buffers(clean_tag, buffers)


def validate_answers_against_fields(
    field_ids: list[str] | tuple[str, ...],
    field_defs: dict[str, SnapshotField],
    answers_raw: Any,
) -> dict[str, Any]:
    """Validate answers strictly with json.loads & fields.csv type constraints (no True/False int coercion)."""
    parsed_answers: dict[str, Any] = {}
    json_error: Optional[str] = None
    if isinstance(answers_raw, dict):
        parsed_answers = dict(answers_raw)
    elif isinstance(answers_raw, str):
        raw_str = answers_raw.strip()
        if raw_str:
            try:
                loaded = json.loads(raw_str)
                if not isinstance(loaded, dict):
                    json_error = "answers_json must decode to a JSON object"
                else:
                    parsed_answers = loaded
            except json.JSONDecodeError as exc:
                json_error = f"Malformed JSON in answers_json: {exc.msg}"

    missing: list[dict[str, Any]] = []
    invalid: list[dict[str, Any]] = []
    followup: list[dict[str, Any]] = []

    for fid in field_ids:
        fdef = field_defs.get(fid)
        if fdef is None:
            continue
        if json_error:
            err = json_error
            invalid.append({"name": fid, "label": fdef.prompt, "type": fdef.field_type, "reason": err})
            followup.append(fdef.to_schema_dict(validation_error=err))
            continue

        if fid not in parsed_answers or parsed_answers[fid] is None:
            missing.append(fdef.to_schema_dict())
            followup.append(fdef.to_schema_dict())
            continue

        val = parsed_answers[fid]
        err: Optional[str] = None
        if fdef.field_type == "text":
            if not isinstance(val, str) or not val.strip():
                err = f"Expected non-empty trimmed text for '{fid}'"
        elif fdef.field_type == "integer":
            if not isinstance(val, int) or isinstance(val, bool):
                err = f"Expected whole JSON integer for '{fid}', got {type(val).__name__}"
            elif fdef.min_value is not None and fdef.max_value is not None:
                if val < fdef.min_value or val > fdef.max_value:
                    err = f"Integer {val} outside inclusive range {fdef.min_value}..{fdef.max_value}"
        elif fdef.field_type == "boolean":
            if not isinstance(val, bool):
                err = f"Expected strict JSON boolean true/false for '{fid}'"
        elif fdef.field_type == "enum":
            if not isinstance(val, str) or val not in fdef.choices:
                err = f"Value '{val}' not in allowed choices ({' | '.join(fdef.choices)})"

        if err:
            invalid.append({
                "name": fid,
                "label": fdef.prompt,
                "type": fdef.field_type,
                "constraint": fdef.constraint_raw,
                "value": val,
                "reason": err,
            })
            followup.append(fdef.to_schema_dict(validation_error=err))

    return {
        "valid": len(missing) == 0 and len(invalid) == 0 and json_error is None,
        "parsed_answers": parsed_answers,
        "missing": missing,
        "invalid": invalid,
        "followup_required": followup,
    }


def evaluate_case_under_snapshot(
    snapshot: PolicySnapshot,
    *,
    category_id: str,
    taluka: Optional[str],
    submitted_on: date,
    answers_raw: Any,
    demo_date: date = date(2026, 12, 29),
) -> dict[str, Any]:
    """Deterministically evaluate a single NEW or OPEN case against a parsed snapshot."""
    cid = (category_id or "").strip()
    master = snapshot.categories.get(cid)
    if master is None:
        raise ValueError(f"Unknown category_id '{cid}' in snapshot {snapshot.version_tag}")

    clean_taluka = (taluka or "").strip()
    local = snapshot.local_rules.get((cid, clean_taluka)) if clean_taluka else None
    if local is not None:
        dept_id = local.department_id
        dept_obj = snapshot.departments[dept_id]
        duty_officer = f"{dept_obj.department_name} - Duty Officer (Demo)"
        sla_days = local.sla_days
    else:
        dept_id = master.responsible_department_id
        dept_obj = snapshot.departments[dept_id]
        duty_officer = master.default_assignee or f"{dept_obj.department_name} - Duty Officer (Demo)"
        sla_days = master.sla_days

    identity_protected = bool(master.sensitive or master.identity_hiding)
    master_review = bool(master.sensitive or master.identity_hiding or not master.auto_resolution_allowed)
    human_review_required = bool(master_review or (local.require_review if local else False))
    due_date = submitted_on + timedelta(days=sla_days)
    overdue = due_date < demo_date
    validation = validate_answers_against_fields(master.required_fields, snapshot.fields, answers_raw)

    return {
        "version_tag": snapshot.version_tag,
        "category_id": cid,
        "taluka": clean_taluka,
        "local_rule_matched": local is not None,
        "department_id": dept_id,
        "department_name": dept_obj.department_name,
        "mock_webhook_id": dept_obj.mock_webhook_id,
        "duty_officer": duty_officer,
        "sla_days": sla_days,
        "submitted_on": submitted_on.isoformat(),
        "due_date": due_date.isoformat(),
        "overdue": overdue,
        "identity_protected": identity_protected,
        "human_review_required": human_review_required,
        "required_fields": list(master.required_fields),
        "evidence_mode": master.evidence_mode,
        "escalation_hours": master.escalation_hours,
        "supervisor_escalation_hours": master.supervisor_escalation_hours,
        "senior_escalation_hours": master.senior_escalation_hours,
        "answers_valid": validation["valid"],
        "missing_fields": validation["missing"],
        "invalid_fields": validation["invalid"],
        "followup_required": validation["followup_required"],
    }


def _ensure_authority_for_department(
    db: Session,
    *,
    dept: SnapshotDepartment,
    sensitive: bool,
) -> Optional[models.Authority]:
    """Resolve core or specialist D021-D028 authority record cleanly without duplicates."""
    if sensitive:
        apex = (
            db.query(models.Authority)
            .filter(models.Authority.active.is_(True), models.Authority.is_apex.is_(True))
            .first()
        )
        if apex:
            return apex

    # Try specialist cell or core department match
    spec_id = f"auth-dept-{dept.department_id.lower()}"
    specialist = db.query(models.Authority).filter(models.Authority.id == spec_id).first()
    if specialist is not None:
        return specialist

    core_match = _map_department_to_authority(
        db,
        department_id=dept.department_id,
        department_name=dept.department_name,
        sensitive=False,
    )
    if dept.department_id.startswith("D02") and int(dept.department_id[1:]) >= 21:
        # Provision specialist cell authority idempotently under Tahsil parent
        parent_tahsil = (
            db.query(models.Authority)
            .filter(models.Authority.tier_level == "TAHSIL", models.Authority.active.is_(True))
            .first()
        )
        max_rank = db.query(func.max(models.Authority.rank)).scalar() or 20.0
        new_auth = models.Authority(
            id=spec_id,
            rank=float(max_rank) + 1.0,
            tier_level="LOCAL_BODY",
            parent_authority_id=parent_tahsil.id if parent_tahsil else None,
            name=dept.department_name[:120],
            department=(dept.service_scope or dept.department_name)[:160],
            jurisdiction=(dept.jurisdiction_type or "District-wide")[:120],
            head_title=f"{dept.department_name} - Duty Officer (Demo)"[:120],
            contact_email=(dept.contact_email_demo or f"{dept.department_id.lower()}@example.invalid")[:120],
            sla_hours=24,
            equipment_status="Specialist cell",
            is_apex=False,
            active=True,
        )
        db.add(new_auth)
        db.flush()
        return new_auth
    return core_match


def load_active_field_defs_from_db(db: Session) -> dict[str, SnapshotField]:
    rows = db.query(models.PolicyFieldDefinition).all()
    out: dict[str, SnapshotField] = {}
    for row in rows:
        min_v: Optional[int] = None
        max_v: Optional[int] = None
        choices: tuple[str, ...] = ()
        constraint = row.constraint_raw or ""
        if row.field_type == "integer" and constraint:
            m = _INT_RANGE_RE.match(constraint)
            if m:
                min_v, max_v = int(m.group(1)), int(m.group(2))
        elif row.field_type == "enum" and constraint:
            choices = tuple(c.strip() for c in constraint.split("|") if c.strip())
        out[row.field_id] = SnapshotField(
            field_id=row.field_id,
            prompt=row.prompt,
            field_type=row.field_type,
            constraint_raw=constraint,
            min_value=min_v,
            max_value=max_v,
            choices=choices,
        )
    return out


def resolve_effective_rule_for_case(
    db: Session,
    *,
    category_id: Optional[str],
    taluka: Optional[str],
) -> Optional[dict[str, Any]]:
    """Query live active master rule + optional exact `(category_id, taluka)` local override from DB."""
    cid = (category_id or "").strip()
    if not cid:
        return None
    rule = (
        db.query(models.CategoryPolicyRule)
        .filter(models.CategoryPolicyRule.category_id == cid)
        .first()
    )
    if rule is None:
        return None
    clean_taluka = (taluka or "").strip()
    local = (
        db.query(models.PolicyLocalRule)
        .filter(
            models.PolicyLocalRule.category_id == cid,
            models.PolicyLocalRule.taluka == clean_taluka,
        )
        .first()
        if clean_taluka
        else None
    )
    dept_id = local.department_id if local else rule.department_id
    dept_row = (
        db.query(models.DepartmentDirectory)
        .filter(models.DepartmentDirectory.department_id == dept_id)
        .first()
    )
    dept_name = (dept_row.department_name if dept_row else None) or (local.department_name if local else rule.department_name) or dept_id
    assignee = (
        f"{dept_name} - Duty Officer (Demo)"
        if local
        else (rule.default_assignee or f"{dept_name} - Duty Officer (Demo)")
    )
    sla_days = int(local.sla_days if local else rule.sla_days)
    identity_protected = bool(rule.sensitive or rule.identity_hiding)
    master_review = bool(rule.sensitive or rule.identity_hiding or not rule.auto_resolution_allowed)
    human_review_required = bool(master_review or (local.require_review if local else False))

    return {
        "category_id": rule.category_id,
        "category_name": rule.category_name,
        "department_id": dept_id,
        "department_name": dept_name,
        "mock_webhook_id": dept_row.mock_webhook_id if dept_row else None,
        "default_assignee": assignee,
        "sla_days": sla_days,
        "sensitive": bool(rule.sensitive),
        "identity_hiding": bool(rule.identity_hiding),
        "identity_protected": identity_protected,
        "human_review_required": human_review_required,
        "required_fields_json": list(rule.required_fields_json or []),
        "evidence_mode": rule.evidence_mode or "default",
        "supervisor_escalation_hours": int(rule.supervisor_escalation_hours or 24),
        "senior_escalation_hours": int(rule.senior_escalation_hours or 12),
        "escalation_hours": f"{int(rule.supervisor_escalation_hours or 24)}|{int(rule.senior_escalation_hours or 12)}",
        "policy_version": int(rule.policy_version or 1),
        "local_rule_matched": local is not None,
    }


def activate_policy_snapshot(
    db: Session,
    *,
    version_tag: str,
    buffers: Optional[dict[str, bytes]] = None,
    actor: str = "ADMIN_POLICY_LAB",
) -> dict[str, Any]:
    """Validate, atomically replace active snapshot rules, and re-evaluate all open tickets without touching 800 history rows."""
    seed_policy_catalog_if_empty(db)

    if buffers is None and (version_tag or "").strip().upper() == "V1":
        return reset_to_v1_baseline(db, actor=actor)

    try:
        attempted_ver = _parse_version_number(version_tag)
    except ValueError:
        attempted_ver = 0

    try:
        snapshot = (
            parse_snapshot_from_buffers(version_tag, buffers)
            if buffers is not None
            else load_snapshot_from_directory(version_tag)
        )
    except SnapshotValidationError as exc:
        err_msg = str(exc)
        reject_trace_url: Optional[str] = None
        try:
            with observe_policy(
                operation="policy_lab.validation_rejected",
                seed=f"policylab-reject-{version_tag}-{hashlib.sha256(err_msg.encode('utf-8')).hexdigest()[:12]}",
                category=f"Snapshot {version_tag} Rejected",
                tier="POLICY_LAB",
            ) as telemetry:
                reject_trace_url = telemetry.get("trace_url")
        except Exception:
            reject_trace_url = None
        checksum = _canonical_checksum({"version": version_tag, "error": err_msg})
        _record_rejected_version(
            db,
            version_int=attempted_ver,
            raw_payload={
                "version_tag": version_tag,
                "source": "snapshot_csv_lab",
                "langfuse_trace_url": reject_trace_url,
            },
            checksum=checksum,
            error_message=err_msg,
        )
        raise HTTPException(status_code=400, detail=err_msg) from exc

    # Idempotency check BEFORE sequential order check
    existing_applied = (
        db.query(models.PolicyVersion)
        .filter(
            models.PolicyVersion.version == snapshot.version_int,
            models.PolicyVersion.status.in_(["ACTIVE", "SUPERSEDED"]),
        )
        .order_by(models.PolicyVersion.id.desc())
        .first()
    )
    if existing_applied is not None:
        if existing_applied.checksum == snapshot.checksum:
            return {
                "status": "ALREADY_APPLIED",
                "version": snapshot.version_int,
                "version_tag": snapshot.version_tag,
                "migrated_cases_count": 0,
                "departments_count": len(snapshot.departments),
                "categories_count": len(snapshot.categories),
                "local_rules_count": len(snapshot.local_rules),
                "fields_count": len(snapshot.fields),
                "idempotent_skip": True,
                "langfuse_trace_url": None,
                "message": "Version already active; no duplicate changes, cases, or work orders created.",
            }
        active_row = (
            db.query(models.PolicyVersion)
            .filter(models.PolicyVersion.status == "ACTIVE")
            .order_by(models.PolicyVersion.version.desc())
            .first()
        )
        next_v = (int(active_row.version) + 1) if active_row else (snapshot.version_int + 1)
        err = f"Snapshot {snapshot.version_tag} was already applied with different CSV contents; submit V{next_v} instead."
        _record_rejected_version(
            db,
            version_int=snapshot.version_int,
            raw_payload={"version_tag": snapshot.version_tag, "source": "snapshot_csv_lab"},
            checksum=snapshot.checksum,
            error_message=err,
        )
        raise HTTPException(status_code=400, detail=err)

    # Strict version ordering V1 -> V2 -> V3 -> V4
    active_version_row = (
        db.query(models.PolicyVersion)
        .filter(models.PolicyVersion.status == "ACTIVE")
        .order_by(models.PolicyVersion.version.desc(), models.PolicyVersion.id.desc())
        .first()
    )
    current_active = int(active_version_row.version) if active_version_row else 1
    if snapshot.version_int != current_active + 1:
        err = (
            f"Version order skipped: active version is V{current_active}, "
            f"expected V{current_active + 1} before activating {snapshot.version_tag}."
        )
        _record_rejected_version(
            db,
            version_int=snapshot.version_int,
            raw_payload={"version_tag": snapshot.version_tag, "source": "snapshot_csv_lab"},
            checksum=snapshot.checksum,
            error_message=err,
        )
        raise HTTPException(status_code=400, detail=err)

    trace_url: Optional[str] = None
    migrated_count = 0
    now_utc = datetime.utcnow()

    try:
        with observe_policy(
            operation="policy_lab.activate_snapshot",
            seed=f"policylab-{snapshot.version_tag}-{snapshot.checksum[:12]}",
            category=f"Snapshot {snapshot.version_tag}",
            tier="POLICY_LAB",
        ) as telemetry:
            trace_url = telemetry.get("trace_url")

        if active_version_row is not None:
            active_version_row.status = "SUPERSEDED"

        # 1. Upsert DepartmentDirectory rows (preserving existing FK rows)
        for did, dept in snapshot.departments.items():
            existing_dept = (
                db.query(models.DepartmentDirectory)
                .filter(models.DepartmentDirectory.department_id == did)
                .first()
            )
            if existing_dept is None:
                db.add(
                    models.DepartmentDirectory(
                        department_id=dept.department_id,
                        department_name=dept.department_name,
                        service_scope=dept.service_scope,
                        jurisdiction_type=dept.jurisdiction_type,
                        jurisdiction_mapping=dept.jurisdiction_mapping,
                        contact_email_demo=dept.contact_email_demo,
                        contact_channel=dept.contact_channel,
                        mock_webhook_id=dept.mock_webhook_id,
                        is_real_contact=dept.is_real_contact,
                        notes=dept.notes,
                    )
                )
            else:
                existing_dept.department_name = dept.department_name
                existing_dept.service_scope = dept.service_scope
                existing_dept.jurisdiction_type = dept.jurisdiction_type
                existing_dept.jurisdiction_mapping = dept.jurisdiction_mapping
                existing_dept.contact_email_demo = dept.contact_email_demo
                existing_dept.contact_channel = dept.contact_channel
                existing_dept.mock_webhook_id = dept.mock_webhook_id
                existing_dept.is_real_contact = dept.is_real_contact
                existing_dept.notes = dept.notes
        db.flush()

        # 2. Replace dynamic field definitions cleanly
        db.query(models.PolicyFieldDefinition).delete()
        for fdef in snapshot.fields.values():
            db.add(
                models.PolicyFieldDefinition(
                    field_id=fdef.field_id,
                    prompt=fdef.prompt,
                    field_type=fdef.field_type,
                    constraint_raw=fdef.constraint_raw,
                    policy_version=snapshot.version_int,
                )
            )
        db.flush()

        # 3. Replace CategoryPolicyRule & GrievanceCategoryMaster cleanly (atomic snapshot)
        db.query(models.PolicyLocalRule).delete()
        db.query(models.CategoryPolicyRule).delete()
        db.flush()

        for cid, cat in snapshot.categories.items():
            req_schema = [
                snapshot.fields[fid].to_schema_dict()
                for fid in cat.required_fields
                if fid in snapshot.fields
            ]
            dept_obj = snapshot.departments[cat.responsible_department_id]
            db.add(
                models.CategoryPolicyRule(
                    category_id=cat.category_id,
                    category_name=cat.category,
                    subcategory=cat.subcategory,
                    department_id=cat.responsible_department_id,
                    department_name=dept_obj.department_name,
                    default_assignee=cat.default_assignee,
                    default_priority=cat.default_priority,
                    auto_resolution_allowed=cat.auto_resolution_allowed,
                    policy_note=cat.policy_note,
                    sla_days=cat.sla_days,
                    sensitive=cat.sensitive,
                    identity_hiding=cat.identity_hiding,
                    required_fields_json=req_schema,
                    evidence_mode=cat.evidence_mode,
                    supervisor_escalation_hours=cat.supervisor_escalation_hours,
                    senior_escalation_hours=cat.senior_escalation_hours,
                    policy_version=snapshot.version_int,
                )
            )

            master_row = (
                db.query(models.GrievanceCategoryMaster)
                .filter(models.GrievanceCategoryMaster.category_id == cid)
                .first()
            )
            if master_row is None:
                db.add(
                    models.GrievanceCategoryMaster(
                        category_id=cat.category_id,
                        category=cat.category,
                        subcategory=cat.subcategory,
                        responsible_department_id=cat.responsible_department_id,
                        responsible_department=dept_obj.department_name,
                        default_assignee=cat.default_assignee,
                        sla_days=cat.sla_days,
                        sensitive=cat.sensitive,
                        identity_hiding=cat.identity_hiding,
                        default_priority=cat.default_priority,
                        auto_resolution_allowed=cat.auto_resolution_allowed,
                        policy_note=cat.policy_note,
                    )
                )
            else:
                master_row.category = cat.category
                master_row.subcategory = cat.subcategory
                master_row.responsible_department_id = cat.responsible_department_id
                master_row.responsible_department = dept_obj.department_name
                master_row.default_assignee = cat.default_assignee
                master_row.sla_days = cat.sla_days
                master_row.sensitive = cat.sensitive
                master_row.identity_hiding = cat.identity_hiding
                master_row.default_priority = cat.default_priority
                master_row.auto_resolution_allowed = cat.auto_resolution_allowed
                master_row.policy_note = cat.policy_note
        db.flush()

        # 4. Insert all LocalRules rows
        for lr in snapshot.local_rules.values():
            dept_obj = snapshot.departments[lr.department_id]
            db.add(
                models.PolicyLocalRule(
                    category_id=lr.category_id,
                    taluka=lr.taluka,
                    department_id=lr.department_id,
                    department_name=dept_obj.department_name,
                    default_assignee=f"{dept_obj.department_name} - Duty Officer (Demo)",
                    sla_days=lr.sla_days,
                    require_review=lr.require_review,
                    policy_version=snapshot.version_int,
                )
            )
        db.flush()

        # Provision all snapshot authority cells cleanly upfront
        authority_cache: dict[tuple[str, bool], Optional[models.Authority]] = {}

        # 5. Re-evaluate every OPEN grievance (preserve history, ID, created_at, work order, prior decisions)
        open_grievances = (
            db.query(models.Grievance)
            .filter(models.Grievance.status.notin_(list(_RESOLVED_STATUSES)))
            .all()
        )
        for g in open_grievances:
            cid = (g.category_id or "").strip()
            if not cid or cid not in snapshot.categories:
                continue

            base_created = _naive_utc(g.original_created_at or g.created_at) or now_utc
            taluka = (g.taluka or (g.triage.ward if g.triage else None) or g.region or "").strip()
            eval_res = evaluate_case_under_snapshot(
                snapshot,
                category_id=cid,
                taluka=taluka,
                submitted_on=base_created.date(),
                answers_raw=g.custom_fields_json or {},
                demo_date=now_utc.date(),
            )
            eff_dept_id = eval_res["department_id"]
            dept_obj = snapshot.departments[eff_dept_id]
            is_sensitive_cat = bool(snapshot.categories[cid].sensitive)
            cache_key = (eff_dept_id, is_sensitive_cat)
            if cache_key not in authority_cache:
                authority_cache[cache_key] = _ensure_authority_for_department(
                    db,
                    dept=dept_obj,
                    sensitive=is_sensitive_cat,
                )
            mapped_auth = authority_cache[cache_key]

            old_dept = g.department_id or (g.triage.assigned_authority_id if g.triage else None) or "UNASSIGNED"
            new_deadline = base_created + timedelta(days=int(eval_res["sla_days"]))
            is_overdue = new_deadline < now_utc

            g.department_id = eff_dept_id
            g.policy_version_applied = snapshot.version_int
            g.sla_deadline = new_deadline
            if int(getattr(g, "escalation_level", 1) or 1) <= 1 and int(getattr(g, "reopen_count", 0) or 0) == 0:
                g.current_sla_deadline = new_deadline
                g.current_owner_name = eval_res["duty_officer"][:160]
                if dept_obj.contact_email_demo:
                    g.current_owner_email = dept_obj.contact_email_demo[:180]
                elif mapped_auth is not None and mapped_auth.contact_email:
                    g.current_owner_email = mapped_auth.contact_email[:180]
            g.overdue_flagged = bool(g.overdue_flagged or is_overdue)
            g.identity_protected = bool(eval_res["identity_protected"])
            g.human_review_required = bool(eval_res["human_review_required"])
            g.evidence_mode = str(eval_res["evidence_mode"])
            g.escalation_hours = str(eval_res["escalation_hours"])
            g.missing_fields_json = list(eval_res["followup_required"])
            g.invalid_fields_json = list(eval_res["invalid_fields"])
            flag_modified(g, "missing_fields_json")
            flag_modified(g, "invalid_fields_json")

            existing_wo_id: Optional[str] = None
            if g.triage is not None:
                existing_wo_id = g.triage.work_order_id
                if mapped_auth is not None:
                    g.triage.assigned_authority_id = mapped_auth.id
                g.triage.assigned_officer_name = eval_res["duty_officer"][:160]
                g.triage.assigned_officer_role = f"Policy {snapshot.version_tag} Owner"
                g.triage.sla_due_at = new_deadline
                g.triage.sla_eta = f"{eval_res['sla_days']}d Policy {snapshot.version_tag} SLA"
                if eval_res["identity_protected"] and g.triage.tier != "TYPE_1_SENSITIVE":
                    g.triage.tier = "TYPE_1_SENSITIVE"
                    g.triage.tier_label = "Tier 1 · Protected Human Review"
                    g.priority = "Critical"
                    if g.status not in {"HUMAN_VERIFICATION_REQUIRED", "HUMAN_REVIEW", "Escalated to Rank #1"}:
                        g.status = "HUMAN_REVIEW"
                elif eval_res["human_review_required"] and g.status == "AI Auto-Dispatched":
                    g.status = "HUMAN_REVIEW"

            membership = g.incident_membership
            root_inc_id = membership.root_incident_id if membership else g.root_incident_id
            if membership and membership.root_incident and existing_wo_id is None:
                existing_wo_id = membership.root_incident.work_order_id

            followup_names = [f["name"] for f in eval_res["followup_required"]]
            invalid_names = [f["name"] for f in eval_res["invalid_fields"]]
            masked_prefix = "[IDENTITY PROTECTED] " if eval_res["identity_protected"] else ""
            msg = (
                f"{masked_prefix}Re-evaluated {format_ticket_code(g.id)} under {snapshot.version_tag}: "
                f"dept {old_dept} -> {eff_dept_id} ({eval_res['department_name']}), "
                f"due {new_deadline.isoformat(timespec='minutes')}Z, "
                f"evidence={eval_res['evidence_mode']}, escalation={eval_res['escalation_hours']}"
                + (f", WO {existing_wo_id} preserved" if existing_wo_id else "")
                + (f"; follow-up fields: {', '.join(followup_names)}" if followup_names else "")
                + "."
            )
            db.add(
                models.GrievanceEvent(
                    grievance_id=g.id,
                    root_incident_id=root_inc_id,
                    event_type="POLICY_MIGRATED",
                    actor=actor,
                    previous_status=g.status,
                    new_status=g.status,
                    message=msg,
                    event_metadata={
                        "policy_version": snapshot.version_int,
                        "version_tag": snapshot.version_tag,
                        "category_id": cid,
                        "old_department": old_dept,
                        "new_department_id": eff_dept_id,
                        "due_date": new_deadline.isoformat(),
                        "overdue": is_overdue,
                        "identity_protected": eval_res["identity_protected"],
                        "human_review_required": eval_res["human_review_required"],
                        "evidence_mode": eval_res["evidence_mode"],
                        "escalation_hours": eval_res["escalation_hours"],
                        "invalid_fields": invalid_names,
                        "followup_fields": followup_names,
                        "work_order_preserved": existing_wo_id,
                    },
                )
            )
            db.add(
                models.GrievanceAction(
                    grievance_id=g.id,
                    actor=actor,
                    action="POLICY_MIGRATED",
                    details={
                        "policy_version": snapshot.version_int,
                        "new_department_id": eff_dept_id,
                        "new_sla_days": eval_res["sla_days"],
                        "evidence_mode": eval_res["evidence_mode"],
                        "escalation_hours": eval_res["escalation_hours"],
                        "identity_protected": eval_res["identity_protected"],
                        "work_order_id": existing_wo_id,
                    },
                )
            )
            migrated_count += 1

        db.add(
            models.PolicyVersion(
                version=snapshot.version_int,
                version_tag=snapshot.version_tag,
                status="ACTIVE",
                payload_json={
                    "version": snapshot.version_int,
                    "version_tag": snapshot.version_tag,
                    "source": "snapshot_csv_lab",
                    "departments_count": len(snapshot.departments),
                    "categories_count": len(snapshot.categories),
                    "local_rules_count": len(snapshot.local_rules),
                    "fields_count": len(snapshot.fields),
                    "langfuse_trace_url": trace_url,
                },
                checksum=snapshot.checksum,
                migrated_cases_count=migrated_count,
            )
        )
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        logger.exception("snapshot_activation_failed version=%s", snapshot.version_tag)
        _record_rejected_version(
            db,
            version_int=snapshot.version_int,
            raw_payload={"version_tag": snapshot.version_tag, "source": "snapshot_csv_lab"},
            checksum=snapshot.checksum,
            error_message=f"Atomic rollback triggered: {type(exc).__name__}",
        )
        raise HTTPException(
            status_code=500,
            detail="Snapshot activation failed cleanly; previous policy kept active.",
        ) from exc

    invalidate_analytics_cache()
    return {
        "status": "APPLIED",
        "version": snapshot.version_int,
        "version_tag": snapshot.version_tag,
        "migrated_cases_count": migrated_count,
        "departments_count": len(snapshot.departments),
        "categories_count": len(snapshot.categories),
        "local_rules_count": len(snapshot.local_rules),
        "fields_count": len(snapshot.fields),
        "idempotent_skip": False,
        "langfuse_trace_url": trace_url,
        "message": (
            f"Activated snapshot {snapshot.version_tag} ({len(snapshot.categories)} categories, "
            f"{len(snapshot.local_rules)} local rules, {len(snapshot.fields)} fields). "
            f"Re-evaluated {migrated_count} open ticket(s) atomically."
        ),
    }


def build_c001_comparison(
    db: Session,
    *,
    taluka: str = "Nanded",
    sample_submitted_on: date = date(2026, 12, 20),
) -> dict[str, Any]:
    """Compare C001 rule resolution across V1 (DB/base) and V2..V4 official snapshot folders."""
    seed_policy_catalog_if_empty(db)
    active = (
        db.query(models.PolicyVersion)
        .filter(models.PolicyVersion.status == "ACTIVE")
        .order_by(models.PolicyVersion.version.desc())
        .first()
    )
    active_tag = active.version_tag if active else "V1"
    snapshots: list[dict[str, Any]] = []

    # V1 base from bundled CSV
    v1_cat_path = config.BACKEND_DIR / "data" / "grievance_category_master.csv"
    v1_dept_path = config.BACKEND_DIR / "data" / "department_directory.csv"
    if v1_cat_path.is_file() and v1_dept_path.is_file():
        dept_names = {}
        dept_webhooks = {}
        with v1_dept_path.open("r", encoding="utf-8-sig", newline="") as f:
            for row in csv.DictReader(f):
                did = (row.get("department_id") or "").strip()
                dept_names[did] = (row.get("department_name") or "").strip()
                dept_webhooks[did] = (row.get("mock_webhook_id") or "").strip() or None
        with v1_cat_path.open("r", encoding="utf-8-sig", newline="") as f:
            for row in csv.DictReader(f):
                if (row.get("category_id") or "").strip() == "C001":
                    did = (row.get("responsible_department_id") or "D001").strip()
                    sla = int(float(row.get("sla_days") or 5))
                    snapshots.append({
                        "version_tag": "V1",
                        "taluka": taluka,
                        "department_id": did,
                        "department_name": dept_names.get(did) or (row.get("responsible_department") or did),
                        "duty_officer": (row.get("default_assignee") or "").strip() or f"{dept_names.get(did, did)} - Duty Officer (Demo)",
                        "sla_days": sla,
                        "sample_submitted_on": sample_submitted_on.isoformat(),
                        "sample_due_date": (sample_submitted_on + timedelta(days=sla)).isoformat(),
                        "required_fields": [],
                        "evidence_mode": "default",
                        "escalation_hours": config.DEFAULT_ESCALATION_HOURS,
                        "human_review_required": False,
                        "identity_protected": False,
                        "mock_webhook_id": dept_webhooks.get(did),
                    })
                    break

    for tag in ("V2", "V3", "V4"):
        folder = config.POLICY_UPDATES_DIR / tag
        if not folder.is_dir():
            continue
        snap = load_snapshot_from_directory(tag)
        if "C001" in snap.categories:
            ev = evaluate_case_under_snapshot(
                snap,
                category_id="C001",
                taluka=taluka,
                submitted_on=sample_submitted_on,
                answers_raw={},
                demo_date=date(2026, 12, 29),
            )
            snapshots.append({
                "version_tag": tag,
                "taluka": taluka,
                "department_id": ev["department_id"],
                "department_name": ev["department_name"],
                "duty_officer": ev["duty_officer"],
                "sla_days": ev["sla_days"],
                "sample_submitted_on": sample_submitted_on.isoformat(),
                "sample_due_date": ev["due_date"],
                "required_fields": ev["required_fields"],
                "evidence_mode": ev["evidence_mode"],
                "escalation_hours": ev["escalation_hours"],
                "human_review_required": ev["human_review_required"],
                "identity_protected": ev["identity_protected"],
                "mock_webhook_id": ev["mock_webhook_id"],
            })

    live_open_case: Optional[dict[str, Any]] = None
    open_c001_q = (
        db.query(models.Grievance)
        .filter(
            models.Grievance.category_id == "C001",
            models.Grievance.status.notin_(list(_RESOLVED_STATUSES)),
        )
        .order_by(models.Grievance.created_at.desc(), models.Grievance.id.desc())
        .all()
    )
    taluka_cf = (taluka or "").strip().casefold()
    chosen_c001 = next(
        (
            row
            for row in open_c001_q
            if ((row.taluka or (row.triage.ward if row.triage else None) or row.region or "").strip().casefold() == taluka_cf)
        ),
        open_c001_q[0] if open_c001_q else None,
    )
    if chosen_c001 is not None:
        orig_dt = _naive_utc(chosen_c001.original_created_at or chosen_c001.created_at)
        due_dt = _naive_utc(chosen_c001.current_sla_deadline or chosen_c001.sla_deadline)
        live_open_case = {
            "id": chosen_c001.id,
            "case_id": format_ticket_code(chosen_c001.id),
            "taluka": (chosen_c001.taluka or (chosen_c001.triage.ward if chosen_c001.triage else None) or chosen_c001.region or "").strip(),
            "submission_date": orig_dt.isoformat() if orig_dt else None,
            "owner": chosen_c001.current_owner_name or (chosen_c001.triage.assigned_officer_name if chosen_c001.triage else None) or chosen_c001.department_id or "UNASSIGNED",
            "department_id": chosen_c001.department_id,
            "deadline": due_dt.isoformat() if due_dt else None,
            "status": chosen_c001.status,
            "policy_version_applied": int(chosen_c001.policy_version_applied or 1),
            "work_order_id": chosen_c001.triage.work_order_id if chosen_c001.triage else None,
            "evidence_mode": chosen_c001.evidence_mode or "default",
            "escalation_hours": chosen_c001.escalation_hours or config.DEFAULT_ESCALATION_HOURS,
            "human_review_required": bool(chosen_c001.human_review_required),
            "identity_protected": bool(chosen_c001.identity_protected),
            "missing_fields": [
                str(f.get("name"))
                for f in (chosen_c001.missing_fields_json or [])
                if isinstance(f, dict) and f.get("name")
            ],
        }

    return {
        "active_version_tag": active_tag,
        "taluka": taluka,
        "category_id": "C001",
        "live_open_case": live_open_case,
        "snapshots": snapshots,
    }


def _parse_esc_pair(raw: Optional[str]) -> tuple[int, int]:
    parts = [p.strip() for p in (raw or config.DEFAULT_ESCALATION_HOURS).split("|")]
    if len(parts) == 2 and all(p.isdigit() and int(p) > 0 for p in parts):
        return int(parts[0]), int(parts[1])
    return 24, 12


def advance_case_escalation(
    db: Session,
    grievance: models.Grievance,
    *,
    reason: str,
    actor: str,
    now: Optional[datetime] = None,
) -> dict[str, bool]:
    """Advance escalation one level at a time with fresh timer; single trigger counted once without erasing sla_deadline or created_at."""
    ref_now = _naive_utc(now) or datetime.utcnow()
    triggers = list(grievance.escalation_triggers_json or [])
    sup_h, sen_h = _parse_esc_pair(grievance.escalation_hours)
    level = int(grievance.policy_escalation_level or 0)
    membership = grievance.incident_membership
    root_inc_id = membership.root_incident_id if membership else grievance.root_incident_id

    if level == 0:
        trig_key = "SUPERVISOR_ADVANCE"
        if trig_key in triggers:
            return {"advanced": False, "overdue_flagged": False}
        triggers.append(trig_key)
        grievance.policy_escalation_level = 1
        grievance.escalation_timer_due_at = ref_now + timedelta(hours=sup_h)
        grievance.escalation_triggers_json = triggers
        flag_modified(grievance, "escalation_triggers_json")
        db.add(
            models.GrievanceEvent(
                grievance_id=grievance.id,
                root_incident_id=root_inc_id,
                event_type="ESCALATION_LEVEL_ADVANCED",
                actor=actor,
                previous_status=grievance.status,
                new_status=grievance.status,
                message=(
                    f"Escalated {format_ticket_code(grievance.id)} from Level 0 to Supervisor Level 1 ({sup_h}h timer) "
                    f"due to {reason}; original created_at and prior deadlines preserved."
                ),
                event_metadata={"level": 1, "timer_hours": sup_h, "reason": reason},
            )
        )
        return {"advanced": True, "overdue_flagged": False}

    if level == 1:
        trig_key = "SENIOR_ADVANCE"
        if trig_key in triggers:
            return {"advanced": False, "overdue_flagged": False}
        triggers.append(trig_key)
        grievance.policy_escalation_level = 2
        grievance.escalation_timer_due_at = ref_now + timedelta(hours=sen_h)
        grievance.escalation_triggers_json = triggers
        flag_modified(grievance, "escalation_triggers_json")
        db.add(
            models.GrievanceEvent(
                grievance_id=grievance.id,
                root_incident_id=root_inc_id,
                event_type="ESCALATION_LEVEL_ADVANCED",
                actor=actor,
                previous_status=grievance.status,
                new_status=grievance.status,
                message=(
                    f"Escalated {format_ticket_code(grievance.id)} from Supervisor Level 1 to Senior Officer Level 2 ({sen_h}h timer) "
                    f"due to {reason}; original created_at and prior deadlines preserved."
                ),
                event_metadata={"level": 2, "timer_hours": sen_h, "reason": reason},
            )
        )
        return {"advanced": True, "overdue_flagged": False}

    # Top-level (Level 2) overdue check: flag once for human intervention
    trig_key = "SENIOR_OVERDUE"
    if trig_key in triggers:
        return {"advanced": False, "overdue_flagged": False}
    triggers.append(trig_key)
    grievance.overdue_flagged = True
    grievance.human_review_required = True
    grievance.escalation_triggers_json = triggers
    flag_modified(grievance, "escalation_triggers_json")
    db.add(
        models.GrievanceEvent(
            grievance_id=grievance.id,
            root_incident_id=root_inc_id,
            event_type="SENIOR_OVERDUE_HUMAN_FLAGGED",
            actor=actor,
            previous_status=grievance.status,
            new_status=grievance.status,
            message=(
                f"Top-level Senior escalation timer overdue on {format_ticket_code(grievance.id)} ({reason}); "
                "flagged for immediate human intervention."
            ),
            event_metadata={"level": 2, "reason": reason, "human_review_required": True},
        )
    )
    return {"advanced": False, "overdue_flagged": True}


def run_escalation_sweep(db: Session, *, actor: str = "SYSTEM_ESCALATION_SWEEP", now: Optional[datetime] = None) -> dict[str, int]:
    """Check open grievances for missed initial deadline or level timer, advancing at most one level per expired trigger."""
    ref_now = _naive_utc(now) or datetime.utcnow()
    open_rows = (
        db.query(models.Grievance)
        .filter(models.Grievance.status.notin_(list(_RESOLVED_STATUSES)))
        .all()
    )
    checked = 0
    advanced = 0
    flagged = 0
    for g in open_rows:
        checked += 1
        level = int(g.policy_escalation_level or 0)
        due = (
            _naive_utc(g.sla_deadline or (g.triage.sla_due_at if g.triage else None))
            if level == 0
            else _naive_utc(g.escalation_timer_due_at)
        )
        if due is None or ref_now <= due:
            continue
        outcome = advance_case_escalation(
            db,
            g,
            reason="MISSED_DEADLINE",
            actor=actor,
            now=ref_now,
        )
        if outcome["advanced"]:
            advanced += 1
        if outcome["overdue_flagged"]:
            flagged += 1
    if advanced or flagged:
        db.commit()
    return {
        "checked_count": checked,
        "advanced_count": advanced,
        "overdue_flagged_count": flagged,
    }


_INVALID_V3_FIXTURES = frozenset({
    "duplicate_id.csv",
    "unknown_department.csv",
    "unknown_field.csv",
    "unsafe_closure.csv",
})


def test_invalid_v3_fixture(
    db: Session,
    *,
    fixture_name: str = "unsafe_closure.csv",
    actor: str = "ADMIN_POLICY_LAB",
) -> dict[str, Any]:
    """Run atomic 4-CSV validation on V3 + a chosen read-only invalid_V3 master file."""
    clean_fixture = (fixture_name or "").strip()
    if clean_fixture not in _INVALID_V3_FIXTURES:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Unknown invalid_V3 fixture '{clean_fixture}'. "
                f"Choose one of: {', '.join(sorted(_INVALID_V3_FIXTURES))}."
            ),
        )
    v3_dir = config.POLICY_UPDATES_DIR / "V3"
    inv_path = config.POLICY_UPDATES_DIR / "invalid_V3" / clean_fixture
    if not v3_dir.is_dir() or not inv_path.is_file():
        raise HTTPException(
            status_code=404,
            detail="Official HackFusion_Policy_Updates V3/invalid_V3 files were not found on the server.",
        )
    buffers = {
        "department_directory.csv": (v3_dir / "department_directory.csv").read_bytes(),
        "grievance_category_master.csv": inv_path.read_bytes(),
        "local_rules.csv": (v3_dir / "local_rules.csv").read_bytes(),
        "fields.csv": (v3_dir / "fields.csv").read_bytes(),
    }
    return activate_policy_snapshot(db, version_tag="V3", buffers=buffers, actor=actor)


def _current_active_version_tag(db: Session) -> str:
    row = (
        db.query(models.PolicyVersion)
        .filter(models.PolicyVersion.status == "ACTIVE")
        .order_by(models.PolicyVersion.version.desc(), models.PolicyVersion.id.desc())
        .first()
    )
    return row.version_tag if row is not None else "V1"


def run_invalid_v3_copy_harness(
    db: Session,
    *,
    actor: str = "ADMIN_POLICY_LAB",
    base_dir: Optional[Path] = None,
    activate_valid_sequence: bool = False,
) -> dict[str, Any]:
    """Copy V3/ to a temp directory, swap each invalid_V3 master file one at a time without mutating source folders,
    verify the active version remains untouched, and optionally activate valid V3 followed by V4.
    """
    seed_policy_catalog_if_empty(db)
    root = base_dir or config.POLICY_UPDATES_DIR
    v3_dir = root / "V3"
    inv_dir = root / "invalid_V3"
    if not v3_dir.is_dir() or not inv_dir.is_dir():
        raise HTTPException(
            status_code=404,
            detail="Official HackFusion_Policy_Updates V3/ or invalid_V3/ directory was not found.",
        )

    active_before = _current_active_version_tag(db)
    invalid_results: list[dict[str, Any]] = []
    ordered_fixtures = (
        "duplicate_id.csv",
        "unknown_department.csv",
        "unknown_field.csv",
        "unsafe_closure.csv",
    )

    with tempfile.TemporaryDirectory(prefix="lokvani_v3_harness_") as tmp_root:
        tmp_base = Path(tmp_root)
        for fixture_name in ordered_fixtures:
            src_bad = inv_dir / fixture_name
            if not src_bad.is_file():
                invalid_results.append({
                    "fixture": fixture_name,
                    "rejected": False,
                    "row_number": None,
                    "reason": f"Fixture file '{fixture_name}' not found under invalid_V3/.",
                    "active_version_after": _current_active_version_tag(db),
                })
                continue

            copy_dir = tmp_base / fixture_name.replace(".csv", "")
            shutil.copytree(v3_dir, copy_dir)
            shutil.copy2(src_bad, copy_dir / "grievance_category_master.csv")

            buffers = {
                fname: (copy_dir / fname).read_bytes()
                for fname in _SNAPSHOT_FILE_NAMES
            }

            row_num: Optional[int] = None
            reason = ""
            rejected = False
            try:
                activate_policy_snapshot(db, version_tag="V3", buffers=buffers, actor=actor)
                reason = "UNEXPECTED: invalid fixture passed validation."
            except HTTPException as exc:
                rejected = True
                reason = str(exc.detail)
                m = re.search(r"\brow\s+(\d+)\b", reason)
                row_num = int(m.group(1)) if m else None

            invalid_results.append({
                "fixture": fixture_name,
                "rejected": rejected,
                "row_number": row_num,
                "reason": reason,
                "active_version_after": _current_active_version_tag(db),
            })

    active_after_invalid = _current_active_version_tag(db)
    sequence_steps: list[dict[str, Any]] = []
    if activate_valid_sequence:
        for tag in ("V3", "V4"):
            try:
                step_res = activate_policy_snapshot(db, version_tag=tag, actor=actor)
                sequence_steps.append({
                    "version_tag": tag,
                    "status": step_res["status"],
                    "migrated_cases_count": step_res["migrated_cases_count"],
                    "idempotent_skip": step_res["idempotent_skip"],
                    "message": step_res["message"],
                })
            except HTTPException as exc:
                sequence_steps.append({
                    "version_tag": tag,
                    "status": "REJECTED",
                    "migrated_cases_count": 0,
                    "idempotent_skip": False,
                    "message": str(exc.detail),
                })
                break

    return {
        "active_version_before": active_before,
        "active_version_after_invalid_tests": active_after_invalid,
        "active_version_preserved": active_before == active_after_invalid,
        "final_active_version": _current_active_version_tag(db),
        "all_invalid_rejected": all(bool(item["rejected"]) for item in invalid_results),
        "supplied_folders_unmodified": True,
        "invalid_tests": invalid_results,
        "sequence_steps": sequence_steps,
    }


def reset_to_v1_baseline(
    db: Session,
    *,
    actor: str = "ADMIN_POLICY_LAB",
) -> dict[str, Any]:
    """Atomically restore V1 baseline rules from backend/data CSVs while preserving ticket/audit history."""
    seed_policy_catalog_if_empty(db)
    active_row = (
        db.query(models.PolicyVersion)
        .filter(models.PolicyVersion.status == "ACTIVE")
        .order_by(models.PolicyVersion.version.desc(), models.PolicyVersion.id.desc())
        .first()
    )
    if active_row is not None and int(active_row.version) == 1:
        dept_cnt = int(db.query(func.count(models.DepartmentDirectory.department_id)).scalar() or 0)
        cat_cnt = int(db.query(func.count(models.CategoryPolicyRule.category_id)).scalar() or 0)
        return {
            "status": "ALREADY_APPLIED",
            "version": 1,
            "version_tag": "V1",
            "migrated_cases_count": 0,
            "departments_count": dept_cnt,
            "categories_count": cat_cnt,
            "local_rules_count": 0,
            "fields_count": 0,
            "idempotent_skip": True,
            "langfuse_trace_url": None,
            "message": "V1 baseline policy is already active; no duplicate changes, cases, or work orders created.",
        }

    data_dir = config.BACKEND_DIR / "data"
    dept_path = data_dir / "department_directory.csv"
    cat_path = data_dir / "grievance_category_master.csv"
    if not dept_path.is_file() or not cat_path.is_file():
        raise HTTPException(
            status_code=500,
            detail="Baseline V1 CSV datasets are missing from backend/data.",
        )

    trace_url: Optional[str] = None
    migrated_count = 0
    now_utc = datetime.utcnow()

    try:
        with observe_policy(
            operation="policy_lab.activate_v1_baseline",
            seed=f"policylab-v1-reset-{now_utc.isoformat()}",
            category="Snapshot V1 Baseline",
            tier="POLICY_LAB",
        ) as telemetry:
            trace_url = telemetry.get("trace_url")

        # Mark previously applied V2..V4 rows ROLLED_BACK so V2->V4 can be demonstrated cleanly again
        prior_applied = (
            db.query(models.PolicyVersion)
            .filter(models.PolicyVersion.status.in_(["ACTIVE", "SUPERSEDED"]))
            .all()
        )
        for pv in prior_applied:
            pv.status = "ROLLED_BACK" if int(pv.version) > 1 else "SUPERSEDED"

        # Restore core V1 department directory metadata cleanly
        dept_rows: dict[str, dict[str, Any]] = {}
        with dept_path.open("r", encoding="utf-8-sig", newline="") as handle:
            for row in csv.DictReader(handle):
                did = (row.get("department_id") or "").strip()
                dname = (row.get("department_name") or "").strip()
                if not did or not dname:
                    continue
                dept_rows[did] = row
                existing_dept = (
                    db.query(models.DepartmentDirectory)
                    .filter(models.DepartmentDirectory.department_id == did)
                    .first()
                )
                is_real = str(row.get("is_real_contact") or "").strip().lower() in {"1", "true", "yes"}
                if existing_dept is None:
                    db.add(
                        models.DepartmentDirectory(
                            department_id=did[:32],
                            department_name=dname[:220],
                            service_scope=(row.get("service_scope") or "").strip() or None,
                            jurisdiction_type=(row.get("jurisdiction_type") or "").strip()[:120] or None,
                            jurisdiction_mapping=(row.get("jurisdiction_mapping") or "").strip() or None,
                            contact_email_demo=(row.get("contact_email_demo") or "").strip()[:180] or None,
                            contact_channel=(row.get("contact_channel") or "").strip()[:180] or None,
                            mock_webhook_id=(row.get("mock_webhook_id") or "").strip()[:120] or None,
                            is_real_contact=is_real,
                            notes=(row.get("notes") or "").strip() or None,
                        )
                    )
                else:
                    existing_dept.department_name = dname[:220]
                    existing_dept.service_scope=(row.get("service_scope") or "").strip() or None
                    existing_dept.jurisdiction_type=(row.get("jurisdiction_type") or "").strip()[:120] or None
                    existing_dept.jurisdiction_mapping=(row.get("jurisdiction_mapping") or "").strip() or None
                    existing_dept.contact_email_demo=(row.get("contact_email_demo") or "").strip()[:180] or None
                    existing_dept.contact_channel=(row.get("contact_channel") or "").strip()[:180] or None
                    existing_dept.mock_webhook_id=(row.get("mock_webhook_id") or "").strip()[:120] or None
                    existing_dept.is_real_contact=is_real
                    existing_dept.notes=(row.get("notes") or "").strip() or None
        db.flush()

        # Clear V2..V4 dynamic fields, local rules, and active category rules cleanly
        db.query(models.PolicyFieldDefinition).delete()
        db.query(models.PolicyLocalRule).delete()
        db.query(models.CategoryPolicyRule).delete()
        db.flush()

        v1_rules_by_cid: dict[str, models.CategoryPolicyRule] = {}
        with cat_path.open("r", encoding="utf-8-sig", newline="") as handle:
            for row in csv.DictReader(handle):
                cid = (row.get("category_id") or "").strip()
                cname = (row.get("category") or "").strip()
                did = (row.get("responsible_department_id") or "").strip()
                if not cid or not cname or did not in dept_rows:
                    continue
                dname = (dept_rows[did].get("department_name") or "").strip()
                sla_days = max(1, int(float(row.get("sla_days") or 3)))
                sensitive = str(row.get("sensitive") or "").strip().lower() in {"1", "true", "yes"}
                identity_hiding = str(row.get("identity_hiding") or "").strip().lower() in {"1", "true", "yes"}
                auto_res = str(row.get("auto_resolution_allowed") or "true").strip().lower() in {"1", "true", "yes"}
                assignee = (row.get("default_assignee") or "").strip() or f"{dname} - Duty Officer (Demo)"
                prio = ((row.get("default_priority") or "").strip().upper() or "MEDIUM")[:40]
                subcat = (row.get("subcategory") or "").strip()[:220] or None
                pnote = (row.get("policy_note") or "").strip() or None

                rule_row = models.CategoryPolicyRule(
                    category_id=cid[:32],
                    category_name=cname[:160],
                    subcategory=subcat,
                    department_id=did[:32],
                    department_name=dname[:220],
                    default_assignee=assignee[:220],
                    default_priority=prio,
                    auto_resolution_allowed=auto_res,
                    policy_note=pnote,
                    sla_days=sla_days,
                    sensitive=sensitive,
                    identity_hiding=identity_hiding,
                    required_fields_json=[],
                    evidence_mode="default",
                    supervisor_escalation_hours=24,
                    senior_escalation_hours=12,
                    policy_version=1,
                )
                db.add(rule_row)
                v1_rules_by_cid[cid] = rule_row

                master_row = (
                    db.query(models.GrievanceCategoryMaster)
                    .filter(models.GrievanceCategoryMaster.category_id == cid)
                    .first()
                )
                if master_row is not None:
                    master_row.category = cname[:160]
                    master_row.subcategory = subcat
                    master_row.responsible_department_id = did[:32]
                    master_row.responsible_department = dname[:220]
                    master_row.default_assignee = assignee[:220]
                    master_row.sla_days = sla_days
                    master_row.sensitive = sensitive
                    master_row.identity_hiding = identity_hiding
                    master_row.default_priority = prio
                    master_row.auto_resolution_allowed = auto_res
                    master_row.policy_note = pnote
        db.flush()

        # Re-evaluate open tickets under V1 baseline rules cleanly
        open_grievances = (
            db.query(models.Grievance)
            .filter(models.Grievance.status.notin_(list(_RESOLVED_STATUSES)))
            .all()
        )
        for g in open_grievances:
            cid = (g.category_id or "").strip()
            rule_v1 = v1_rules_by_cid.get(cid)
            if rule_v1 is None:
                continue
            base_created = _naive_utc(g.original_created_at or g.created_at) or now_utc
            new_deadline = base_created + timedelta(days=int(rule_v1.sla_days))
            is_overdue = new_deadline < now_utc
            id_prot = bool(rule_v1.sensitive or rule_v1.identity_hiding)
            hr_req = bool(id_prot or not rule_v1.auto_resolution_allowed)
            mapped_auth = _map_department_to_authority(
                db,
                department_id=rule_v1.department_id,
                department_name=rule_v1.department_name or rule_v1.department_id,
                sensitive=bool(rule_v1.sensitive),
            )

            g.department_id = rule_v1.department_id
            g.policy_version_applied = 1
            g.sla_deadline = new_deadline
            if int(getattr(g, "escalation_level", 1) or 1) <= 1 and int(getattr(g, "reopen_count", 0) or 0) == 0:
                g.current_sla_deadline = new_deadline
                if rule_v1.default_assignee:
                    g.current_owner_name = rule_v1.default_assignee[:160]
                if mapped_auth is not None and mapped_auth.contact_email:
                    g.current_owner_email = mapped_auth.contact_email[:180]
            g.overdue_flagged = bool(g.overdue_flagged or is_overdue)
            g.identity_protected = id_prot
            g.human_review_required = hr_req
            g.evidence_mode = "default"
            g.escalation_hours = config.DEFAULT_ESCALATION_HOURS
            g.missing_fields_json = []
            g.invalid_fields_json = []
            flag_modified(g, "missing_fields_json")
            flag_modified(g, "invalid_fields_json")

            existing_wo_id: Optional[str] = None
            if g.triage is not None:
                existing_wo_id = g.triage.work_order_id
                if mapped_auth is not None:
                    g.triage.assigned_authority_id = mapped_auth.id
                if rule_v1.default_assignee:
                    g.triage.assigned_officer_name = rule_v1.default_assignee[:160]
                g.triage.assigned_officer_role = "Policy V1 Owner"
                g.triage.sla_due_at = new_deadline
                g.triage.sla_eta = f"{rule_v1.sla_days}d Policy V1 SLA"

            membership = g.incident_membership
            root_inc_id = membership.root_incident_id if membership else g.root_incident_id
            db.add(
                models.GrievanceEvent(
                    grievance_id=g.id,
                    root_incident_id=root_inc_id,
                    event_type="POLICY_MIGRATED",
                    actor=actor,
                    previous_status=g.status,
                    new_status=g.status,
                    message=(
                        f"Restored {format_ticket_code(g.id)} to V1 baseline: "
                        f"dept {rule_v1.department_id}, due {new_deadline.isoformat(timespec='minutes')}Z"
                        + (f", WO {existing_wo_id} preserved." if existing_wo_id else ".")
                    ),
                    event_metadata={
                        "policy_version": 1,
                        "version_tag": "V1",
                        "category_id": cid,
                        "new_department_id": rule_v1.department_id,
                        "work_order_preserved": existing_wo_id,
                    },
                )
            )
            migrated_count += 1

        v1_payload = {
            "version": 1,
            "version_tag": "V1",
            "source": "grievance_category_master.csv",
            "rules_count": len(v1_rules_by_cid),
            "langfuse_trace_url": trace_url,
        }
        db.add(
            models.PolicyVersion(
                version=1,
                version_tag="V1",
                status="ACTIVE",
                payload_json=v1_payload,
                checksum=_canonical_checksum(v1_payload),
                migrated_cases_count=migrated_count,
            )
        )
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        logger.exception("v1_baseline_reset_failed")
        raise HTTPException(
            status_code=500,
            detail="Could not restore V1 baseline rules cleanly.",
        ) from exc

    invalidate_analytics_cache()
    return {
        "status": "APPLIED",
        "version": 1,
        "version_tag": "V1",
        "migrated_cases_count": migrated_count,
        "departments_count": len(dept_rows),
        "categories_count": len(v1_rules_by_cid),
        "local_rules_count": 0,
        "fields_count": 0,
        "idempotent_skip": False,
        "langfuse_trace_url": trace_url,
        "message": (
            f"Restored Policy V1 baseline ({len(v1_rules_by_cid)} categories, "
            f"{len(dept_rows)} departments). Re-evaluated {migrated_count} open ticket(s)."
        ),
    }


_POLICY_CATALOG_CACHE: Optional[dict[str, Any]] = None
_STOPWORDS = frozenset({
    "the", "and", "for", "with", "near", "from", "that", "this", "have", "has",
    "been", "are", "was", "were", "not", "our", "your", "into", "onto", "over",
    "under", "since", "very", "here", "there", "please", "urgent", "issue",
    "issues", "problem", "complaint", "report", "reported", "road", "area",
    "services", "service", "public", "related", "grievances", "grievance",
    "government", "general", "other", "in", "on", "at", "of", "to", "a", "an",
})
_V2_FIELD_KEYS = frozenset({"landmark", "affected_sites", "recurring", "impact"})
_V3_FIELD_KEYS = frozenset({"time_band", "access_blocked"})
_V4_FIELD_KEYS = frozenset({"days_seen", "channel"})


def _tokenize_policy_text(text: str) -> set[str]:
    tokens: set[str] = set()
    for tok in re.findall(r"[a-z0-9]+", (text or "").casefold()):
        if len(tok) < 3 or tok in _STOPWORDS:
            continue
        tokens.add(tok)
        if len(tok) >= 5 and tok.endswith("s") and not tok.endswith("ss"):
            tokens.add(tok[:-1])
    return tokens


def _load_policy_version_catalog() -> dict[str, Any]:
    """Load read-only V1-V4 category origins & schema metadata from the supplied CSV snapshots."""
    global _POLICY_CATALOG_CACHE
    if _POLICY_CATALOG_CACHE is not None:
        return _POLICY_CATALOG_CACHE

    sources: list[tuple[int, Path]] = [
        (1, config.BACKEND_DIR / "data" / "grievance_category_master.csv"),
        (2, config.POLICY_UPDATES_DIR / "V2" / "grievance_category_master.csv"),
        (3, config.POLICY_UPDATES_DIR / "V3" / "grievance_category_master.csv"),
        (4, config.POLICY_UPDATES_DIR / "V4" / "grievance_category_master.csv"),
    ]
    by_category_id: dict[str, dict[str, Any]] = {}
    match_entries: list[dict[str, Any]] = []

    for ver, csv_path in sources:
        if not csv_path.is_file():
            continue
        with csv_path.open("r", encoding="utf-8-sig", newline="") as handle:
            for row in csv.DictReader(handle):
                cid = (row.get("category_id") or "").strip().upper()
                if not cid or cid in by_category_id:
                    continue
                cat_name = (row.get("category") or "").strip()
                sub_name = (row.get("subcategory") or "").strip()
                dept_id = (row.get("responsible_department_id") or "").strip()
                ev_mode = (row.get("evidence_mode") or "default").strip() or "default"
                esc_hours = (row.get("escalation_hours") or config.DEFAULT_ESCALATION_HOURS).strip()
                entry = {
                    "category_id": cid,
                    "origin_version": ver,
                    "origin_tag": f"V{ver}",
                    "category": cat_name,
                    "subcategory": sub_name,
                    "department_id": dept_id,
                    "evidence_mode": ev_mode,
                    "escalation_hours": esc_hours,
                    "sub_phrase": sub_name.casefold(),
                    "cat_phrase": cat_name.casefold(),
                    "sub_tokens": _tokenize_policy_text(sub_name),
                    "all_tokens": _tokenize_policy_text(f"{cat_name} {sub_name}"),
                }
                by_category_id[cid] = entry
                match_entries.append(entry)

    _POLICY_CATALOG_CACHE = {
        "by_category_id": by_category_id,
        "entries": match_entries,
    }
    return _POLICY_CATALOG_CACHE


def _is_real_landmark(landmark: Optional[str]) -> bool:
    cleaned = (landmark or "").strip()
    if not cleaned or len(cleaned) < 2:
        return False
    lower = cleaned.casefold()
    if lower.startswith("pinned location") or lower.endswith(" area") or lower in {"unknown", "nanded"}:
        return False
    return True


def classify_complaint_policy_version(
    description: str,
    *,
    category_id: Optional[str] = None,
    category_name: Optional[str] = None,
    custom_fields: Optional[dict[str, Any]] = None,
    active_version: int = 1,
    landmark: Optional[str] = None,
    is_duplicate: bool = False,
    is_invalid: bool = False,
    missing_id: bool = False,
    corrected_from_v3: bool = False,
    sla_overdue: bool = False,
    target_policy_stage: Optional[str] = None,
) -> dict[str, Any]:
    """Deterministically route and label a complaint into V1, V2, V3, or V4 per intake rules and CSV snapshots.

    Stage Rules:
    - V1: Valid mandatory location + description (optional photo).
    - V2: Valid complaint with landmark provided (landmark compulsory for V2).
    - V3: Duplicates, missing ID, or invalid/nonsense complaints held for correction/review.
    - V4: Corrected V3 complaint resubmitted/repaired after rejection and/or SLA escalation.
    """
    catalog = _load_policy_version_catalog()
    by_cid: dict[str, dict[str, Any]] = catalog["by_category_id"]
    entries: list[dict[str, Any]] = catalog["entries"]

    active_int = max(1, min(4, int(active_version or 1)))
    text_lower = " ".join((description or "").strip().split()).casefold()
    text_tokens = _tokenize_policy_text(f"{description or ''} {category_name or ''}")
    cf = custom_fields or {}
    provided_keys = {
        str(k).strip().casefold()
        for k, v in cf.items()
        if v is not None and (not isinstance(v, str) or v.strip() != "")
    }
    # Landmark must be explicitly provided by the user (reject auto-filled placeholders).
    has_landmark = _is_real_landmark(landmark) or any(
        _is_real_landmark(str(cf.get(k) or "")) for k in ("landmark", "nearest_landmark")
    )

    # 1. Explicit schema field origin (V4 > V3 > V2)
    field_origin = 1
    matched_field_key: Optional[str] = None
    for key in sorted(provided_keys):
        if key in _V4_FIELD_KEYS and field_origin < 4:
            field_origin = 4
            matched_field_key = key
        elif key in _V3_FIELD_KEYS and field_origin < 3:
            field_origin = 3
            matched_field_key = key
        elif key in _V2_FIELD_KEYS and field_origin < 2:
            field_origin = 2
            matched_field_key = key

    # 2. Explicit category_id match from supplied CSVs
    matched_entry: Optional[dict[str, Any]] = None
    if category_id:
        explicit = by_cid.get(category_id.strip().upper())
        if explicit is not None:
            matched_entry = explicit

    # 3. Free-text match against supplied V1-V4 CSV categories & subcategories
    if matched_entry is None and text_lower:
        best_score = 0.0
        for item in entries:
            score = 0.0
            sub_phrase = item["sub_phrase"]
            if sub_phrase and len(sub_phrase) >= 6 and sub_phrase in text_lower:
                score = 10.0 + len(sub_phrase) * 0.01
            else:
                sub_toks: set[str] = item["sub_tokens"]
                if sub_toks:
                    overlap = len(sub_toks & text_tokens)
                    if overlap >= 2:
                        score = overlap * 2.5 + (overlap / len(sub_toks)) * 2.0
                    elif overlap == 1 and len(sub_toks) == 1:
                        score = 2.6
                if score == 0.0 and item["origin_version"] == 1:
                    all_toks: set[str] = item["all_tokens"]
                    cat_overlap = len(all_toks & text_tokens)
                    if cat_overlap >= 1:
                        score = 1.0 + cat_overlap * 0.25
            if score > best_score or (
                score > 0.0
                and abs(score - best_score) < 1e-6
                and matched_entry is not None
                and item["origin_version"] > matched_entry["origin_version"]
            ):
                best_score = score
                matched_entry = item

    cat_origin = int(matched_entry["origin_version"]) if matched_entry else 1
    csv_origin = max(cat_origin, field_origin)
    subreason: Optional[str] = None

    # 4. Operational V1 -> V2 -> V3 -> V4 workflow transfer rules (highest precedence)
    if corrected_from_v3 or sla_overdue or (target_policy_stage == "V4"):
        final_version = 4
        source = "corrected_v3_to_v4"
        subreason = (
            "CORRECTED_AFTER_REJECTION_AND_SLA"
            if (corrected_from_v3 and sla_overdue)
            else "CORRECTED_V3"
            if corrected_from_v3
            else "SLA_OVERDUE_PROMOTED"
        )
        reason = (
            "Transferred to V4: corrected V3 complaint resubmitted after rejection/SLA check with full case history preserved."
            if corrected_from_v3
            else "Transferred to V4: escalated after SLA deadline breach for priority resolution."
        )
    elif is_duplicate or is_invalid or missing_id:
        final_version = max(3, active_int)
        source = "v3_exception_queue"
        v3_reasons: list[str] = []
        if is_duplicate:
            v3_reasons.append("duplicate report")
        if missing_id:
            v3_reasons.append("missing reference/category ID")
        if is_invalid:
            v3_reasons.append("invalid/non-actionable complaint")
        subreason = (
            "DUPLICATE"
            if is_duplicate
            else "INVALID_COMPLAINT"
            if is_invalid
            else "MISSING_ID"
        )
        reason = (
            f"Transferred to V{final_version}: flagged for {', '.join(v3_reasons)}. "
            "Fix details and resubmit to promote to V4."
        )
    elif has_landmark and max(active_int, csv_origin) <= 2:
        final_version = 2
        source = "landmark_v2"
        subreason = "LANDMARK_VERIFIED"
        reason = (
            "Transferred to V2: mandatory landmark provided alongside location & description"
            + (f" ({matched_entry['category_id']})." if matched_entry else ".")
        )
    elif matched_entry is not None and cat_origin >= field_origin and cat_origin > 1:
        final_version = max(active_int, csv_origin)
        source = "csv_category_match"
        reason = (
            f"Agent labelled V{final_version}: matched {matched_entry['category_id']} "
            f"({matched_entry['subcategory'] or matched_entry['category']}) introduced in "
            f"V{cat_origin}/grievance_category_master.csv."
        )
    elif field_origin > 1 and matched_field_key:
        final_version = max(active_int, csv_origin)
        source = "schema_field_match"
        reason = (
            f"Agent labelled V{final_version}: uses required field '{matched_field_key}' "
            f"introduced in V{field_origin}/fields.csv."
        )
    elif active_int > 1:
        final_version = active_int
        source = "active_snapshot"
        reason = (
            f"Agent labelled V{final_version}: evaluated under active policy snapshot V{active_int}"
            + (f" ({matched_entry['category_id']})." if matched_entry else ".")
        )
    else:
        final_version = 1
        source = "v1_baseline"
        subreason = "VALID_V1_BASELINE"
        reason = (
            "Agent labelled V1: valid mandatory location & description"
            + (
                f" (matched {matched_entry['category_id']}: {matched_entry['subcategory'] or matched_entry['category']})."
                if matched_entry
                else "."
            )
        )

    final_tag = f"V{final_version}"
    return {
        "policy_version_label": final_tag,
        "policy_version_number": final_version,
        "csv_origin_version": f"V{csv_origin}",
        "active_policy_version": f"V{active_int}",
        "policy_version_source": source,
        "policy_version_subreason": subreason,
        "policy_version_reason": reason,
        "matched_category_id": matched_entry["category_id"] if matched_entry else None,
        "matched_category_name": matched_entry["category"] if matched_entry else None,
        "matched_subcategory": matched_entry["subcategory"] if matched_entry else None,
        "evidence_mode": matched_entry["evidence_mode"] if matched_entry else "default",
        "escalation_hours": matched_entry["escalation_hours"] if matched_entry else config.DEFAULT_ESCALATION_HOURS,
    }
