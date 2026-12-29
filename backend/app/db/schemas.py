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
    category_id: Optional[str] = Field(default=None, max_length=32)
    taluka: Optional[str] = Field(default=None, max_length=120)
    custom_fields: dict[str, Any] = Field(default_factory=dict)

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
    missing_fields_json: list[dict[str, Any]] = Field(default_factory=list)
    invalid_fields_json: list[dict[str, Any]] = Field(default_factory=list)
    custom_fields_json: dict[str, Any] = Field(default_factory=dict)
    sla_deadline: Optional[datetime] = None
    taluka: Optional[str] = None
    identity_protected: bool = False
    human_review_required: bool = False
    evidence_mode: str = "default"
    escalation_hours: str = "24|12"
    escalation_level: int = 0
    escalation_timer_due_at: Optional[datetime] = None
    overdue_flagged: bool = False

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
EscalationAlertType = Literal["SLA_PRE_BREACH", "PREDICTED_OVERRUN", "CHRONIC_RECURRENCE"]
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
    redacted_summary: str


class PublicTraceListResponse(BaseModel):
    traces: list[PublicTraceResponse] = Field(default_factory=list)
    total: int = 0
    langfuse_configured: bool = False
    public_traces_enabled: bool = False


class ObservabilityStatsResponse(BaseModel):
    total_traces: int = 0
    avg_latency_ms: float = 0.0
    success_rate_pct: float = 0.0
    by_policy_tier: dict[str, int] = Field(default_factory=dict)
    by_decision: dict[str, int] = Field(default_factory=dict)
    langfuse_configured: bool = False
    public_traces_enabled: bool = False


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
    status: Literal["ACTIVE", "SUPERSEDED", "REJECTED"]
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


class C001ComparisonResponse(BaseModel):
    active_version_tag: str
    taluka: str
    category_id: str = "C001"
    snapshots: list[C001VersionSnapshotPreview] = Field(default_factory=list)


class EscalationSweepResponse(BaseModel):
    checked_count: int = 0
    advanced_count: int = 0
    overdue_flagged_count: int = 0




