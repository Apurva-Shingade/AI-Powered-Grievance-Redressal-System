from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator


class GrievanceCreate(BaseModel):
    description: str = Field(min_length=1, max_length=5000)
    ward: Optional[str] = Field(default=None, max_length=180)
    landmark: Optional[str] = Field(default=None, max_length=240)
    pin_code: Optional[str] = Field(default=None, max_length=20)
    region: Optional[str] = Field(default=None, max_length=150)
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)
    source: Literal["Web Portal", "Voice Dictation"] = "Web Portal"
    language: Literal["en", "hi", "mr"] = "en"

    @field_validator("description")
    @classmethod
    def require_nonblank_description(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Description cannot be blank")
        return cleaned


class GrievanceResponse(BaseModel):
    id: int
    ticket_id: Optional[str] = None
    description: str
    category: Optional[str] = None
    priority: Optional[str] = None
    region: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    solution: Optional[str] = None
    status: str = "Pending"
    created_at: datetime
    tier: Optional[str] = None
    tier_label: Optional[str] = None
    title: Optional[str] = None
    assigned_authority_id: Optional[str] = None
    assigned_authority_name: Optional[str] = None
    assigned_rank: Optional[float] = None
    transfer_history: list[dict] = Field(default_factory=list)
    ward: Optional[str] = None
    landmark: Optional[str] = None
    pin_code: Optional[str] = None
    source: Optional[str] = None
    language: Optional[str] = None
    ai_reasoning: Optional[str] = None
    confidence: Optional[float] = None
    action_plan: Optional[str] = None
    work_order_id: Optional[str] = None
    sla_eta: Optional[str] = None
    transferred_at: Optional[datetime] = None
    sla_due_at: Optional[datetime] = None
    resolved_at: Optional[datetime] = None
    checklist: list[dict] = Field(default_factory=list)
    solved_by_local_body: bool = False
    resolution_note: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class StatusUpdate(BaseModel):
    status: str = Field(min_length=1, max_length=50)
    resolution_note: Optional[str] = Field(default=None, max_length=2000)


class TransferCreate(BaseModel):
    authority_id: str = Field(min_length=1, max_length=80)
    note: str = Field(default="", max_length=1000)


class ChecklistUpdate(BaseModel):
    completed: bool


class AuthorityCreate(BaseModel):
    id: Optional[str] = Field(default=None, max_length=80)
    rank: float = Field(ge=1, le=100)
    tier_level: Literal["DISTRICT", "TAHSIL", "LOCAL_BODY"]
    parent_authority_id: Optional[str] = Field(default=None, max_length=80)
    name: str = Field(min_length=1, max_length=180)
    department: str = Field(min_length=1, max_length=220)
    jurisdiction: str = Field(min_length=1, max_length=300)
    head_title: str = Field(min_length=1, max_length=160)
    contact_email: str = Field(min_length=3, max_length=180)
    sla_hours: int = Field(ge=1, le=8760)
    equipment_status: Optional[str] = Field(default=None, max_length=1000)
    is_apex: bool = False
    active: bool = True

    @field_validator("name", "department", "jurisdiction", "head_title", "contact_email")
    @classmethod
    def trim_text(cls, value: str) -> str:
        return value.strip()


class AuthorityUpdate(BaseModel):
    rank: Optional[float] = Field(default=None, ge=1, le=100)
    tier_level: Optional[Literal["DISTRICT", "TAHSIL", "LOCAL_BODY"]] = None
    parent_authority_id: Optional[str] = Field(default=None, max_length=80)
    name: Optional[str] = Field(default=None, min_length=1, max_length=180)
    department: Optional[str] = Field(default=None, min_length=1, max_length=220)
    jurisdiction: Optional[str] = Field(default=None, min_length=1, max_length=300)
    head_title: Optional[str] = Field(default=None, min_length=1, max_length=160)
    contact_email: Optional[str] = Field(default=None, min_length=3, max_length=180)
    sla_hours: Optional[int] = Field(default=None, ge=1, le=8760)
    equipment_status: Optional[str] = Field(default=None, max_length=1000)
    active: Optional[bool] = None


class AuthorityRankItem(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    rank: float = Field(ge=1, le=100)


class AuthorityRankBatchUpdate(BaseModel):
    ranks: list[AuthorityRankItem] = Field(min_length=1, max_length=100)


class ActionResponse(BaseModel):
    id: int
    grievance_id: int
    actor: str
    action: str
    details: dict
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)
