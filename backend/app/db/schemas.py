from datetime import datetime
from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator


class GrievanceCreate(BaseModel):
    description: str = Field(min_length=1, max_length=5000)
    normalized_description: Optional[str] = Field(default=None, max_length=5000)
    ward: Optional[str] = Field(default=None, max_length=180)
    landmark: Optional[str] = Field(default=None, max_length=240)
    pin_code: Optional[str] = Field(default=None, max_length=20)
    region: Optional[str] = Field(default=None, max_length=150)
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)
    source: Literal["Web Portal", "Voice Dictation"] = "Web Portal"
    language: Literal["en", "hi", "mr"] = "en"
    session_id: Optional[str] = Field(default=None, min_length=8, max_length=80)

    @field_validator("description")
    @classmethod
    def require_nonblank_description(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Description cannot be blank")
        return cleaned

    @field_validator("normalized_description")
    @classmethod
    def trim_normalized_description(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class IntakeTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=1200)

    @field_validator("content")
    @classmethod
    def require_nonblank_content(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Conversation messages cannot be blank")
        return cleaned


class IntakeDraftRequest(BaseModel):
    message: str = Field(min_length=1, max_length=1200)
    language: Literal["en", "hi", "mr"] = "en"
    session_id: Optional[str] = Field(default=None, min_length=8, max_length=80)
    conversation: list[IntakeTurn] = Field(default_factory=list, max_length=20)

    @field_validator("message")
    @classmethod
    def require_nonblank_message(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Message cannot be blank")
        return cleaned


class IntakeDraftResponse(BaseModel):
    language: Literal["en", "hi", "mr"]
    original_description: str
    normalized_description: str
    missing_details: list[Literal["issue", "location"]]
    ready_to_submit: bool
    assistant_message: str
    triage: Optional[dict[str, Any]] = None
    precedent_count: int = 0
    ground_truth_case_id: Optional[str] = None
    policy_version: str = "policy-gate-v1"
    turn_count: int = 0


class MatchMetadataResponse(BaseModel):
    semantic_score: float
    distance_km: Optional[float] = None
    hours_apart: float
    geo_match_mode: Optional[str] = None


class GrievanceEventResponse(BaseModel):
    id: int
    grievance_id: int
    root_incident_id: Optional[str] = None
    event_type: str
    actor: str
    previous_status: Optional[str] = None
    new_status: Optional[str] = None
    similarity_score: Optional[float] = None
    distance_km: Optional[float] = None
    hours_apart: Optional[float] = None
    message: str
    metadata: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class GrievanceResponse(BaseModel):
    id: int
    grievance_id: Optional[str] = None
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
    incident_work_order_id: Optional[str] = None
    sla_eta: Optional[str] = None
    transferred_at: Optional[datetime] = None
    sla_due_at: Optional[datetime] = None
    resolved_at: Optional[datetime] = None
    checklist: list[dict] = Field(default_factory=list)
    solved_by_local_body: bool = False
    resolution_note: Optional[str] = None
    root_incident_id: Optional[str] = None
    root_incident_numeric_id: Optional[int] = None
    incident_root_grievance_id: Optional[int] = None
    incident_member_count: int = 1
    is_grouped: bool = False
    linked_reports_count: int = 1
    match_metadata: Optional[MatchMetadataResponse] = None
    duplicate_score: Optional[float] = None
    duplicate_factors: list[str] = Field(default_factory=list)
    events: list[GrievanceEventResponse] = Field(default_factory=list)
    ground_truth_case_id: Optional[str] = None
    precedent_count: int = 0
    precedent_matches: list[dict[str, Any]] = Field(default_factory=list)
    audit_url: Optional[str] = None
    langfuse_trace_url: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class IncidentWorkOrderResponse(BaseModel):
    work_order_id: Optional[str] = None
    authority_id: Optional[str] = None
    authority_name: Optional[str] = None
    sla_eta: Optional[str] = None
    status: str


class IncidentLinkedGrievanceResponse(BaseModel):
    id: int
    grievance_id: str
    ticket_id: str
    title: Optional[str] = None
    description: str
    category: Optional[str] = None
    priority: Optional[str] = None
    status: str
    ward: Optional[str] = None
    region: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    assigned_authority_id: Optional[str] = None
    assigned_authority_name: Optional[str] = None
    is_root: bool = False
    semantic_score: Optional[float] = None
    distance_km: Optional[float] = None
    hours_apart: Optional[float] = None
    geo_match_mode: Optional[str] = None
    matched_factors: list[str] = Field(default_factory=list)
    created_at: datetime


class RootIncidentResponse(BaseModel):
    root_incident_id: str
    numeric_id: int
    root_grievance_id: int
    root_ticket_id: str
    status: str
    linked_reports_count: int
    category: Optional[str] = None
    ward: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    created_at: datetime
    updated_at: datetime
    work_order: IncidentWorkOrderResponse
    linked_grievances: list[IncidentLinkedGrievanceResponse] = Field(default_factory=list)


class IncidentStatusUpdate(BaseModel):
    status: str = Field(min_length=1, max_length=50)
    resolution_note: Optional[str] = Field(default=None, max_length=2000)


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


class SupervisorAlertResponse(BaseModel):
    id: int
    ticket_id: str
    alert_type: str
    threshold_percent: float
    authority_id: Optional[str] = None
    authority_name: Optional[str] = None
    category: Optional[str] = None
    status: Literal["OPEN", "ACKNOWLEDGED", "CLOSED"]
    sla_due_at: Optional[datetime] = None
    created_at: datetime
    acknowledged_at: Optional[datetime] = None


class MasterPolicyRowCreate(BaseModel):
    case_id: str = Field(min_length=1, max_length=60)
    description: str = Field(min_length=5, max_length=2000)
    category: str = Field(min_length=1, max_length=100)
    priority: Literal["Critical", "High", "Medium", "Low", "None"] = "Medium"
    tier: Literal["TYPE_1_SENSITIVE", "TYPE_2_AUTOMATED", "TYPE_3_INVALID"]
    authority_id: Optional[str] = Field(default=None, max_length=80)
    region: Optional[str] = Field(default=None, max_length=150)
    resolution_note: Optional[str] = Field(default=None, max_length=1200)

    @field_validator("case_id", "description", "category")
    @classmethod
    def require_nonblank_fields(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if not cleaned:
            raise ValueError("Field cannot be blank")
        return cleaned
