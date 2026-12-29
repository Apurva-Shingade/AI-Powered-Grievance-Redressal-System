"""Live Policy & Schema Evolution Engine (V1..V4+): strict ordering, atomic migration, and zero duplicate work orders."""

from __future__ import annotations

import csv
from datetime import datetime, timedelta
import hashlib
import json
import logging
import re
from typing import Any, Optional

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app import config
from app.db import models
from app.services.analytics_service import invalidate_analytics_cache
from app.services.incident_service import format_incident_code, format_ticket_code


logger = logging.getLogger("lokvani.live_policy")

_RESOLVED_STATUSES = {"Resolved", "RESOLVED", "Closed", "CLOSED"}
_VERSION_RE = re.compile(r"^[Vv]?(\d+)$")

_DEPT_ID_TO_AUTHORITY_ID: dict[str, str] = {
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


def _parse_bool(raw: Any, default: bool = False) -> bool:
    if raw is None:
        return default
    if isinstance(raw, bool):
        return raw
    text = str(raw).strip().lower()
    if text in {"1", "true", "yes", "on"}:
        return True
    if text in {"0", "false", "no", "off"}:
        return False
    return default


def _parse_version_number(raw: Any) -> int:
    if isinstance(raw, bool):
        raise ValueError("Policy 'version' must be a positive integer (e.g. 2 or 'V2').")
    if isinstance(raw, int):
        if raw <= 0:
            raise ValueError("Policy 'version' must be greater than 0.")
        return raw
    text = str(raw or "").strip()
    match = _VERSION_RE.match(text)
    if not match:
        raise ValueError(f"Invalid policy version '{raw}'. Expected integer or 'V<n>' tag (e.g. 2, V2).")
    parsed = int(match.group(1))
    if parsed <= 0:
        raise ValueError("Policy 'version' must be greater than 0.")
    return parsed


def _canonical_checksum(payload: dict[str, Any]) -> str:
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _normalize_required_fields(raw_fields: Any) -> list[dict[str, Any]]:
    if raw_fields is None:
        return []
    if not isinstance(raw_fields, list):
        raise ValueError("'required_fields' must be an array of field definitions.")
    normalized: list[dict[str, Any]] = []
    seen_names: set[str] = set()
    for idx, item in enumerate(raw_fields, start=1):
        if not isinstance(item, dict):
            raise ValueError(f"required_fields[{idx}] must be an object with 'name' and 'label'.")
        name = str(item.get("name") or "").strip()
        label = str(item.get("label") or "").strip()
        if not name or not label:
            raise ValueError(f"required_fields[{idx}] is missing mandatory 'name' or 'label'.")
        field_type = str(item.get("type") or "text").strip().lower() or "text"
        if field_type not in {"text", "textarea", "number", "date", "select", "email", "tel", "boolean"}:
            field_type = "text"
        if name in seen_names:
            continue
        seen_names.add(name)
        entry: dict[str, Any] = {
            "name": name[:80],
            "label": label[:160],
            "type": field_type,
            "required": _parse_bool(item.get("required"), True),
        }
        if item.get("placeholder"):
            entry["placeholder"] = str(item["placeholder"]).strip()[:200]
        normalized.append(entry)
    return normalized


def _compute_missing_fields(
    required_fields: list[dict[str, Any]],
    custom_fields: dict[str, Any] | None,
) -> list[dict[str, Any]]:
    answers = custom_fields or {}
    missing: list[dict[str, Any]] = []
    for field in required_fields:
        if not field.get("required", True):
            continue
        val = answers.get(field["name"])
        if val is None or (isinstance(val, str) and not val.strip()):
            missing.append(dict(field))
    return missing


def _map_department_to_authority(
    db: Session,
    *,
    department_id: str,
    department_name: str,
    sensitive: bool,
) -> Optional[models.Authority]:
    authorities = db.query(models.Authority).filter(models.Authority.active.is_(True)).all()
    if sensitive:
        apex = next((a for a in authorities if a.is_apex or a.tier_level == "DISTRICT"), None)
        if apex:
            return apex
    mapped_id = _DEPT_ID_TO_AUTHORITY_ID.get(department_id)
    if mapped_id:
        match = next((a for a in authorities if a.id == mapped_id), None)
        if match:
            return match
    dept_lower = (department_name or "").strip().lower()
    for auth in authorities:
        if dept_lower and (dept_lower in auth.name.lower() or dept_lower in auth.department.lower()):
            return auth
    return next((a for a in authorities if a.tier_level == "TAHSIL"), authorities[0] if authorities else None)


def seed_policy_catalog_if_empty(db: Session) -> dict[str, int]:
    """Idempotently seed `department_directory`, `grievance_category_master`, and base Policy V1."""
    counts = {"departments": 0, "categories": 0, "rules": 0}
    data_dir = config.BACKEND_DIR / "data"

    # 1. Seed DepartmentDirectory if empty
    dept_count = int(db.query(func.count(models.DepartmentDirectory.department_id)).scalar() or 0)
    dept_dir_path = data_dir / "department_directory.csv"
    if dept_count == 0 and dept_dir_path.exists():
        with dept_dir_path.open("r", encoding="utf-8-sig", newline="") as handle:
            for row in csv.DictReader(handle):
                did = (row.get("department_id") or "").strip()
                dname = (row.get("department_name") or "").strip()
                if not did or not dname:
                    continue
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
                        is_real_contact=_parse_bool(row.get("is_real_contact"), False),
                        notes=(row.get("notes") or "").strip() or None,
                    )
                )
                counts["departments"] += 1
        db.flush()

    # 2. Seed GrievanceCategoryMaster if empty
    cat_count = int(db.query(func.count(models.GrievanceCategoryMaster.category_id)).scalar() or 0)
    cat_master_path = data_dir / "grievance_category_master.csv"
    valid_depts = {d for (d,) in db.query(models.DepartmentDirectory.department_id).all()}
    if cat_count == 0 and cat_master_path.exists():
        with cat_master_path.open("r", encoding="utf-8-sig", newline="") as handle:
            for row in csv.DictReader(handle):
                cid = (row.get("category_id") or "").strip()
                cname = (row.get("category") or "").strip()
                did = (row.get("responsible_department_id") or "").strip()
                if not cid or not cname:
                    continue
                db.add(
                    models.GrievanceCategoryMaster(
                        category_id=cid[:32],
                        category=cname[:160],
                        subcategory=(row.get("subcategory") or "").strip()[:220] or None,
                        responsible_department_id=did if did in valid_depts else None,
                        responsible_department=(row.get("responsible_department") or "").strip()[:220] or None,
                        default_assignee=(row.get("default_assignee") or "").strip()[:220] or None,
                        sla_days=max(1, int(float(row.get("sla_days") or 3))) if row.get("sla_days") else 3,
                        sensitive=_parse_bool(row.get("sensitive"), False),
                        identity_hiding=_parse_bool(row.get("identity_hiding"), False),
                        default_priority=(row.get("default_priority") or "").strip()[:40] or "MEDIUM",
                        auto_resolution_allowed=_parse_bool(row.get("auto_resolution_allowed"), True),
                        policy_note=(row.get("policy_note") or "").strip() or None,
                    )
                )
                counts["categories"] += 1
        db.flush()

    # 3. Seed base Policy V1 & live `category_policy_rules` if empty
    has_rules = int(db.query(func.count(models.CategoryPolicyRule.category_id)).scalar() or 0)
    has_active_version = (
        db.query(models.PolicyVersion.id)
        .filter(models.PolicyVersion.status.in_(["ACTIVE", "SUPERSEDED"]))
        .first()
    )
    if has_rules == 0:
        master_rows = db.query(models.GrievanceCategoryMaster).order_by(models.GrievanceCategoryMaster.category_id.asc()).all()
        dept_map = {
            d.department_id: d.department_name
            for d in db.query(models.DepartmentDirectory).all()
        }
        v1_rules_summary: list[dict[str, Any]] = []
        fallback_dept = next(iter(dept_map.keys()), None)
        for m in master_rows:
            did = m.responsible_department_id or fallback_dept
            if not did:
                continue
            dname = dept_map.get(did) or m.responsible_department or did
            sla_days = max(1, int(m.sla_days or 3))
            db.add(
                models.CategoryPolicyRule(
                    category_id=m.category_id,
                    category_name=m.category,
                    subcategory=m.subcategory,
                    department_id=did,
                    department_name=dname,
                    default_assignee=m.default_assignee,
                    default_priority=m.default_priority,
                    auto_resolution_allowed=bool(m.auto_resolution_allowed),
                    policy_note=m.policy_note,
                    sla_days=sla_days,
                    sensitive=bool(m.sensitive),
                    identity_hiding=bool(m.identity_hiding),
                    required_fields_json=[],
                    evidence_mode="default",
                    supervisor_escalation_hours=24,
                    senior_escalation_hours=12,
                    policy_version=1,
                )
            )
            counts["rules"] += 1
            v1_rules_summary.append(
                {
                    "category_id": m.category_id,
                    "category_name": m.category,
                    "department_id": did,
                    "sla_days": sla_days,
                    "sensitive": bool(m.sensitive),
                    "identity_hiding": bool(m.identity_hiding),
                    "required_fields": [],
                }
            )
        if not has_active_version and v1_rules_summary:
            v1_payload = {
                "version": 1,
                "source": "grievance_category_master.csv",
                "rules_count": len(v1_rules_summary),
            }
            db.add(
                models.PolicyVersion(
                    version=1,
                    version_tag="V1",
                    status="ACTIVE",
                    payload_json=v1_payload,
                    checksum=_canonical_checksum(v1_payload),
                    migrated_cases_count=0,
                )
            )

    if counts["departments"] or counts["categories"] or counts["rules"]:
        db.commit()
    return counts


