from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.resilience import rate_limit
from app.db.connection import get_db
from app.services.authority_service import get_cached_public_authorities
from app.services.gemini_service import generate_solution
from app.services.triage_service import classify_grievance


router = APIRouter(prefix="/ai", tags=["AI"])


class GrievanceRequest(BaseModel):
    text: str = Field(min_length=1, max_length=5000)
    category: str = Field(default="General", max_length=100)


@router.post(
    "/classify",
    dependencies=[Depends(rate_limit("ai-classify", max_requests=30, window_seconds=60))],
)
def classify_grievance_route(req: GrievanceRequest, db: Session = Depends(get_db)):
    authorities = get_cached_public_authorities(db)
    return classify_grievance(req.text, authorities=authorities or None)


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
