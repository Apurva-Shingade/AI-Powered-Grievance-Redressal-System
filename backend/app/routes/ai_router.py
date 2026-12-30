import secrets
from typing import Literal, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.resilience import rate_limit
from app.db.connection import get_db
from app.services.authority_service import get_cached_public_authorities
from app.services.gemini_service import generate_solution
from app.services.live_policy_lab import resolve_effective_rule_for_case
from app.services.live_policy_manager import resolve_live_rule
from app.services.observability_service import observe_policy
from app.services.policy_gate import run_policy_gate
from app.services.translation_service import translate_to_english
from app.services.triage_service import classify_grievance, detect_language, localize_triage_result


router = APIRouter(prefix="/ai", tags=["AI"])


class GrievanceRequest(BaseModel):
    text: str = Field(min_length=1, max_length=5000)
    category: str = Field(default="General", max_length=100)
    language: Optional[Literal["en", "hi", "mr"]] = None
    taluka: Optional[str] = Field(default=None, max_length=120)
    session_id: Optional[str] = Field(default=None, min_length=8, max_length=80)


@router.post(
    "/classify",
    dependencies=[Depends(rate_limit("ai-classify", max_requests=30, window_seconds=60))],
)
def classify_grievance_route(req: GrievanceRequest, db: Session = Depends(get_db)):
    translation = translate_to_english(req.text, req.language)
    detected_lang = str(translation["detected_language"])
    english_text = str(translation["english_text"])
    translation_applied = bool(translation["translation_applied"])
    translation_method = str(translation["translation_method"])
    authorities = get_cached_public_authorities(db)
    triage = classify_grievance(english_text, authorities=authorities or None, region=req.taluka)
    original_triage = classify_grievance(req.text, authorities=authorities or None, region=req.taluka)
    if original_triage.get("tier") == "TYPE_1_SENSITIVE":
        triage = original_triage
    session_seed = req.session_id or f"classify-{secrets.token_hex(16)}"
    with observe_policy(
        operation="ai.classify.policy_gate",
        seed=session_seed,
        category=triage.get("category"),
        tier=triage.get("tier"),
    ):
        gated_triage, policy_result = run_policy_gate(
            triage,
            description=english_text,
            authorities=authorities,
            language=detected_lang,
            session_id=session_seed,
        )

    matched_policy_rule = None
    live_rule = resolve_live_rule(db, category_name=gated_triage.get("category"))
    if live_rule is not None:
        taluka_val = (req.taluka or "").strip() or None
        effective = resolve_effective_rule_for_case(
            db,
            category_id=live_rule.category_id,
            taluka=taluka_val,
        )
        matched_policy_rule = {
            "category_id": live_rule.category_id,
            "category_name": live_rule.category_name,
            "department_id": str(effective["department_id"]),
            "department_name": effective.get("department_name") or live_rule.department_name,
            "sla_days": int(effective["sla_days"]),
            "sensitive": bool(effective["sensitive"]),
            "identity_hiding": bool(effective["identity_hiding"]),
            "evidence_mode": str(effective.get("evidence_mode") or "default"),
            "policy_version": int(live_rule.policy_version),
            "required_fields": list(live_rule.required_fields_json or []),
        }
        if effective.get("sensitive") or effective.get("identity_protected"):
            gated_triage["tier"] = "TYPE_1_SENSITIVE"
            gated_triage["tierLabel"] = "Type 1 · Protected Human Review"
            gated_triage["priority"] = "Critical"

    localized = localize_triage_result(gated_triage, detected_lang)

    detected_departments: list[dict] = []
    if gated_triage.get("tier") in {"TYPE_1_SENSITIVE", "TYPE_2_AUTOMATED"} and not gated_triage.get("dismantled"):
        from app.services.task_orchestrator import _department_map, _fallback_multi_dept_specs

        dept_map = _department_map(db)
        specs = _fallback_multi_dept_specs(
            english_text,
            (req.taluka or "Nanded").strip() or "Nanded",
            dept_map,
            grievance_department_id=(matched_policy_rule or {}).get("department_id"),
        )
        for spec in specs:
            did = str(spec["owner_department_id"])
            dept_obj = dept_map.get(did)
            deps = list(spec.get("depends_on") or [])
            detected_departments.append(
                {
                    "ref_id": spec["ref_id"],
                    "department_id": did,
                    "department_name": dept_obj.department_name if dept_obj else did,
                    "title": spec["title"],
                    "initial_status": "BLOCKED" if deps else "READY",
                    "depends_on": deps,
                    "deadline_hours": int(spec.get("deadline_hours") or 24),
                }
            )

    return {
        **gated_triage,
        **localized,
        "matched_policy_rule": matched_policy_rule,
        "policy_version": policy_result.get("policy_version", "policy-gate-v1"),
        "ground_truth_case_id": policy_result.get("ground_truth_case_id"),
        "turn_count": policy_result.get("turn_count", 1),
        "security_action_blocked": bool(policy_result.get("security_action_blocked") or gated_triage.get("securityActionBlocked")),
        "security_signal_categories": list(policy_result.get("security_signal_categories") or gated_triage.get("securitySignalCategories") or []),
        "blocked_actions": list(policy_result.get("blocked_actions") or gated_triage.get("blockedActions") or []),
        "security_reason": policy_result.get("security_reason") or gated_triage.get("securityReason"),
        "dismantled": bool(gated_triage.get("dismantled")),
        "is_nonsense": bool(gated_triage.get("isNonsense")),
        "dismantled_reason": gated_triage.get("dismantledReason"),
        "detected_departments": detected_departments,
        "original_text": req.text,
        "english_text": english_text,
        "translated_description": english_text,
        "translation_applied": translation_applied,
        "translation_method": translation_method,
    }


@router.post(
    "/solution",
    dependencies=[Depends(rate_limit("ai-solution", max_requests=20, window_seconds=60))],
)
def generate_solution_route(req: GrievanceRequest):
    return {
        "solution": generate_solution(
            title=req.text[:74],
            description=req.text,
            category=req.category,
        )
    }