def get_active_policy(db: Session) -> dict[str, Any]:
    """Return active policy version and all live category rules/schemas straight from PostgreSQL."""
    seed_policy_catalog_if_empty(db)
    active = (
        db.query(models.PolicyVersion)
        .filter(models.PolicyVersion.status == "ACTIVE")
        .order_by(models.PolicyVersion.version.desc(), models.PolicyVersion.id.desc())
        .first()
    )
    rules = (
        db.query(models.CategoryPolicyRule)
        .order_by(models.CategoryPolicyRule.category_id.asc())
        .all()
    )
    field_rows = (
        db.query(models.PolicyFieldDefinition)
        .order_by(models.PolicyFieldDefinition.field_id.asc())
        .all()
    )
    dept_count = int(db.query(func.count(models.DepartmentDirectory.department_id)).scalar() or 0)
    local_count = int(db.query(func.count(models.PolicyLocalRule.id)).scalar() or 0)
    active_ver = int(active.version) if active else 1
    return {
        "active_version": active_ver,
        "version_tag": active.version_tag if active else f"V{active_ver}",
        "applied_at": active.applied_at if active else None,
        "departments_count": dept_count,
        "local_rules_count": local_count,
        "fields_count": len(field_rows),
        "fields": [
            {
                "name": f.field_id,
                "label": f.prompt,
                "type": f.field_type,
                "constraint": f.constraint_raw,
                "required": True,
                "placeholder": f.constraint_raw or None,
            }
            for f in field_rows
        ],
        "rules": [
            {
                "category_id": r.category_id,
                "category_name": r.category_name,
                "subcategory": r.subcategory,
                "department_id": r.department_id,
                "department_name": r.department_name,
                "default_assignee": r.default_assignee,
                "sla_days": int(r.sla_days),
                "sensitive": bool(r.sensitive),
                "identity_hiding": bool(r.identity_hiding),
                "auto_resolution_allowed": bool(r.auto_resolution_allowed),
                "required_fields_json": list(r.required_fields_json or []),
                "evidence_mode": r.evidence_mode or "default",
                "supervisor_escalation_hours": int(r.supervisor_escalation_hours or 24),
                "senior_escalation_hours": int(r.senior_escalation_hours or 12),
                "escalation_hours": f"{int(r.supervisor_escalation_hours or 24)}|{int(r.senior_escalation_hours or 12)}",
                "policy_version": int(r.policy_version),
                "updated_at": r.updated_at,
            }
            for r in rules
        ],
    }


