from datetime import datetime
import json
from pathlib import Path
import re
from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


_CONTROL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_CUSTOM_FIELD_KEY_RE = re.compile(r"^[A-Za-z0-9_.\- ]{1,64}$")
_FORBIDDEN_CUSTOM_KEYS = {"__proto__", "constructor", "prototype"}


def _clean_text(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    cleaned = _CONTROL_CHAR_RE.sub("", value).strip()
    return cleaned or None


def _sanitize_custom_fields_dict(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValueError("custom_fields must be a JSON object")
    if len(value) > 25:
        raise ValueError("custom_fields supports at most 25 entries")

    sanitized: dict[str, Any] = {}
    for raw_key, raw_val in value.items():
        key = _CONTROL_CHAR_RE.sub("", str(raw_key)).strip()
        if not key or not _CUSTOM_FIELD_KEY_RE.fullmatch(key):
            raise ValueError("custom_fields contains an invalid field key")
        if key.lower() in _FORBIDDEN_CUSTOM_KEYS:
            raise ValueError("Forbidden field key in custom_fields")

        if isinstance(raw_val, dict):
            raise ValueError(f"Nested objects are not allowed inside custom_fields['{key}']")
        if isinstance(raw_val, list):
            if len(raw_val) > 20:
                raise ValueError(f"custom_fields['{key}'] list exceeds 20 items")
            cleaned_list = []
            for item in raw_val:
                if isinstance(item, (dict, list)):
                    raise ValueError(f"Nested containers are not allowed in custom_fields['{key}']")
                cleaned_list.append(
                    _CONTROL_CHAR_RE.sub("", item)[:500] if isinstance(item, str) else item
                )
            sanitized[key] = cleaned_list
        elif isinstance(raw_val, str):
            cleaned_str = _CONTROL_CHAR_RE.sub("", raw_val)
            if len(cleaned_str) > 500:
                raise ValueError(f"custom_fields['{key}'] exceeds 500 characters")
            sanitized[key] = cleaned_str
        elif raw_val is None or isinstance(raw_val, (bool, int, float)):
            sanitized[key] = raw_val
        else:
            raise ValueError(f"Unsupported value type for custom_fields['{key}']")

    encoded_size = len(json.dumps(sanitized, ensure_ascii=False).encode("utf-8"))
    if encoded_size > 8192:
        raise ValueError("custom_fields payload exceeds maximum 8 KB size limit")
    return sanitized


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
    category_id: Optional[str] = Field(default=None, max_length=32)
    taluka: Optional[str] = Field(default=None, max_length=120)
    reference_id: Optional[str] = Field(default=None, max_length=64)
    missing_id_flag: bool = False
    corrected_from_id: Optional[str] = Field(default=None, max_length=40)
    target_policy_stage: Optional[Literal["V1", "V2", "V3", "V4"]] = None
    custom_fields: dict[str, Any] = Field(default_factory=dict)
    before_photo_base64: Optional[str] = Field(default=None, max_length=7_500_000)
    before_photo_filename: Optional[str] = Field(default=None, max_length=220)
    before_photo_mime: Optional[str] = Field(default=None, max_length=64)
    client_request_id: Optional[str] = Field(default=None, max_length=80)
    turnstile_token: Optional[str] = Field(default=None, max_length=4096)

    @field_validator("client_request_id")
    @classmethod
    def trim_client_request_id(cls, value: Optional[str]) -> Optional[str]:
        cleaned = _clean_text(value)
        return cleaned[:80] if cleaned else None

    @field_validator("ward", "landmark", "pin_code", "region", "taluka", "category_id")
    @classmethod
    def clean_short_fields(cls, value: Optional[str]) -> Optional[str]:
        return _clean_text(value)

    @field_validator("before_photo_filename")
    @classmethod
    def sanitize_filename(cls, value: Optional[str]) -> Optional[str]:
        cleaned = _clean_text(value)
        if not cleaned:
            return None
        safe_name = Path(cleaned.replace("\\", "/")).name
        safe_name = re.sub(r"[^A-Za-z0-9._\- ]+", "_", safe_name).strip(" .")
        return (safe_name or "upload.bin")[:180]

    @field_validator("custom_fields")
    @classmethod
    def validate_custom_fields(cls, value: dict[str, Any]) -> dict[str, Any]:
        return _sanitize_custom_fields_dict(value)

    @field_validator("description")
    @classmethod
    def require_nonblank_description(cls, value: str) -> str:
        cleaned = _CONTROL_CHAR_RE.sub("", value).strip()
        if not cleaned:
            raise ValueError("Description cannot be blank")
        return cleaned

    @field_validator("normalized_description")
    @classmethod
    def trim_normalized_description(cls, value: Optional[str]) -> Optional[str]:
        return _clean_text(value)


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
    cleaned_original: str = ""
    normalized_description: str
    category: str = "General"
    description: str = ""
    location: Optional[str] = None
    urgency: Literal["Critical", "High", "Medium", "Low"] = "Medium"
    missing_details: list[Literal["issue", "location"]]
    ready_to_submit: bool
    assistant_message: str
    injection_detected: bool = False
    triage: Optional[dict[str, Any]] = None
    precedent_count: int = 0
    ground_truth_case_id: Optional[str] = None
    policy_version: str = "policy-gate-v1"
    turn_count: int = 0


class VoiceCleanupRequest(BaseModel):
    raw_text: str = Field(..., min_length=1, max_length=5000)
    language: Literal["en", "hi", "mr"] = "en"
    use_ai: bool = True


class VoiceCleanupResponse(BaseModel):
    language: Literal["en", "hi", "mr"]
    raw_text: str
    cleaned_text: str
    removed_count: int = 0
    corrected_words: list[str] = Field(default_factory=list)
    method: Literal["gemini_refiner", "deterministic_cleanup"] = "deterministic_cleanup"
    changed: bool = False
    injection_detected: bool = False
    security_signals: list[str] = Field(default_factory=list)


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
    assigned_officer_name: Optional[str] = None
    assigned_officer_role: Optional[str] = None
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
    autonomous_actions_count: int = 0
    audit_url: Optional[str] = None
    langfuse_trace_url: Optional[str] = None
    category_id: Optional[str] = None
    department_id: Optional[str] = None
    policy_version_applied: Optional[int] = None
    policy_version_label: str = "V1"
    policy_version_reason: Optional[str] = None
    policy_version_source: Optional[str] = None
    policy_version_subreason: Optional[str] = None
    matched_policy_category_id: Optional[str] = None
    original_description: Optional[str] = None
    translated_description: Optional[str] = None
    translation_applied: bool = False
    translation_method: Optional[str] = None
    missing_fields_json: list[dict[str, Any]] = Field(default_factory=list)
    invalid_fields_json: list[dict[str, Any]] = Field(default_factory=list)
    custom_fields_json: dict[str, Any] = Field(default_factory=dict)
    sla_deadline: Optional[datetime] = None
    taluka: Optional[str] = None
    identity_protected: bool = False
    human_review_required: bool = False
    evidence_mode: str = "default"
    escalation_hours: str = "24|12"
    policy_escalation_level: int = 0
    escalation_timer_due_at: Optional[datetime] = None
    overdue_flagged: bool = False
    tasks_total: int = 0
    tasks_completed: int = 0
    required_tasks_total: int = 0
    required_tasks_completed: int = 0
    has_escalated_task: bool = False
    escalation_level: int = 1
    owner_role: str = "DUTY_OFFICER"
    current_owner_name: Optional[str] = None
    current_owner_email: Optional[str] = None
    original_created_at: Optional[datetime] = None
    current_sla_deadline: Optional[datetime] = None
    human_intervention_required: bool = False
    reopen_count: int = 0
    client_request_id: Optional[str] = None
    already_received: bool = False
    citizen_reply_status: str = "NONE"
    awaiting_reply_since: Optional[datetime] = None
    reminder_count: int = 0
    before_photo_url: Optional[str] = None
    before_photo_filename: Optional[str] = None
    before_photo_sha256: Optional[str] = None
    before_photo_phash: Optional[str] = None
    before_photo_lat: Optional[float] = None
    before_photo_lng: Optional[float] = None
    before_photo_timestamp: Optional[datetime] = None
    security_action_blocked: bool = False
    security_signal_categories: list[str] = Field(default_factory=list)
    blocked_actions: list[str] = Field(default_factory=list)
    security_reason: Optional[str] = None
    dismantled: bool = False
    dismantled_reason: Optional[str] = None
    tasks: list[dict[str, Any]] = Field(default_factory=list)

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
    is_recurring: bool = False
    recurrence_count: int = 0
    recurrence_reason: Optional[str] = None
    work_order: IncidentWorkOrderResponse
    linked_grievances: list[IncidentLinkedGrievanceResponse] = Field(default_factory=list)


class IncidentStatusUpdate(BaseModel):
    status: str = Field(min_length=1, max_length=50)
    resolution_note: Optional[str] = Field(default=None, max_length=2000)


class StatusUpdate(BaseModel):
    status: str = Field(min_length=1, max_length=50)
    resolution_note: Optional[str] = Field(default=None, max_length=2000)


class CorrectToV4Request(BaseModel):
    description: str = Field(min_length=5, max_length=5000)
    landmark: Optional[str] = Field(default=None, max_length=240)
    category_id: Optional[str] = Field(default=None, max_length=32)
    reference_id: Optional[str] = Field(default=None, max_length=64)
    correction_note: Optional[str] = Field(default=None, max_length=1000)
    custom_fields: dict[str, Any] = Field(default_factory=dict)

    @field_validator("description")
    @classmethod
    def clean_desc(cls, value: str) -> str:
        cleaned = _CONTROL_CHAR_RE.sub("", value).strip()
        if len(cleaned) < 5:
            raise ValueError("Corrected description must be at least 5 characters")
        return cleaned

    @field_validator("landmark", "category_id", "reference_id", "correction_note")
    @classmethod
    def clean_opt(cls, value: Optional[str]) -> Optional[str]:
        return _clean_text(value)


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


RiskLevel = Literal["LOW", "MEDIUM", "HIGH", "BREACHED"]
EscalationAlertType = Literal[
    "SLA_PRE_BREACH",
    "PREDICTED_OVERRUN",
    "CHRONIC_RECURRENCE",
    "SENIOR_DEADLINE_MISSED",
    "SENIOR_SLA_MISSED",
]
EscalationSeverity = Literal["CRITICAL", "HIGH", "MEDIUM"]


class SlaAtRiskItemResponse(BaseModel):
    grievance_db_id: int
    grievance_id: str
    root_incident_id: Optional[str] = None
    linked_reports_count: int = 1
    title: Optional[str] = None
    department: str
    authority_id: Optional[str] = None
    category: Optional[str] = None
    ward: Optional[str] = None
    status: str
    priority: Optional[str] = None
    sla_hours: int
    elapsed_hours: float
    elapsed_pct: float
    remaining_hours: float
    avg_resolution_hours: float
    p85_resolution_hours: float
    historical_breach_rate: float
    historical_sample_count: int
    used_department_fallback: bool = False
    prophet_surge_factor: float = 1.0
    predicted_completion_hours: float
    predicted_overrun_hours: float
    risk_level: RiskLevel
    is_recurring: bool = False
    recurrence_count: int = 0
    recurrence_reason: Optional[str] = None
    recommended_action: str
    active_alert_ids: list[int] = Field(default_factory=list)
    created_at: datetime


class EscalationAlertResponse(BaseModel):
    id: int
    grievance_db_id: int
    grievance_id: str
    root_incident_id: Optional[str] = None
    authority_id: Optional[str] = None
    department: str
    category: Optional[str] = None
    ward: Optional[str] = None
    alert_type: EscalationAlertType
    severity: EscalationSeverity
    message: str
    metadata: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime
    acknowledged_by: Optional[str] = None
    acknowledged_at: Optional[datetime] = None


class SlaEvaluateResponse(BaseModel):
    scanned_count: int
    breached_count: int
    high_risk_count: int
    medium_risk_count: int
    low_risk_count: int
    recurring_count: int
    alerts_created: int
    evaluated_at: datetime


class DepartmentBottleneckMetric(BaseModel):
    department: str
    authority_id: Optional[str] = None
    category: str
    sample_count: int
    sla_hours: int
    avg_resolution_hours: float
    p85_resolution_hours: float
    historical_breach_rate: float
    open_backlog: int = 0
    prophet_7d_predicted: float = 0.0
    prophet_surge_factor: float = 1.0
    prophet_surge_flag: bool = False


class RecurringWardSummary(BaseModel):
    ward: str
    category: str
    complaint_count_30d: int
    is_chronic: bool = False


class SlaKpiSummary(BaseModel):
    at_risk_count: int
    active_alerts_count: int
    chronic_recurring_count: int
    top_bottleneck_department: Optional[str] = None
    top_bottleneck_breach_rate: float = 0.0


class SlaBottlenecksResponse(BaseModel):
    kpis: SlaKpiSummary
    department_category_metrics: list[DepartmentBottleneckMetric] = Field(default_factory=list)
    top_recurring_wards: list[RecurringWardSummary] = Field(default_factory=list)


NotificationChannel = Literal["EMAIL", "WHATSAPP"]
ActionExecutionStatus = Literal["SUCCESS", "SIMULATED", "FAILED"]


class AgentActionLogResponse(BaseModel):
    id: int
    grievance_db_id: Optional[int] = None
    grievance_id: Optional[str] = None
    work_order_id: Optional[str] = None
    tool_name: str
    arguments_json: dict[str, Any] = Field(default_factory=dict)
    result_status: str
    result_summary: str
    execution_ms: float
    actor: str
    trace_id: Optional[str] = None
    created_at: datetime


class NotificationLogResponse(BaseModel):
    id: int
    grievance_db_id: Optional[int] = None
    grievance_id: Optional[str] = None
    recipient: str
    recipient_role: Optional[str] = None
    channel: NotificationChannel
    delivery_status: str
    subject: Optional[str] = None
    message_preview: str
    execution_ms: float
    created_at: datetime


class WebhookDeliveryResponse(BaseModel):
    id: int
    grievance_db_id: Optional[int] = None
    grievance_id: Optional[str] = None
    event_type: str
    target_url: str
    payload_json: dict[str, Any] = Field(default_factory=dict)
    status: str
    http_status_code: Optional[int] = None
    response_preview: Optional[str] = None
    execution_ms: float
    created_at: datetime


class TestWebhookRequest(BaseModel):
    event_type: str = Field(default="lokvani.webhook.test", min_length=2, max_length=80)
    target_url: Optional[str] = Field(default=None, max_length=500)
    message: Optional[str] = Field(default=None, max_length=500)


class TestWebhookResponse(BaseModel):
    delivery: WebhookDeliveryResponse
    action_log_id: Optional[int] = None
    execution_ms: float
    message: str


class ActionSummaryResponse(BaseModel):
    total_tool_executions: int
    total_notifications: int
    total_webhooks: int
    delivered_webhooks: int
    simulated_webhooks: int
    avg_execution_ms: float
    webhook_configured: bool
    webhook_target_preview: Optional[str] = None
    simulate_notifications: bool
    assignee_directory_count: int
    registered_tools: list[str] = Field(default_factory=list)


ObservabilityPolicyTier = Literal[
    "TIER_1_SENSITIVE",
    "TIER_2_ROUTINE",
    "TIER_3_CLARIFICATION",
]
ObservabilityStatusBadge = Literal["SUCCESS", "HUMAN_REVIEW", "CLARIFICATION"]
ObservabilityActor = Literal["AI_SYSTEM", "HUMAN_OFFICER"]


class ObservabilityNodeSpan(BaseModel):
    node: str
    duration_ms: float
    status: str = "SUCCESS"
    summary: str = ""


class PublicTraceResponse(BaseModel):
    trace_id: str
    grievance_id: str
    timestamp: datetime
    node_path: list[str] = Field(default_factory=list)
    node_spans: list[ObservabilityNodeSpan] = Field(default_factory=list)
    policy_tier: ObservabilityPolicyTier
    decision: str
    status_badge: ObservabilityStatusBadge
    actor: ObservabilityActor
    category: Optional[str] = None
    ward: Optional[str] = None
    total_latency_ms: float
    model_name: str
    langfuse_url: Optional[str] = None
    is_public_trace: bool = False
    policy_version_label: Optional[str] = None
    policy_version_reason: Optional[str] = None
    redacted_summary: str


class ObservabilityStatsResponse(BaseModel):
    total_traces: int = 0
    avg_latency_ms: float = 0.0
    success_rate_pct: float = 0.0
    by_policy_tier: dict[str, int] = Field(default_factory=dict)
    by_decision: dict[str, int] = Field(default_factory=dict)
    langfuse_configured: bool = False
    public_traces_enabled: bool = False


class PublicTraceListResponse(BaseModel):
    traces: list[PublicTraceResponse] = Field(default_factory=list)
    total: int = 0
    langfuse_configured: bool = False
    public_traces_enabled: bool = False
    stats: Optional[ObservabilityStatsResponse] = None


class BatchCsvRowResult(BaseModel):
    row_number: int
    status: Literal["PROCESSED", "SKIPPED", "FAILED"]
    grievance_id: Optional[str] = None
    trace_id: Optional[str] = None
    root_incident_id: Optional[str] = None
    is_grouped: bool = False
    category: Optional[str] = None
    ward: Optional[str] = None
    policy_tier: Optional[ObservabilityPolicyTier] = None
    decision: Optional[str] = None
    work_order_id: Optional[str] = None
    precedent_count: int = 0
    top_precedent_id: Optional[str] = None
    top_precedent_similarity: Optional[float] = None
    total_latency_ms: float = 0.0
    langfuse_url: Optional[str] = None
    error: Optional[str] = None


class BatchCsvUploadResponse(BaseModel):
    filename: str
    total_rows: int
    processed_count: int
    failed_count: int
    duplicate_grouped_count: int
    tier_counts: dict[str, int] = Field(default_factory=dict)
    sla_alerts_created: int = 0
    total_batch_latency_ms: float = 0.0
    results: list[BatchCsvRowResult] = Field(default_factory=list)


class PolicyFieldDefinition(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    label: str = Field(min_length=1, max_length=220)
    type: str = Field(default="text", max_length=40)
    constraint: Optional[str] = Field(default=None, max_length=400)
    required: bool = True
    placeholder: Optional[str] = Field(default=None, max_length=200)


class CategoryPolicyRuleResponse(BaseModel):
    category_id: str
    category_name: str
    subcategory: Optional[str] = None
    department_id: str
    department_name: Optional[str] = None
    default_assignee: Optional[str] = None
    sla_days: int
    sensitive: bool = False
    identity_hiding: bool = False
    auto_resolution_allowed: bool = True
    required_fields_json: list[PolicyFieldDefinition] = Field(default_factory=list)
    evidence_mode: str = "default"
    supervisor_escalation_hours: int = 24
    senior_escalation_hours: int = 12
    escalation_hours: str = "24|12"
    policy_version: int = 1
    updated_at: Optional[datetime] = None


class ActivePolicyResponse(BaseModel):
    active_version: int
    version_tag: str
    applied_at: Optional[datetime] = None
    departments_count: int = 0
    local_rules_count: int = 0
    fields_count: int = 0
    fields: list[PolicyFieldDefinition] = Field(default_factory=list)
    rules: list[CategoryPolicyRuleResponse] = Field(default_factory=list)


class PolicyVersionHistoryItem(BaseModel):
    id: int
    version: int
    version_tag: str
    status: Literal["ACTIVE", "SUPERSEDED", "REJECTED", "ROLLED_BACK"]
    checksum: str
    error_message: Optional[str] = None
    migrated_cases_count: int = 0
    payload_json: dict[str, Any] = Field(default_factory=dict)
    applied_at: datetime


class LivePolicyApplyResponse(BaseModel):
    status: Literal["APPLIED", "ALREADY_APPLIED"]
    version: int
    version_tag: str
    migrated_cases_count: int = 0
    new_department: Optional[str] = None
    new_department_id: Optional[str] = None
    new_sla_days: Optional[int] = None
    new_required_fields: list[PolicyFieldDefinition] = Field(default_factory=list)
    idempotent_skip: bool = False
    message: str


class SupplementFieldsRequest(BaseModel):
    custom_fields: dict[str, Any] = Field(min_length=1)

    @field_validator("custom_fields")
    @classmethod
    def validate_supplement_custom_fields(cls, value: dict[str, Any]) -> dict[str, Any]:
        cleaned = _sanitize_custom_fields_dict(value)
        if not cleaned:
            raise ValueError("custom_fields cannot be empty")
        return cleaned


VerificationVerdict = Literal["PLAUSIBLE_FOR_REVIEW", "NEEDS_MORE_EVIDENCE", "SUSPICIOUS_HOLD"]
HumanVerificationDecision = Literal["PENDING", "APPROVED", "REJECTED_REQUEST_REUPLOAD"]


class RepairVerificationResponse(BaseModel):
    id: int
    verification_id: str
    grievance_id: int
    ticket_id: str
    grievance_status: str
    before_photo_url: Optional[str] = None
    after_photo_url: str
    before_sha256: Optional[str] = None
    after_sha256: str
    before_phash: Optional[str] = None
    after_phash: str
    exif_timestamp: Optional[datetime] = None
    exif_lat: Optional[float] = None
    exif_lng: Optional[float] = None
    distance_from_complaint_meters: Optional[float] = None
    verdict: VerificationVerdict
    matched_signals_json: list[str] = Field(default_factory=list)
    suspicious_signals_json: list[str] = Field(default_factory=list)
    uncertain_signals_json: list[str] = Field(default_factory=list)
    visual_change_summary: str
    scene_consistent: Optional[bool] = None
    human_decision: HumanVerificationDecision = "PENDING"
    advisory_only: bool = True
    advisory_note: str = "Advisory Only — AI assessment alone cannot prove a repair happened"
    reviewer_note: Optional[str] = None
    reviewed_by: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    submitted_by: Optional[str] = None
    langfuse_trace_id: Optional[str] = None
    langfuse_trace_url: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class VerificationReviewRequest(BaseModel):
    human_decision: Literal["APPROVED", "REJECTED_REQUEST_REUPLOAD"]
    reviewer_note: Optional[str] = Field(default=None, max_length=1000)


class SnapshotActivationResponse(BaseModel):
    status: Literal["APPLIED", "ALREADY_APPLIED"]
    version: int
    version_tag: str
    migrated_cases_count: int = 0
    departments_count: int = 0
    categories_count: int = 0
    local_rules_count: int = 0
    fields_count: int = 0
    idempotent_skip: bool = False
    langfuse_trace_url: Optional[str] = None
    message: str


class C001VersionSnapshotPreview(BaseModel):
    version_tag: str
    taluka: str
    department_id: str
    department_name: str
    duty_officer: str
    sla_days: int
    sample_submitted_on: str
    sample_due_date: str
    required_fields: list[str] = Field(default_factory=list)
    evidence_mode: str = "default"
    escalation_hours: str = "24|12"
    human_review_required: bool = False
    identity_protected: bool = False
    mock_webhook_id: Optional[str] = None


class LiveOpenC001CaseSummary(BaseModel):
    id: int
    case_id: str
    taluka: str
    submission_date: Optional[str] = None
    owner: str
    department_id: Optional[str] = None
    deadline: Optional[str] = None
    status: str
    policy_version_applied: int = 1
    work_order_id: Optional[str] = None
    evidence_mode: str = "default"
    escalation_hours: str = "24|12"
    human_review_required: bool = False
    identity_protected: bool = False
    missing_fields: list[str] = Field(default_factory=list)


class C001ComparisonResponse(BaseModel):
    active_version_tag: str
    taluka: str
    category_id: str = "C001"
    live_open_case: Optional[LiveOpenC001CaseSummary] = None
    snapshots: list[C001VersionSnapshotPreview] = Field(default_factory=list)


class InvalidV3HarnessItem(BaseModel):
    fixture: str
    rejected: bool
    row_number: Optional[int] = None
    reason: str
    active_version_after: str


class HarnessSequenceStep(BaseModel):
    version_tag: str
    status: str
    migrated_cases_count: int = 0
    idempotent_skip: bool = False
    message: str


class PolicyLabHarnessResponse(BaseModel):
    active_version_before: str
    active_version_after_invalid_tests: str
    active_version_preserved: bool
    final_active_version: str
    all_invalid_rejected: bool
    supplied_folders_unmodified: bool = True
    invalid_tests: list[InvalidV3HarnessItem] = Field(default_factory=list)
    sequence_steps: list[HarnessSequenceStep] = Field(default_factory=list)


class EscalationSweepResponse(BaseModel):
    checked_count: int = 0
    advanced_count: int = 0
    overdue_flagged_count: int = 0


class BatchStateBreakdown(BaseModel):
    total: int = 0
    local_rule_overrides_hit: int = 0
    master_fallback_hits: int = 0
    human_review_required_count: int = 0
    identity_protected_count: int = 0
    overdue_count: int = 0
    valid_answers_count: int = 0
    missing_or_invalid_count: int = 0
    invalid_type_or_range_count: int = 0
    evidence_mode_counts: dict[str, int] = Field(default_factory=dict)
    escalation_hours_counts: dict[str, int] = Field(default_factory=dict)


class BatchVersionComparisonItem(BaseModel):
    version_tag: str
    demo_date: str
    total_evaluated: int = 0
    departments_count: int = 0
    categories_count: int = 0
    local_rules_table_count: int = 0
    fields_count: int = 0
    overdue_open_count: int = 0
    overdue_new_count: int = 0
    elapsed_ms: float = 0.0
    by_state: dict[str, BatchStateBreakdown] = Field(default_factory=dict)


class PolicyBatchCompareResponse(BaseModel):
    demo_date: str
    versions: list[BatchVersionComparisonItem] = Field(default_factory=list)
    invalid_v3_rejected_count: int = 0
    llm_calls_made: int = 0
    db_writes_made: int = 0


class SurgeForecastPoint(BaseModel):
    date: str
    predicted_grievances: float
    lower_bound: float
    upper_bound: float


class TalukaSlaRiskItem(BaseModel):
    taluka: str
    open_cases: int
    overdue_cases: int
    risk_level: str


class DepartmentSlaRiskItem(BaseModel):
    department_id: str
    department_name: str
    open_cases: int
    overdue_cases: int
    risk_level: str


class PolicySurgeForecastResponse(BaseModel):
    engine: str
    engine_note: str
    anchor_date: str
    days_ahead: int
    historical_days_observed: int
    daily_forecast: list[SurgeForecastPoint] = Field(default_factory=list)
    taluka_sla_risks: list[TalukaSlaRiskItem] = Field(default_factory=list)
    department_sla_risks: list[DepartmentSlaRiskItem] = Field(default_factory=list)


PolicyStageLiteral = Literal["V1", "V2", "V3", "INVALID_V3", "V4"]


class PolicyLabCaseItem(BaseModel):
    id: int
    grievance_id: str
    category: str
    taluka: str
    status: str
    landmark: Optional[str] = None
    description_preview: str
    policy_version_label: str
    policy_version_reason: Optional[str] = None
    allowed_transitions: list[str] = Field(default_factory=list)
    created_at: datetime


class PolicyLabCasesResponse(BaseModel):
    stage_filter: str = "ALL"
    total: int = 0
    counts_by_stage: dict[str, int] = Field(default_factory=dict)
    cases: list[PolicyLabCaseItem] = Field(default_factory=list)


class PolicyLabStageTransitionRequest(BaseModel):
    target_stage: PolicyStageLiteral
    reason: str = Field(..., min_length=2, max_length=500)
    landmark: Optional[str] = Field(default=None, max_length=240)


class PolicyLabStageTransitionResponse(BaseModel):
    id: int
    grievance_id: str
    previous_stage: str
    new_stage: str
    reason: str
    landmark: Optional[str] = None
    allowed_transitions: list[str] = Field(default_factory=list)
    langfuse_trace_url: Optional[str] = None


TaskStatusLiteral = Literal["READY", "BLOCKED", "IN_PROGRESS", "COMPLETED", "ESCALATED"]


class DepartmentDirectoryOptionResponse(BaseModel):
    department_id: str
    department_name: str
    service_scope: Optional[str] = None


class BlockingTaskSummary(BaseModel):
    task_id: str
    title: str
    status: str
    owner_department_id: Optional[str] = None
    owner_department_name: Optional[str] = None


class GrievanceTaskResponse(BaseModel):
    task_id: str
    grievance_db_id: int
    grievance_id: str
    title: str
    description: str
    owner_department_id: str
    owner_department_name: str
    deadline: datetime
    status: TaskStatusLiteral
    computed_readiness: TaskStatusLiteral
    depends_on_task_ids: list[str] = Field(default_factory=list)
    blocking_tasks: list[BlockingTaskSummary] = Field(default_factory=list)
    is_required: bool = True
    progress_version: int = 0
    assigned_senior_officer: Optional[str] = None
    latest_progress_note: Optional[str] = None
    evidence_note: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    completed_at: Optional[datetime] = None


class TaskTransferHistoryResponse(BaseModel):
    id: int
    task_id: str
    grievance_db_id: int
    grievance_id: str
    from_department_id: str
    from_department_name: str
    to_department_id: str
    to_department_name: str
    reason: str
    progress_version_snapshot: int
    loop_detected: bool = False
    escalated_to: Optional[str] = None
    transferred_at: datetime


class GrievanceTasksSummaryResponse(BaseModel):
    total_tasks: int = 0
    completed_tasks: int = 0
    required_tasks: int = 0
    required_completed_tasks: int = 0
    blocked_tasks: int = 0
    ready_tasks: int = 0
    in_progress_tasks: int = 0
    escalated_tasks: int = 0


class LoopEscalationAlertResponse(BaseModel):
    detected: bool = True
    task_id: str
    escalated_to: str
    message: str
    transferred_at: datetime
    langfuse_trace_url: Optional[str] = None


class GrievanceTasksBundleResponse(BaseModel):
    grievance_db_id: int
    grievance_id: str
    parent_status: str
    can_close_parent: bool = True
    blocking_close_reason: Optional[str] = None
    summary: GrievanceTasksSummaryResponse
    tasks: list[GrievanceTaskResponse] = Field(default_factory=list)
    transfer_history: list[TaskTransferHistoryResponse] = Field(default_factory=list)
    departments: list[DepartmentDirectoryOptionResponse] = Field(default_factory=list)
    loop_escalation_alert: Optional[LoopEscalationAlertResponse] = None


class TaskDecomposeItem(BaseModel):
    ref_id: Optional[str] = Field(default=None, max_length=40)
    title: str = Field(min_length=2, max_length=220)
    description: str = Field(default="", max_length=2000)
    owner_department_id: str = Field(min_length=2, max_length=32)
    depends_on: list[str] = Field(default_factory=list, max_length=20)
    deadline_hours: int = Field(default=24, ge=1, le=720)
    is_required: bool = True


class TaskDecomposeRequest(BaseModel):
    preset: Optional[Literal["auto", "burst_pipe_demo"]] = "auto"
    tasks: Optional[list[TaskDecomposeItem]] = Field(default=None, max_length=25)


class TaskStatusUpdateRequest(BaseModel):
    status: Optional[TaskStatusLiteral] = None
    progress_note: Optional[str] = Field(default=None, max_length=1200)
    work_note: Optional[str] = Field(default=None, max_length=1200)
    evidence_note: Optional[str] = Field(default=None, max_length=1200)


class TaskStatusUpdateResponse(BaseModel):
    task: GrievanceTaskResponse
    unblocked_task_ids: list[str] = Field(default_factory=list)
    bundle: GrievanceTasksBundleResponse


class TaskTransferRequest(BaseModel):
    to_department_id: Optional[str] = Field(default=None, min_length=2, max_length=120)
    to_department: Optional[str] = Field(default=None, min_length=2, max_length=120)
    from_department_id: Optional[str] = Field(default=None, max_length=32)
    reason: str = Field(min_length=3, max_length=1000)

    @model_validator(mode="after")
    def require_target_department(self) -> "TaskTransferRequest":
        target = (self.to_department_id or self.to_department or "").strip()
        if len(target) < 2:
            raise ValueError("Provide to_department_id or to_department")
        self.to_department_id = target
        return self

    @field_validator("reason")
    @classmethod
    def require_nonblank_reason(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if len(cleaned) < 3:
            raise ValueError("Transfer reason must be at least 3 characters")
        return cleaned


class TaskTransferResponse(BaseModel):
    loop_detected: bool = False
    transfer_stopped: bool = False
    escalated_to: Optional[str] = None
    message: str
    task: GrievanceTaskResponse
    transfer_record: TaskTransferHistoryResponse
    bundle: GrievanceTasksBundleResponse
    langfuse_trace_id: Optional[str] = None
    langfuse_trace_url: Optional[str] = None


HotspotPatternType = Literal["RECURRING_HOTSPOT", "SINGLE_INCIDENT_CLUSTER"]
HotspotReviewStatus = Literal[
    "PENDING_OFFICER_REVIEW",
    "INSPECTION_APPROVED",
    "DISMISSED_FALSE_POSITIVE",
]
HotspotReviewDecision = Literal["INSPECTION_APPROVED", "DISMISSED_FALSE_POSITIVE"]
HotspotConfidenceLevel = Literal["LOW", "MODERATE", "HIGH"]


class CitedHotspotCaseResponse(BaseModel):
    grievance_id: str
    grievance_db_id: Optional[int] = None
    incident_id: Optional[str] = None
    root_incident_id: Optional[str] = None
    category: str
    submitted_at: datetime
    resolved_at: Optional[datetime] = None
    gap_since_last_fix_days: Optional[int] = None
    locality: str
    status: str
    source_origin: Literal["live_grievance", "mock_history"] = "live_grievance"


class HotspotInspectionApprovalResponse(BaseModel):
    hotspot_id: str
    status: HotspotReviewDecision = "INSPECTION_APPROVED"
    decision: HotspotReviewDecision = "INSPECTION_APPROVED"
    actor: str = "HUMAN_OFFICER"
    approved_by_email: str
    reviewed_by: str
    inspection_plan: str
    notes: Optional[str] = None
    officer_note: Optional[str] = None
    audit_event_id: Optional[int] = None
    primary_grievance_id: Optional[int] = None
    langfuse_trace_url: Optional[str] = None
    approved_at: datetime
    reviewed_at: datetime


class HotspotAnalysisItemResponse(BaseModel):
    hotspot_id: str
    locality: str
    taluka: Optional[str] = None
    latitude: float
    longitude: float
    centroid_lat: float
    centroid_lng: float
    categories_involved: list[str] = Field(default_factory=list)
    category_group: str
    pattern_type: HotspotPatternType
    distinct_incidents_count: int
    total_reports_count: int
    comparison_summary: str
    recurrence_span_days: int
    avg_days_between_incidents: Optional[float] = None
    post_repair_recurrences: int
    min_post_repair_gap_days: Optional[int] = None
    max_post_repair_gap_days: Optional[int] = None
    confidence_level: HotspotConfidenceLevel = "LOW"
    cited_cases: list[CitedHotspotCaseResponse] = Field(default_factory=list)
    possible_root_cause: str
    uncertainty_note: str
    recommended_preventive_inspection: str
    review_status: HotspotReviewStatus = "PENDING_OFFICER_REVIEW"
    inspection_approval: Optional[HotspotInspectionApprovalResponse] = None


class HotspotAnalysisSummaryResponse(BaseModel):
    recurring_hotspots_count: int
    single_incident_clusters_count: int
    recurring_hotspot_count: int
    single_incident_cluster_count: int
    total_cited_cases: int
    total_analyzed_cases: int
    inspections_approved_count: int
    pending_officer_review_count: int
    dismissed_count: int = 0
    min_gap_days: int = 14
    min_incidents: int = 2
    cluster_window_hours: float = 72.0
    cluster_radius_km: float = 1.0


class HotspotAnalysisResponse(BaseModel):
    generated_at: datetime
    methodology_note: str
    summary: HotspotAnalysisSummaryResponse
    recurring_hotspots: list[HotspotAnalysisItemResponse] = Field(default_factory=list)
    single_incident_clusters: list[HotspotAnalysisItemResponse] = Field(default_factory=list)


class ScheduleInspectionRequest(BaseModel):
    notes: Optional[str] = Field(default=None, max_length=1200)
    inspection_plan: Optional[str] = Field(default=None, max_length=1200)


class HotspotReviewRequest(BaseModel):
    decision: HotspotReviewDecision
    officer_note: Optional[str] = Field(default=None, max_length=1200)
    inspection_plan: Optional[str] = Field(default=None, max_length=1200)


class ScheduleInspectionResponse(BaseModel):
    hotspot_id: str
    already_approved: bool = False
    decision: HotspotReviewDecision = "INSPECTION_APPROVED"
    event_type: Literal["INSPECTION_APPROVED", "HOTSPOT_DISMISSED"] = "INSPECTION_APPROVED"
    actor: str = "HUMAN_OFFICER"
    message: str
    langfuse_trace_url: Optional[str] = None
    approval: HotspotInspectionApprovalResponse
    hotspot: HotspotAnalysisItemResponse


class SeedHotspotDemoRequest(BaseModel):
    client_request_id: Optional[str] = Field(default=None, max_length=120)


class GroupableComplaintItem(BaseModel):
    id: int
    grievance_id: str
    category: str
    taluka: str
    locality: str
    status: str
    description_preview: str
    created_at: datetime


class GroupHotspotReportRequest(BaseModel):
    grievance_ids: list[str] = Field(..., min_length=2, max_length=30)
    title: Optional[str] = Field(default=None, max_length=160)
    locality: Optional[str] = Field(default=None, max_length=160)
    officer_note: Optional[str] = Field(default=None, max_length=600)
    use_ai: bool = True


class CitedCaseSummary(BaseModel):
    id: int
    grievance_id: str
    category: str
    locality: str
    status: str
    submitted_at: datetime
    description_preview: str


class GroupedRootCauseReportResponse(BaseModel):
    report_id: str
    title: str
    locality: str
    pattern_type: Literal["RECURRING_HOTSPOT", "SINGLE_INCIDENT_CLUSTER"]
    pattern_explanation: str
    date_span_days: int
    distinct_incidents_count: int
    total_cases_count: int
    categories_involved: list[str] = Field(default_factory=list)
    departments_to_involve: list[str] = Field(default_factory=list)
    possible_root_cause: str
    uncertainty_note: str
    recommended_inspection: str
    officer_note: Optional[str] = None
    engine: Literal["gemini_synthesis", "deterministic_rules"] = "deterministic_rules"
    cited_cases: list[CitedCaseSummary] = Field(default_factory=list)
    created_by: str
    created_at: datetime
    langfuse_trace_url: Optional[str] = None


class SeedHotspotDemoResponse(BaseModel):
    seeded_pattern_a: bool
    seeded_pattern_b: bool
    created_grievance_ids: list[str] = Field(default_factory=list)
    message: str
    analysis: HotspotAnalysisResponse


EscalationOwnerRole = Literal["DUTY_OFFICER", "SUPERVISOR", "SENIOR_OFFICER"]
EscalationTriggerType = Literal[
    "CITIZEN_DISPUTE",
    "MISSED_DEADLINE",
    "SENIOR_DEADLINE_MISSED",
    "SLA_MISSED",
    "SENIOR_SLA_MISSED",
    "SIMILAR_REPORT_SEVERITY",
]
CitizenReplyStatusLiteral = Literal[
    "NONE",
    "AWAITING_REPLY",
    "REMINDER_SENT",
    "REPLIED",
    "NEEDS_HUMAN_ATTENTION",
]


class MarkAwaitingReplyRequest(BaseModel):
    note: Optional[str] = Field(default=None, max_length=1000)
    awaiting_since: Optional[datetime] = None


class MarkAwaitingReplyResponse(BaseModel):
    grievance_db_id: int
    grievance_id: str
    status: str
    citizen_reply_status: CitizenReplyStatusLiteral
    awaiting_reply_since: datetime
    reminder_count: int
    message: str


class CitizenReplyRequest(BaseModel):
    message: str = Field(min_length=2, max_length=1500)
    input_mode: Literal["TEXT", "VOICE"] = "TEXT"
    language: Literal["en", "hi", "mr"] = "en"


class SilentFollowupItemResponse(BaseModel):
    grievance_db_id: int
    grievance_id: str
    priority: Optional[str] = None
    status: str
    previous_reply_status: str
    citizen_reply_status: CitizenReplyStatusLiteral
    reminder_count: int
    reminder_logged: bool = False
    needs_human_attention: bool = False
    message: str


class CheckSilentFollowupsResponse(BaseModel):
    checked_at: datetime
    simulate_timeout: bool = False
    scanned_count: int = 0
    reminders_sent_count: int = 0
    needs_attention_count: int = 0
    auto_closed_count: int = 0
    note: str
    items: list[SilentFollowupItemResponse] = Field(default_factory=list)
    langfuse_trace_url: Optional[str] = None


class EscalationHistoryItemResponse(BaseModel):
    id: int
    grievance_db_id: int
    grievance_id: str
    trigger_key: str
    trigger_type: EscalationTriggerType
    from_level: int
    to_level: int
    from_owner: str
    to_owner: str
    previous_deadline: Optional[datetime] = None
    new_deadline: Optional[datetime] = None
    reason: str
    notification_status: str = "SENT_LOGGED"
    notification_logged: bool = True
    triggered_at: datetime


class EscalationNotificationItemResponse(BaseModel):
    id: int
    recipient: str
    recipient_role: Optional[str] = None
    channel: str
    delivery_status: str
    subject: Optional[str] = None
    message_preview: str
    created_at: datetime


class DisputeGrievanceRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=1500)
    simulated_now: Optional[datetime] = None
    client_trigger_id: Optional[str] = Field(default=None, max_length=64)

    @field_validator("reason")
    @classmethod
    def require_nonblank_reason(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if len(cleaned) < 3:
            raise ValueError("Dispute reason must be at least 3 characters")
        return cleaned


class DisputeGrievanceResponse(BaseModel):
    already_processed: bool = False
    trigger_key: str
    message: str
    grievance_db_id: int
    grievance_id: str
    status: str
    escalation_level: int
    owner_role: EscalationOwnerRole
    current_owner_name: Optional[str] = None
    current_owner_email: Optional[str] = None
    original_created_at: datetime
    current_sla_deadline: Optional[datetime] = None
    human_intervention_required: bool = False
    reopen_count: int
    escalation_event: EscalationHistoryItemResponse
    langfuse_trace_url: Optional[str] = None


class EvaluateSlaEscalationsRequest(BaseModel):
    simulated_now: Optional[datetime] = None
    grievance_id: Optional[str] = Field(default=None, max_length=40)


class SlaEscalationTriggeredItemResponse(BaseModel):
    grievance_db_id: int
    grievance_id: str
    trigger_key: str
    trigger_type: EscalationTriggerType
    from_level: int
    to_level: int
    from_owner: str
    to_owner: str
    previous_deadline: Optional[datetime] = None
    new_deadline: Optional[datetime] = None
    new_status: str
    human_intervention_required: bool = False
    notification_status: str = "SENT_LOGGED"
    reason: str
    triggered_at: datetime


class EvaluateSlaEscalationsResponse(BaseModel):
    evaluated_at: datetime
    simulated_now: datetime
    scanned_count: int
    escalated_count: int
    skipped_duplicate_count: int
    human_intervention_count: int
    escalations: list[SlaEscalationTriggeredItemResponse] = Field(default_factory=list)
    langfuse_trace_url: Optional[str] = None


class UnifiedTimelineNodeResponse(BaseModel):
    node_id: str
    node_type: Literal[
        "SUBMISSION",
        "EVIDENCE",
        "ESCALATION",
        "NOTIFICATION",
        "HUMAN_INTERVENTION",
        "AUDIT_EVENT",
    ]
    title: str
    subtitle: Optional[str] = None
    description: str
    actor: str
    timestamp: datetime
    level: Optional[int] = None
    owner_label: Optional[str] = None
    previous_deadline: Optional[datetime] = None
    new_deadline: Optional[datetime] = None
    notification_status: Optional[str] = None
    trigger_key: Optional[str] = None
    badge_tone: Literal["neutral", "info", "warning", "danger", "success"] = "neutral"


class UnifiedCaseTimelineResponse(BaseModel):
    grievance_db_id: int
    grievance_id: str
    title: str
    description: str
    category: Optional[str] = None
    priority: Optional[str] = None
    ward: Optional[str] = None
    status: str
    escalation_level: int
    owner_role: EscalationOwnerRole
    current_owner_name: Optional[str] = None
    current_owner_email: Optional[str] = None
    original_created_at: datetime
    original_age_hours: float
    current_sla_deadline: Optional[datetime] = None
    human_intervention_required: bool = False
    reopen_count: int
    work_order_id: Optional[str] = None
    resolution_note: Optional[str] = None
    solution: Optional[str] = None
    action_plan: Optional[str] = None
    before_photo_url: Optional[str] = None
    before_photo_filename: Optional[str] = None
    checklist: list[dict[str, Any]] = Field(default_factory=list)
    escalation_history: list[EscalationHistoryItemResponse] = Field(default_factory=list)
    notifications: list[EscalationNotificationItemResponse] = Field(default_factory=list)
    timeline_items: list[UnifiedTimelineNodeResponse] = Field(default_factory=list)


