import secrets
from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.resilience import rate_limit
from app.db.connection import get_db
from app.services.authority_service import get_cached_public_authorities
from app.services.gemini_service import generate_solution
from app.services.observability_service import observe_policy
from app.services.policy_gate import run_policy_gate
from app.services.triage_service import classify_grievance


router = APIRouter(prefix="/ai", tags=["AI"])


class GrievanceRequest(BaseModel):
    text: str = Field(min_length=1, max_length=5000)
    category: str = Field(default="General", max_length=100)
    session_id: Optional[str] = Field(default=None, min_length=8, max_length=80)


@router.post(
    "/classify",
    dependencies=[Depends(rate_limit("ai-classify", max_requests=30, window_seconds=60))],
)
def classify_grievance_route(req: GrievanceRequest, db: Session = Depends(get_db)):
    authorities = get_cached_public_authorities(db)
    triage = classify_grievance(req.text, authorities=authorities or None)
    session_seed = req.session_id or f"classify-{secrets.token_hex(16)}"
    with observe_policy(
        operation="ai.classify.policy_gate",
        seed=session_seed,
        category=triage.get("category"),
        tier=triage.get("tier"),
    ):
        gated_triage, policy_result = run_policy_gate(
            triage,
            description=req.text,
            authorities=authorities,
            session_id=session_seed,
        )
    return {
        **gated_triage,
        "policy_version": policy_result.get("policy_version", "policy-gate-v1"),
        "ground_truth_case_id": policy_result.get("ground_truth_case_id"),
        "turn_count": policy_result.get("turn_count", 1),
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