def get_policy_history(db: Session) -> list[dict[str, Any]]:
    seed_policy_catalog_if_empty(db)
    rows = (
        db.query(models.PolicyVersion)
        .order_by(models.PolicyVersion.applied_at.desc(), models.PolicyVersion.id.desc())
        .all()
    )
    return [
        {
            "id": r.id,
            "version": int(r.version),
            "version_tag": r.version_tag,
            "status": r.status,
            "checksum": r.checksum,
            "error_message": r.error_message,
            "migrated_cases_count": int(r.migrated_cases_count or 0),
            "payload_json": dict(r.payload_json or {}),
            "applied_at": r.applied_at,
        }
        for r in rows
    ]


def _canonical_category_group(category_id: Optional[str], category_name: Optional[str]) -> Optional[str]:
    cid = (category_id or "").strip().upper()
    if cid in {"C001", "C002"}:
        return "roads"
    if cid in {"C003", "C004", "C005"}:
        return "water"
    if cid in {"C006", "C007"}:
        return "sanitation"
    if cid == "C008":
        return "drainage"
    if cid in {"C009", "C010"}:
        return "electricity"
    if cid in {"C011", "C012", "C030"}:
        return "health"
    if cid == "C016":
        return "municipal"

    text = (category_name or "").strip().lower()
    if not text:
        return None
    if any(k in text for k in ("road", "pothole", "bridge", "civil patchwork", "infrastructure")):
        return "roads"
    if any(k in text for k in ("water", "pipeline")):
        return "water"
    if any(k in text for k in ("drain", "flood")):
        return "drainage"
    if any(k in text for k in ("sanitation", "waste", "garbage")):
        return "sanitation"
    if any(k in text for k in ("street light", "streetlight", "electric", "grid", "power")):
        return "electricity"
    if any(k in text for k in ("health", "hospital")):
        return "health"
    if any(k in text for k in ("municipal", "public park")):
        return "municipal"
    return None


