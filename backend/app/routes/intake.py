import secrets

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.resilience import rate_limit
from app.db import schemas
from app.db.connection import get_db
from app.services.authority_service import get_cached_public_authorities
from app.services.intake_service import draft_intake, refine_voice_transcript
from app.services.case_memory_service import find_precedents
from app.services.observability_service import observe_policy
from app.services.policy_gate import run_policy_gate
from app.services.triage_service import classify_grievance


router = APIRouter(prefix="/intake", tags=["Intake"])


@router.post(
    "/draft",
    response_model=schemas.IntakeDraftResponse,
    dependencies=[Depends(rate_limit("intake-draft", max_requests=20, window_seconds=60))],
)
def create_intake_draft(payload: schemas.IntakeDraftRequest, db: Session = Depends(get_db)):
    turns = [turn.model_dump() for turn in payload.conversation]
    turns.append({"role": "user", "content": payload.message})
    draft = draft_intake(turns, payload.language)

    authorities = get_cached_public_authorities(db)
    translated_triage = classify_grievance(draft["normalized_description"], authorities=authorities or None)
    original_triage = classify_grievance(draft["original_description"], authorities=authorities or None)
    triage = original_triage if original_triage["tier"] == "TYPE_1_SENSITIVE" else translated_triage
    with observe_policy(
        operation="intake.policy_gate",
        seed=payload.session_id or secrets.token_hex(20),
        category=triage.get("category"),
        tier=triage.get("tier"),
    ):
        triage, policy_result = run_policy_gate(
            triage,
            description=draft["normalized_description"],
            authorities=authorities,
            language=payload.language,
            session_id=payload.session_id,
            intake_ready=draft["ready_to_submit"],
        )
    draft["policy_version"] = policy_result.get("policy_version", "policy-gate-v1")
    draft["turn_count"] = policy_result.get("turn_count", 1)
    draft["ground_truth_case_id"] = policy_result.get("ground_truth_case_id")
    if draft["ready_to_submit"]:
        draft["triage"] = triage
        draft["precedent_count"] = len(find_precedents(db, draft["normalized_description"], limit=3))
    return draft


@router.post(
    "/clean-voice",
    response_model=schemas.VoiceCleanupResponse,
    dependencies=[Depends(rate_limit("intake-clean-voice", max_requests=40, window_seconds=60))],
)
def clean_voice_transcript_endpoint(payload: schemas.VoiceCleanupRequest):
    """Filter filler words, stutters, repeated chunks, and ASR typos from voice-dictated complaints."""
    return refine_voice_transcript(
        payload.raw_text,
        language=payload.language,
        use_ai=payload.use_ai,
    )
