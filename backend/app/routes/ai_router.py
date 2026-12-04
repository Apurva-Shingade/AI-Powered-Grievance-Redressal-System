from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.db.connection import get_db
from app.db.models import Authority
from app.services.gemini_service import generate_solution
from app.services.triage_service import classify_grievance


router = APIRouter(prefix="/ai", tags=["AI"])


class GrievanceRequest(BaseModel):
    text: str = Field(min_length=1, max_length=5000)
    category: str = Field(default="General", max_length=100)


@router.post("/classify")
def classify_grievance_route(req: GrievanceRequest, db: Session = Depends(get_db)):
    authorities = db.query(Authority).filter(Authority.active.is_(True)).all()
    result = classify_grievance(req.text, authorities=authorities or None)
    return result


@router.post("/solution")
def generate_solution_route(req: GrievanceRequest):
    return {
        "solution": generate_solution(
            title=req.text[:74],
            description=req.text,
            category=req.category,
        )
    }