def resolve_live_rule(
    db: Session,
    *,
    category_id: Optional[str] = None,
    category_name: Optional[str] = None,
) -> Optional[models.CategoryPolicyRule]:
    """Query `category_policy_rules` live from DB for immediate zero-restart effect on intake."""
    if category_id:
        rule = (
            db.query(models.CategoryPolicyRule)
            .filter(models.CategoryPolicyRule.category_id == category_id.strip())
            .first()
        )
        if rule:
            return rule
    if category_name:
        cleaned = category_name.strip().lower()
        rules = (
            db.query(models.CategoryPolicyRule)
            .order_by(
                models.CategoryPolicyRule.policy_version.desc(),
                models.CategoryPolicyRule.updated_at.desc(),
                models.CategoryPolicyRule.category_id.asc(),
            )
            .all()
        )
        exact = next((r for r in rules if r.category_name.strip().lower() == cleaned), None)
        if exact:
            return exact
        # Flexible alias match (e.g. "Water Supply & Drainage" -> "Water Supply")
        partial = next(
            (
                r
                for r in rules
                if r.category_name.strip().lower() in cleaned or cleaned in r.category_name.strip().lower()
            ),
            None,
        )
        if partial:
            return partial
        target_group = _canonical_category_group(None, category_name)
        if target_group:
            grouped = next(
                (
                    r
                    for r in rules
                    if _canonical_category_group(r.category_id, r.category_name) == target_group
                ),
                None,
            )
            if grouped:
                return grouped
    return None


def record_malformed_policy_attempt(
    db: Session,
    *,
    raw_preview: str,
    error_message: str,
) -> None:
    """Record a malformed policy JSON submission cleanly as REJECTED without touching active rules."""
    db.rollback()
    checksum = hashlib.sha256((raw_preview or "").encode("utf-8", errors="replace")).hexdigest()
    db.add(
        models.PolicyVersion(
            version=0,
            version_tag="V0",
            status="REJECTED",
            payload_json={"raw_preview": (raw_preview or "")[:1500]},
            checksum=checksum,
            error_message=error_message[:1000],
            migrated_cases_count=0,
        )
    )
    db.commit()


def _record_rejected_version(
    db: Session,
    *,
    version_int: int,
    raw_payload: dict[str, Any],
    checksum: str,
    error_message: str,
) -> None:
    """Persist rejected policy attempt cleanly without touching active rules."""
    db.rollback()
    db.add(
        models.PolicyVersion(
            version=version_int,
            version_tag=f"V{version_int}",
            status="REJECTED",
            payload_json=raw_payload,
            checksum=checksum,
            error_message=error_message[:1000],
            migrated_cases_count=0,
        )
    )
    db.commit()


def _extract_rule_updates(raw_payload: dict[str, Any]) -> list[dict[str, Any]]:
    raw_list = raw_payload.get("rules") if isinstance(raw_payload.get("rules"), list) else raw_payload.get("updates")
    if raw_list is not None:
        if not isinstance(raw_list, list) or len(raw_list) == 0:
            raise ValueError("'rules' must be a non-empty array of category policy updates.")
        return raw_list
    return [raw_payload]


def apply_live_policy_update(
    db: Session,
    raw_payload: dict[str, Any],
    *,
    actor: str = "ADMIN_POLICY_MANAGER",
) -> dict[str, Any]:
    """Validate, version-check, apply atomically, and migrate existing open cases in-place."""
    if not isinstance(raw_payload, dict):
        raise HTTPException(status_code=400, detail="Policy update payload must be a JSON object.")

    seed_policy_catalog_if_empty(db)
    checksum = _canonical_checksum(raw_payload)

    if "version" not in raw_payload or raw_payload.get("version") in (None, ""):
        err = "Missing mandatory 'version' key in policy update payload."
        _record_rejected_version(db, version_int=0, raw_payload=raw_payload, checksum=checksum, error_message=err)
        raise HTTPException(status_code=400, detail=err)

    try:
        version_int = _parse_version_number(raw_payload.get("version"))
    except ValueError as exc:
        err = str(exc)
        _record_rejected_version(db, version_int=0, raw_payload=raw_payload, checksum=checksum, error_message=err)
        raise HTTPException(status_code=400, detail=err) from exc

    # 1. Idempotency check BEFORE order rejection so re-running V2 returns 200 ALREADY_APPLIED cleanly
    existing_applied = (
        db.query(models.PolicyVersion)
        .filter(
            models.PolicyVersion.version == version_int,
            models.PolicyVersion.status.in_(["ACTIVE", "SUPERSEDED"]),
        )
        .order_by(models.PolicyVersion.id.desc())
        .first()
    )
    if existing_applied is not None:
        if existing_applied.checksum == checksum:
            return {
                "status": "ALREADY_APPLIED",
                "version": version_int,
                "version_tag": f"V{version_int}",
                "migrated_cases_count": 0,
                "new_department": None,
                "new_department_id": None,
                "new_sla_days": None,
                "new_required_fields": [],
                "idempotent_skip": True,
                "message": "Version already active; no duplicate changes or work orders created.",
            }
        active_row = (
            db.query(models.PolicyVersion)
            .filter(models.PolicyVersion.status == "ACTIVE")
            .order_by(models.PolicyVersion.version.desc())
            .first()
        )
        next_ver = (int(active_row.version) + 1) if active_row else (version_int + 1)
        err = f"Version V{version_int} was already applied with a different payload; submit V{next_ver} instead."
        _record_rejected_version(db, version_int=version_int, raw_payload=raw_payload, checksum=checksum, error_message=err)
        raise HTTPException(status_code=400, detail=err)

    # 2. Strict Sequential Version Ordering (V2 -> V3 -> V4)
    active_version_row = (
        db.query(models.PolicyVersion)
        .filter(models.PolicyVersion.status == "ACTIVE")
        .order_by(models.PolicyVersion.version.desc(), models.PolicyVersion.id.desc())
        .first()
    )
    current_active = int(active_version_row.version) if active_version_row else 0
    if version_int != current_active + 1:
        err = (
            f"Version order skipped: active version is V{current_active}, "
            f"expected V{current_active + 1} before applying V{version_int}."
        )
        _record_rejected_version(db, version_int=version_int, raw_payload=raw_payload, checksum=checksum, error_message=err)
        raise HTTPException(status_code=400, detail=err)

    # 3. Validate all rule updates strictly
    try:
        raw_rules = _extract_rule_updates(raw_payload)
        dept_rows = {
            d.department_id: d
            for d in db.query(models.DepartmentDirectory).all()
        }
        validated_rules: list[dict[str, Any]] = []
        for idx, item in enumerate(raw_rules, start=1):
            if not isinstance(item, dict):
                raise ValueError(f"Rule entry #{idx} must be a JSON object.")
            for required_key in ("category_id", "department_id", "sla_days"):
                if required_key not in item or item.get(required_key) in (None, ""):
                    raise ValueError(f"Missing mandatory '{required_key}' in rule #{idx}.")

            category_id = str(item["category_id"]).strip()[:32]
            department_id = str(item["department_id"]).strip()[:32]
            if department_id not in dept_rows:
                raise ValueError(f"department_id '{department_id}' does not exist in department_directory.")

            raw_sla = item["sla_days"]
            if isinstance(raw_sla, bool):
                raise ValueError("sla_days must be a positive integer.")
            try:
                sla_days = int(raw_sla)
            except (TypeError, ValueError) as exc:
                raise ValueError(f"Invalid sla_days value '{raw_sla}'. Must be an integer > 0.") from exc
            if sla_days <= 0:
                raise ValueError(f"sla_days must be greater than 0 (received {sla_days}).")

            required_fields = _normalize_required_fields(item.get("required_fields"))
            existing_rule = (
                db.query(models.CategoryPolicyRule)
                .filter(models.CategoryPolicyRule.category_id == category_id)
                .first()
            )
            existing_master = (
                db.query(models.GrievanceCategoryMaster)
                .filter(models.GrievanceCategoryMaster.category_id == category_id)
                .first()
            )
            category_name = (
                str(item.get("category_name") or item.get("category") or "").strip()
                or (existing_rule.category_name if existing_rule else None)
                or (existing_master.category if existing_master else None)
                or category_id
            )[:160]

            sensitive = _parse_bool(
                item.get("sensitive"),
                default=(existing_rule.sensitive if existing_rule else (existing_master.sensitive if existing_master else False)),
            )
            identity_hiding = _parse_bool(
                item.get("identity_hiding"),
                default=(existing_rule.identity_hiding if existing_rule else (existing_master.identity_hiding if existing_master else False)),
            )
            validated_rules.append(
                {
                    "category_id": category_id,
                    "category_name": category_name,
                    "department_id": department_id,
                    "department_name": dept_rows[department_id].department_name,
                    "sla_days": sla_days,
                    "sensitive": sensitive,
                    "identity_hiding": identity_hiding,
                    "required_fields": required_fields,
                }
            )
    except ValueError as exc:
        err = str(exc)
        _record_rejected_version(db, version_int=version_int, raw_payload=raw_payload, checksum=checksum, error_message=err)
        raise HTTPException(status_code=400, detail=err) from exc

    # 4. Atomic apply + open case migration (zero duplicate work orders)
    migrated_ids: set[int] = set()
    try:
        if active_version_row is not None:
            active_version_row.status = "SUPERSEDED"

        for spec in validated_rules:
            rule = (
                db.query(models.CategoryPolicyRule)
                .filter(models.CategoryPolicyRule.category_id == spec["category_id"])
                .first()
            )
            if rule is None:
                rule = models.CategoryPolicyRule(
                    category_id=spec["category_id"],
                    category_name=spec["category_name"],
                    department_id=spec["department_id"],
                    department_name=spec["department_name"],
                    sla_days=spec["sla_days"],
                    sensitive=spec["sensitive"],
                    identity_hiding=spec["identity_hiding"],
                    required_fields_json=spec["required_fields"],
                    policy_version=version_int,
                )
                db.add(rule)
            else:
                rule.category_name = spec["category_name"]
                rule.department_id = spec["department_id"]
                rule.department_name = spec["department_name"]
                rule.sla_days = spec["sla_days"]
                rule.sensitive = spec["sensitive"]
                rule.identity_hiding = spec["identity_hiding"]
                rule.required_fields_json = spec["required_fields"]
                rule.policy_version = version_int

            # Sync Category Master row too so downstream RAG/SLA predictors align cleanly
            master_row = (
                db.query(models.GrievanceCategoryMaster)
                .filter(models.GrievanceCategoryMaster.category_id == spec["category_id"])
                .first()
            )
            if master_row is not None:
                master_row.responsible_department_id = spec["department_id"]
                master_row.responsible_department = spec["department_name"]
                master_row.sla_days = spec["sla_days"]
                master_row.sensitive = spec["sensitive"]
                master_row.identity_hiding = spec["identity_hiding"]

            # Migrate matching open/in-progress grievances only (leave RESOLVED/CLOSED untouched)
            cat_lower = spec["category_name"].strip().lower()
            spec_group = _canonical_category_group(spec["category_id"], spec["category_name"])
            open_grievances = (
                db.query(models.Grievance)
                .filter(models.Grievance.status.notin_(list(_RESOLVED_STATUSES)))
                .all()
            )
            mapped_auth = _map_department_to_authority(
                db,
                department_id=spec["department_id"],
                department_name=spec["department_name"],
                sensitive=spec["sensitive"],
            )

            for g in open_grievances:
                g_cat_id = (g.category_id or "").strip()
                g_cat_lower = (g.category or "").strip().lower()
                g_group = _canonical_category_group(None, g.category)
                matches_category = (
                    (g_cat_id and g_cat_id == spec["category_id"])
                    or (
                        not g_cat_id
                        and (
                            g_cat_lower == cat_lower
                            or (g_cat_lower and (cat_lower in g_cat_lower or g_cat_lower in cat_lower))
                            or (spec_group is not None and g_group == spec_group)
                        )
                    )
                )
                if not matches_category:
                    continue

                old_dept = g.department_id or (g.triage.assigned_authority_id if g.triage else None) or "UNASSIGNED"
                old_deadline = g.sla_deadline or (g.triage.sla_due_at if g.triage else None)
                base_created_at = g.original_created_at or g.created_at or datetime.utcnow()
                new_deadline = base_created_at + timedelta(days=spec["sla_days"])

                g.category_id = spec["category_id"]
                g.department_id = spec["department_id"]
                g.policy_version_applied = version_int
                g.sla_deadline = new_deadline
                if int(getattr(g, "escalation_level", 1) or 1) <= 1 and int(getattr(g, "reopen_count", 0) or 0) == 0:
                    g.current_sla_deadline = new_deadline
                    if mapped_auth is not None:
                        g.current_owner_name = mapped_auth.head_title[:160]
                        if mapped_auth.contact_email:
                            g.current_owner_email = mapped_auth.contact_email[:180]
                missing_fields = _compute_missing_fields(spec["required_fields"], g.custom_fields_json)
                g.missing_fields_json = missing_fields
                flag_modified(g, "missing_fields_json")

                existing_wo_id: Optional[str] = None
                if g.triage is not None:
                    existing_wo_id = g.triage.work_order_id
                    old_auth_id = g.triage.assigned_authority_id
                    if mapped_auth is not None:
                        g.triage.assigned_authority_id = mapped_auth.id
                        if old_auth_id != mapped_auth.id:
                            g.triage.assigned_officer_name = mapped_auth.head_title
                            g.triage.assigned_officer_role = f"Policy V{version_int} Owner"
                    g.triage.sla_due_at = new_deadline
                    g.triage.sla_eta = f"{spec['sla_days']}d Policy V{version_int} SLA"
                    if spec["sensitive"] and g.triage.tier != "TYPE_1_SENSITIVE":
                        g.triage.tier = "TYPE_1_SENSITIVE"
                        g.triage.tier_label = "Tier 1 · Sensitive (Policy Escalated)"
                        g.status = "HUMAN_REVIEW"
                        g.priority = "Critical"

                # Update root incident metadata/work order reference in-place without minting a second WO
                membership = g.incident_membership
                root_inc_id = membership.root_incident_id if membership else g.root_incident_id
                if membership and membership.root_incident and existing_wo_id is None:
                    existing_wo_id = membership.root_incident.work_order_id
                if membership and membership.root_incident:
                    membership.root_incident.updated_at = datetime.utcnow()

                missing_names = [f["name"] for f in missing_fields]
                msg = (
                    f"Migrated {format_ticket_code(g.id)} to Policy V{version_int}: "
                    f"department {old_dept} -> {spec['department_id']} ({spec['department_name']}), "
                    f"SLA deadline recalculated to {new_deadline.isoformat(timespec='minutes')}Z"
                    + (f" (WO {existing_wo_id} updated in-place)" if existing_wo_id else "")
                    + (f"; requested missing schema field(s): {', '.join(missing_names)}." if missing_names else ".")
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
                            "policy_version": version_int,
                            "category_id": spec["category_id"],
                            "old_department": old_dept,
                            "new_department_id": spec["department_id"],
                            "new_department_name": spec["department_name"],
                            "old_sla_deadline": old_deadline.isoformat() if old_deadline else None,
                            "new_sla_deadline": new_deadline.isoformat(),
                            "work_order_preserved": existing_wo_id,
                            "missing_fields": missing_names,
                        },
                    )
                )
                db.add(
                    models.GrievanceAction(
                        grievance_id=g.id,
                        actor=actor,
                        action="POLICY_MIGRATED",
                        details={
                            "policy_version": version_int,
                            "old_department": old_dept,
                            "new_department_id": spec["department_id"],
                            "new_sla_days": spec["sla_days"],
                            "work_order_id": existing_wo_id,
                            "missing_fields": missing_names,
                        },
                    )
                )
                migrated_ids.add(g.id)

        db.add(
            models.PolicyVersion(
                version=version_int,
                version_tag=f"V{version_int}",
                status="ACTIVE",
                payload_json=raw_payload,
                checksum=checksum,
                migrated_cases_count=len(migrated_ids),
            )
        )
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        logger.exception("live_policy_apply_failed version=V%s", version_int)
        _record_rejected_version(
            db,
            version_int=version_int,
            raw_payload=raw_payload,
            checksum=checksum,
            error_message=f"Transaction aborted cleanly: {type(exc).__name__}",
        )
        raise HTTPException(status_code=500, detail="Could not apply live policy update cleanly; previous policy retained.") from exc

    invalidate_analytics_cache()
    first = validated_rules[0]
    return {
        "status": "APPLIED",
        "version": version_int,
        "version_tag": f"V{version_int}",
        "migrated_cases_count": len(migrated_ids),
        "new_department": first["department_name"],
        "new_department_id": first["department_id"],
        "new_sla_days": first["sla_days"],
        "new_required_fields": first["required_fields"],
        "idempotent_skip": False,
        "message": (
            f"Applied Policy V{version_int} ({first['category_id']} -> {first['department_name']}, "
            f"SLA {first['sla_days']}d). Migrated {len(migrated_ids)} open ticket(s) in-place."
        ),
    }


def supplement_missing_fields(
    db: Session,
    *,
    grievance: models.Grievance,
    submitted_fields: dict[str, Any],
    actor: str,
) -> models.Grievance:
    """Allow citizen/officer to supplement newly required Policy schema fields without changing ticket ID."""
    if not isinstance(submitted_fields, dict) or not submitted_fields:
        raise HTTPException(status_code=400, detail="Provide at least one field in 'custom_fields'.")

    existing_custom = dict(grievance.custom_fields_json or {})
    updated_keys: list[str] = []
    for raw_k, raw_v in submitted_fields.items():
        key = str(raw_k or "").strip()[:80]
        if not key:
            continue
        if raw_v is None or (isinstance(raw_v, str) and not raw_v.strip()):
            continue
        val_clean = raw_v.strip()[:1000] if isinstance(raw_v, str) else raw_v
        existing_custom[key] = val_clean
        updated_keys.append(key)

    if not updated_keys:
        raise HTTPException(status_code=400, detail="Submitted field values cannot be blank.")

    grievance.custom_fields_json = existing_custom
    flag_modified(grievance, "custom_fields_json")

    if grievance.triage is not None:
        landmark_val = existing_custom.get("nearest_landmark") or existing_custom.get("landmark")
        if isinstance(landmark_val, str) and landmark_val.strip():
            grievance.triage.landmark = landmark_val.strip()[:240]

    from app.services.live_policy_lab import load_active_field_defs_from_db, validate_answers_against_fields

    # Recompute remaining missing / invalid fields against active field definitions
    live_rule = resolve_live_rule(
        db,
        category_id=grievance.category_id,
        category_name=grievance.category,
    )
    field_defs = load_active_field_defs_from_db(db)
    req_dicts = (
        list(live_rule.required_fields_json or [])
        if live_rule is not None and (live_rule.required_fields_json or [])
        else list(grievance.missing_fields_json or [])
    )
    req_names = [f["name"] for f in req_dicts if isinstance(f, dict) and f.get("name")]

    if field_defs and req_names and any(k in field_defs for k in updated_keys):
        # Validate newly submitted answers strictly against active fields.csv rules
        subset_ids = [k for k in updated_keys if k in field_defs]
        check_submitted = validate_answers_against_fields(subset_ids, field_defs, submitted_fields)
        if check_submitted["invalid"]:
            first_err = check_submitted["invalid"][0]["reason"]
            raise HTTPException(status_code=400, detail=first_err)
        full_check = validate_answers_against_fields(req_names, field_defs, existing_custom)
        remaining = full_check["followup_required"]
        invalid_left = full_check["invalid"]
    else:
        remaining = _compute_missing_fields(req_dicts, existing_custom)
        invalid_left = []

    grievance.missing_fields_json = remaining
    grievance.invalid_fields_json = invalid_left
    if grievance.citizen_reply_status in {"AWAITING_REPLY", "REMINDER_SENT", "NEEDS_HUMAN_ATTENTION"}:
        grievance.citizen_reply_status = "REPLIED"
        grievance.awaiting_reply_since = None
    flag_modified(grievance, "missing_fields_json")
    flag_modified(grievance, "invalid_fields_json")

    safe_actor = "PROTECTED_CITIZEN" if grievance.identity_protected and "@" in (actor or "") else actor
    membership = grievance.incident_membership
    root_inc_id = membership.root_incident_id if membership else grievance.root_incident_id
    ver = grievance.policy_version_applied or (int(live_rule.policy_version) if live_rule else 1)
    db.add(
        models.GrievanceEvent(
            grievance_id=grievance.id,
            root_incident_id=root_inc_id,
            event_type="SCHEMA_FIELD_PROVIDED",
            actor=safe_actor,
            previous_status=grievance.status,
            new_status=grievance.status,
            message=(
                f"{'Protected reporter' if grievance.identity_protected else 'Citizen'} supplemented Policy V{ver} field(s) ({', '.join(updated_keys)}) "
                f"for {format_ticket_code(grievance.id)} cleanly with zero ticket replacement."
            ),
            event_metadata={
                "policy_version": ver,
                "provided_fields": updated_keys,
                "remaining_missing": [f["name"] for f in remaining],
            },
        )
    )
    db.add(
        models.GrievanceAction(
            grievance_id=grievance.id,
            actor=safe_actor,
            action="SCHEMA_FIELD_PROVIDED",
            details={
                "policy_version": ver,
                "provided_fields": updated_keys,
                "remaining_missing_count": len(remaining),
            },
        )
    )
    db.commit()
    db.refresh(grievance)
    return grievance
