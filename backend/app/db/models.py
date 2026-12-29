from datetime import date, datetime
import enum

from sqlalchemy import (
    Boolean,
    Column,
    Date,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    Integer,
    JSON,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship

from app.db.connection import Base


class UserRole(enum.Enum):
    user = "user"
    admin = "admin"


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), nullable=False)
    email = Column(String(150), unique=True, nullable=False, index=True)
    password_hash = Column(String(255), nullable=False)
    role = Column(Enum(UserRole), default=UserRole.user, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    grievances = relationship("Grievance", back_populates="user")
    authority_assignment = relationship(
        "UserAuthority", back_populates="user", uselist=False, cascade="all, delete-orphan"
    )

    def __repr__(self):
        return f"<User(name={self.name!r}, role={self.role.value!r})>"


class UserAuthority(Base):
    """Maps a provisioned admin account to the authority it operates."""

    __tablename__ = "user_authorities"

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    authority_id = Column(String(80), ForeignKey("authorities.id"), nullable=False, index=True)

    user = relationship("User", back_populates="authority_assignment")
    authority = relationship("Authority")


class Authority(Base):
    __tablename__ = "authorities"

    id = Column(String(80), primary_key=True)
    rank = Column(Float, nullable=False, index=True)
    tier_level = Column(String(20), nullable=False, index=True)
    parent_authority_id = Column(String(80), ForeignKey("authorities.id"), nullable=True)
    name = Column(String(180), nullable=False)
    department = Column(String(220), nullable=False)
    jurisdiction = Column(String(300), nullable=False)
    head_title = Column(String(160), nullable=False)
    contact_email = Column(String(180), nullable=False)
    sla_hours = Column(Integer, nullable=False, default=24)
    equipment_status = Column(Text, nullable=True)
    is_apex = Column(Boolean, nullable=False, default=False)
    active = Column(Boolean, nullable=False, default=True)

    parent = relationship("Authority", remote_side=[id], backref="children")
    triages = relationship("GrievanceTriage", back_populates="authority")


class Grievance(Base):
    __tablename__ = "grievances"

    id = Column(Integer, primary_key=True, index=True)
    description = Column(Text, nullable=False)
    category = Column(String(100), nullable=True)
    priority = Column(String(50), nullable=True)
    region = Column(String(150), nullable=True)
    latitude = Column(String(50), nullable=True)
    longitude = Column(String(50), nullable=True)
    solution = Column(Text, nullable=True)
    status = Column(String(50), default="Pending", nullable=False, index=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)
    escalation_level = Column(Integer, default=1, nullable=False, index=True)
    owner_role = Column(String(40), default="DUTY_OFFICER", nullable=False, index=True)
    current_owner_name = Column(String(160), nullable=True)
    current_owner_email = Column(String(180), nullable=True)
    original_created_at = Column(DateTime, nullable=True, index=True)
    current_sla_deadline = Column(DateTime, nullable=True, index=True)
    human_intervention_required = Column(Boolean, default=False, nullable=False, index=True)
    reopen_count = Column(Integer, default=0, nullable=False)
    client_request_id = Column(String(80), unique=True, nullable=True, index=True)
    citizen_reply_status = Column(String(40), default="NONE", nullable=False, index=True)
    awaiting_reply_since = Column(DateTime, nullable=True, index=True)
    reminder_count = Column(Integer, default=0, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    category_id = Column(String(32), nullable=True, index=True)
    department_id = Column(String(32), nullable=True, index=True)
    policy_version_applied = Column(Integer, nullable=True, index=True)
    missing_fields_json = Column(JSON, nullable=False, default=list)
    invalid_fields_json = Column(JSON, nullable=False, default=list)
    custom_fields_json = Column(JSON, nullable=False, default=dict)
    sla_deadline = Column(DateTime, nullable=True, index=True)
    taluka = Column(String(120), nullable=True, index=True)
    identity_protected = Column(Boolean, nullable=False, default=False, index=True)
    human_review_required = Column(Boolean, nullable=False, default=False, index=True)
    evidence_mode = Column(String(40), nullable=False, default="default")
    escalation_hours = Column(String(32), nullable=False, default="24|12")
    policy_escalation_level = Column(Integer, nullable=False, default=0)
    escalation_timer_due_at = Column(DateTime, nullable=True, index=True)
    escalation_triggers_json = Column(JSON, nullable=False, default=list)
    overdue_flagged = Column(Boolean, nullable=False, default=False)
    before_photo_url = Column(String(500), nullable=True)
    before_photo_sha256 = Column(String(64), nullable=True, index=True)
    before_photo_phash = Column(String(64), nullable=True, index=True)
    before_photo_bytes = Column(LargeBinary, nullable=True)
    before_photo_mime = Column(String(64), nullable=True)
    before_photo_filename = Column(String(220), nullable=True)
    before_photo_lat = Column(Float, nullable=True)
    before_photo_lng = Column(Float, nullable=True)
    before_photo_timestamp = Column(DateTime, nullable=True)
    root_incident_id = Column(
        Integer,
        ForeignKey(
            "root_incidents.id",
            name="fk_grievances_root_incident_id",
            use_alter=True,
            ondelete="SET NULL",
        ),
        nullable=True,
        index=True,
    )

    user = relationship("User", back_populates="grievances")
    triage = relationship(
        "GrievanceTriage",
        back_populates="grievance",
        uselist=False,
        cascade="all, delete-orphan",
    )
    actions = relationship(
        "GrievanceAction",
        back_populates="grievance",
        cascade="all, delete-orphan",
        order_by="GrievanceAction.created_at",
    )
    events = relationship(
        "GrievanceEvent",
        back_populates="grievance",
        cascade="all, delete-orphan",
        order_by="GrievanceEvent.created_at",
    )
    checklist_items = relationship(
        "GrievanceChecklistItem",
        back_populates="grievance",
        cascade="all, delete-orphan",
        order_by="GrievanceChecklistItem.id",
    )
    incident_membership = relationship(
        "IncidentMembership",
        back_populates="grievance",
        uselist=False,
        cascade="all, delete-orphan",
    )
    action_logs = relationship(
        "AgentActionLog",
        back_populates="grievance",
        cascade="all, delete-orphan",
        order_by="AgentActionLog.created_at",
    )
    verifications = relationship(
        "RepairVerification",
        back_populates="grievance",
        cascade="all, delete-orphan",
        order_by="RepairVerification.created_at.desc()",
    )
    tasks = relationship(
        "GrievanceTask",
        back_populates="grievance",
        cascade="all, delete-orphan",
        order_by="GrievanceTask.task_id",
    )
    task_transfers = relationship(
        "TaskTransferHistory",
        back_populates="grievance",
        cascade="all, delete-orphan",
        order_by="TaskTransferHistory.transferred_at",
    )
    escalation_history = relationship(
        "EscalationHistory",
        back_populates="grievance",
        cascade="all, delete-orphan",
        order_by="EscalationHistory.triggered_at, EscalationHistory.id",
    )


class GrievanceTriage(Base):
    __tablename__ = "grievance_triage"

    grievance_id = Column(
        Integer,
        ForeignKey("grievances.id", ondelete="CASCADE"),
        primary_key=True,
    )
    tier = Column(String(40), nullable=False, index=True)
    tier_label = Column(String(120), nullable=False)
    title = Column(String(300), nullable=False)
    assigned_authority_id = Column(
        String(80), ForeignKey("authorities.id"), nullable=True, index=True
    )
    confidence = Column(Float, nullable=False)
    ai_reasoning = Column(Text, nullable=False)
    action_plan = Column(Text, nullable=False)
    work_order_id = Column(String(40), nullable=True, unique=True)
    sla_eta = Column(String(120), nullable=True)
    assigned_officer_name = Column(String(160), nullable=True)
    assigned_officer_role = Column(String(160), nullable=True)
    source = Column(String(40), nullable=False, default="Web Portal")
    language = Column(String(10), nullable=False, default="en")
    ward = Column(String(180), nullable=True)
    landmark = Column(String(240), nullable=True)
    pin_code = Column(String(20), nullable=True)
    transferred_at = Column(DateTime, nullable=True)
    sla_due_at = Column(DateTime, nullable=True, index=True)
    resolved_at = Column(DateTime, nullable=True)
    solved_by_local_body = Column(Boolean, nullable=False, default=False)
    resolution_note = Column(Text, nullable=True)

    grievance = relationship("Grievance", back_populates="triage")
    authority = relationship("Authority", back_populates="triages")


class GrievanceChecklistItem(Base):
    __tablename__ = "grievance_checklist_items"
    __table_args__ = (UniqueConstraint("grievance_id", "item_key"),)

    id = Column(Integer, primary_key=True)
    grievance_id = Column(
        Integer,
        ForeignKey("grievances.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    item_key = Column(String(60), nullable=False)
    label = Column(String(300), nullable=False)
    completed = Column(Boolean, nullable=False, default=False)
    completed_at = Column(DateTime, nullable=True)

    grievance = relationship("Grievance", back_populates="checklist_items")


class GrievanceAction(Base):
    __tablename__ = "grievance_actions"

    id = Column(Integer, primary_key=True)
    grievance_id = Column(
        Integer,
        ForeignKey("grievances.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    actor = Column(String(180), nullable=False)
    actor_user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    action = Column(String(60), nullable=False, index=True)
    details = Column(JSON, nullable=False, default=dict)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)

    grievance = relationship("Grievance", back_populates="actions")


class RootIncident(Base):
    """Shared field incident; each linked grievance retains its own ticket and audit."""

    __tablename__ = "root_incidents"

    id = Column(Integer, primary_key=True)
    incident_code = Column(String(32), nullable=True, unique=True, index=True)
    root_grievance_id = Column(Integer, ForeignKey("grievances.id"), nullable=False, unique=True)
    status = Column(String(20), nullable=False, default="OPEN", index=True)
    linked_count = Column(Integer, nullable=False, default=1)
    work_order_id = Column(String(40), nullable=True, index=True)
    category = Column(String(100), nullable=True)
    ward = Column(String(180), nullable=True)
    latitude = Column(Float, nullable=True)
    longitude = Column(Float, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False, index=True)

    root_grievance = relationship("Grievance", foreign_keys=[root_grievance_id])
    members = relationship(
        "IncidentMembership",
        back_populates="root_incident",
        cascade="all, delete-orphan",
    )
    events = relationship(
        "GrievanceEvent",
        back_populates="root_incident",
        cascade="all, delete-orphan",
        order_by="GrievanceEvent.created_at",
    )


class IncidentMembership(Base):
    __tablename__ = "incident_memberships"
    __table_args__ = (UniqueConstraint("root_incident_id", "grievance_id"),)

    id = Column(Integer, primary_key=True)
    root_incident_id = Column(Integer, ForeignKey("root_incidents.id", ondelete="CASCADE"), nullable=False, index=True)
    grievance_id = Column(Integer, ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False, unique=True, index=True)
    similarity_score = Column(Float, nullable=False, default=1.0)
    semantic_score = Column(Float, nullable=True)
    distance_km = Column(Float, nullable=True)
    hours_apart = Column(Float, nullable=True)
    geo_match_mode = Column(String(30), nullable=True)
    matched_factors = Column(JSON, nullable=False, default=list)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    root_incident = relationship("RootIncident", back_populates="members")
    grievance = relationship("Grievance", back_populates="incident_membership")


class GrievanceEvent(Base):
    """Append-only incident clustering, status propagation, and notification ledger."""

    __tablename__ = "grievance_events"

    id = Column(Integer, primary_key=True)
    grievance_id = Column(
        Integer,
        ForeignKey("grievances.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    root_incident_id = Column(
        Integer,
        ForeignKey("root_incidents.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    event_type = Column(String(60), nullable=False, index=True)
    actor = Column(String(180), nullable=False, default="AI_SYSTEM")
    previous_status = Column(String(50), nullable=True)
    new_status = Column(String(50), nullable=True)
    similarity_score = Column(Float, nullable=True)
    distance_km = Column(Float, nullable=True)
    hours_apart = Column(Float, nullable=True)
    message = Column(Text, nullable=False)
    event_metadata = Column("metadata", JSON, nullable=False, default=dict)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)

    grievance = relationship("Grievance", back_populates="events")
    root_incident = relationship("RootIncident", back_populates="events")


class SupervisorAlert(Base):
    __tablename__ = "supervisor_alerts"

    id = Column(Integer, primary_key=True)
    event_key = Column(String(180), nullable=False, unique=True)
    grievance_id = Column(Integer, ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False, index=True)
    authority_id = Column(String(80), ForeignKey("authorities.id"), nullable=True, index=True)
    alert_type = Column(String(40), nullable=False, default="SLA_75_PERCENT")
    threshold_percent = Column(Float, nullable=False, default=75.0)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)
    acknowledged_at = Column(DateTime, nullable=True)
    acknowledged_by_user_id = Column(Integer, ForeignKey("users.id"), nullable=True)

    grievance = relationship("Grievance")
    authority = relationship("Authority")
    acknowledged_by = relationship("User")


class WebhookOutbox(Base):
    """PII-free, retryable delivery queue for dispatch and supervisor events."""

    __tablename__ = "webhook_outbox"

    id = Column(Integer, primary_key=True)
    idempotency_key = Column(String(100), nullable=False, unique=True)
    event_type = Column(String(80), nullable=False, index=True)
    payload = Column(JSON, nullable=False)
    status = Column(String(20), nullable=False, default="PENDING", index=True)
    attempts = Column(Integer, nullable=False, default=0)
    next_attempt_at = Column(DateTime, nullable=True, index=True)
    last_status_code = Column(Integer, nullable=True)
    last_error = Column(String(300), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    delivered_at = Column(DateTime, nullable=True)


class AdminProvisionAudit(Base):
    __tablename__ = "admin_provision_audit"

    id = Column(Integer, primary_key=True)
    actor_user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    target_user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    authority_id = Column(String(80), ForeignKey("authorities.id"), nullable=False, index=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)

    actor = relationship("User", foreign_keys=[actor_user_id])
    target = relationship("User", foreign_keys=[target_user_id])
    authority = relationship("Authority")


class DepartmentDirectory(Base):
    """Official HackFusion 4.0 department routing directory seeded from `department_directory.csv`."""

    __tablename__ = "department_directory"

    department_id = Column(String(32), primary_key=True, index=True)
    department_name = Column(String(220), nullable=False, index=True)
    service_scope = Column(Text, nullable=True)
    jurisdiction_type = Column(String(120), nullable=True)
    jurisdiction_mapping = Column(Text, nullable=True)
    contact_email_demo = Column(String(180), nullable=True)
    contact_channel = Column(String(180), nullable=True)
    mock_webhook_id = Column(String(120), nullable=True)
    is_real_contact = Column(Boolean, nullable=False, default=False)
    notes = Column(Text, nullable=True)


class GrievanceCategoryMaster(Base):
    """Official HackFusion 4.0 30-row grievance category master seeded from `grievance_category_master.csv`."""

    __tablename__ = "grievance_category_master"

    category_id = Column(String(32), primary_key=True, index=True)
    category = Column(String(160), nullable=False, index=True)
    subcategory = Column(String(220), nullable=True)
    responsible_department_id = Column(
        String(32), ForeignKey("department_directory.department_id"), nullable=True, index=True
    )
    responsible_department = Column(String(220), nullable=True)
    default_assignee = Column(String(220), nullable=True)
    sla_days = Column(Integer, nullable=True)
    sensitive = Column(Boolean, nullable=False, default=False, index=True)
    identity_hiding = Column(Boolean, nullable=False, default=False)
    default_priority = Column(String(40), nullable=True)
    auto_resolution_allowed = Column(Boolean, nullable=False, default=False)
    policy_note = Column(Text, nullable=True)


class MockGrievanceHistory(Base):
    """Historical grievances (official 20 CSV columns + derived SLA baseline metrics)."""

    __tablename__ = "mock_grievance_history"

    id = Column(Integer, primary_key=True, index=True)
    grievance_id = Column(String(32), unique=True, nullable=True, index=True)
    complaint_text = Column(Text, nullable=True)
    category_id = Column(String(32), nullable=True, index=True)
    category = Column(String(160), nullable=False, index=True)
    subcategory = Column(String(220), nullable=True)
    department_id = Column(String(32), nullable=True, index=True)
    broad_location_taluka = Column(String(120), nullable=True, index=True)
    broad_location_locality = Column(String(180), nullable=True, index=True)
    submission_date = Column(Date, nullable=True, index=True)
    resolution_date = Column(Date, nullable=True)
    status = Column(String(60), nullable=True, index=True)
    resolution_text = Column(Text, nullable=True)
    citizen_feedback = Column(String(120), nullable=True)
    priority = Column(String(40), nullable=True)
    sla_days = Column(Integer, nullable=True)
    sensitive = Column(Boolean, nullable=True)
    identity_hiding = Column(Boolean, nullable=True)
    resolution_actor = Column(String(80), nullable=True)
    ai_auto_closed = Column(Boolean, nullable=True)
    data_origin = Column(String(60), nullable=True)
    # Derived SLA predictor baseline columns
    authority_id = Column(String(80), ForeignKey("authorities.id"), nullable=True, index=True)
    department = Column(String(220), nullable=False, index=True)
    ward = Column(String(180), nullable=False, index=True)
    sla_hours = Column(Integer, nullable=False)
    resolution_hours = Column(Float, nullable=False)
    breached = Column(Boolean, nullable=False, default=False, index=True)
    resolved_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)

    authority = relationship("Authority")


class EscalationAlert(Base):
    """Pre-emptive SLA breach, predicted overrun, and chronic recurrence escalation alerts."""

    __tablename__ = "escalation_alerts"

    id = Column(Integer, primary_key=True)
    grievance_id = Column(
        Integer,
        ForeignKey("grievances.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    root_incident_id = Column(
        Integer,
        ForeignKey("root_incidents.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    authority_id = Column(String(80), ForeignKey("authorities.id"), nullable=True, index=True)
    department = Column(String(220), nullable=False, index=True)
    alert_type = Column(String(40), nullable=False, index=True)
    severity = Column(String(20), nullable=False, index=True)
    message = Column(Text, nullable=False)
    alert_metadata = Column("metadata", JSON, nullable=False, default=dict)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)
    acknowledged_by = Column(String(180), nullable=True)
    acknowledged_by_user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    acknowledged_at = Column(DateTime, nullable=True, index=True)

    grievance = relationship("Grievance")
    root_incident = relationship("RootIncident")
    authority = relationship("Authority")
    acknowledged_by_user = relationship("User")


class DepartmentAssignee(Base):
    """Maps (department, ward) pairs to a responsible municipal officer for autonomous dispatch."""

    __tablename__ = "department_assignees"
    __table_args__ = (
        UniqueConstraint("department", "ward", name="uq_department_assignees_dept_ward"),
    )

    id = Column(Integer, primary_key=True, index=True)
    authority_id = Column(String(80), ForeignKey("authorities.id"), nullable=True, index=True)
    department = Column(String(220), nullable=False, index=True)
    category = Column(String(100), nullable=True, index=True)
    ward = Column(String(180), nullable=False, default="*", index=True)
    officer_name = Column(String(160), nullable=False)
    officer_role = Column(String(160), nullable=False)
    officer_email = Column(String(180), nullable=False)
    officer_whatsapp = Column(String(40), nullable=False)
    active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    authority = relationship("Authority")


class AgentActionLog(Base):
    """Audit receipt ledger for every autonomous backend tool call invoked by LangGraph."""

    __tablename__ = "agent_action_logs"

    id = Column(Integer, primary_key=True, index=True)
    grievance_id = Column(
        Integer,
        ForeignKey("grievances.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    tool_name = Column(String(80), nullable=False, index=True)
    arguments_json = Column(JSON, nullable=False, default=dict)
    result_status = Column(String(30), nullable=False, index=True)
    result_summary = Column(Text, nullable=False)
    execution_ms = Column(Float, nullable=False, default=0.0)
    actor = Column(String(180), nullable=False, default="AI_SYSTEM")
    trace_id = Column(String(64), nullable=True, index=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)

    grievance = relationship("Grievance", back_populates="action_logs")


class WebhookDelivery(Base):
    """Stores outbound async webhook payloads, target URLs, HTTP status codes, and simulated fallback receipts."""

    __tablename__ = "webhook_deliveries"

    id = Column(Integer, primary_key=True, index=True)
    grievance_id = Column(
        Integer,
        ForeignKey("grievances.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    event_type = Column(String(80), nullable=False, index=True)
    target_url = Column(String(500), nullable=False)
    payload_json = Column(JSON, nullable=False, default=dict)
    status = Column(String(30), nullable=False, index=True)
    http_status_code = Column(Integer, nullable=True)
    response_preview = Column(Text, nullable=True)
    execution_ms = Column(Float, nullable=False, default=0.0)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)

    grievance = relationship("Grievance")


class NotificationLog(Base):
    """Stores Email & WhatsApp status notifications dispatched to citizens and officials."""

    __tablename__ = "notification_logs"

    id = Column(Integer, primary_key=True, index=True)
    grievance_id = Column(
        Integer,
        ForeignKey("grievances.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    recipient = Column(String(180), nullable=False, index=True)
    recipient_role = Column(String(60), nullable=True)
    channel = Column(String(20), nullable=False, index=True)
    delivery_status = Column(String(30), nullable=False, index=True)
    subject = Column(String(240), nullable=True)
    message_preview = Column(Text, nullable=False)
    execution_ms = Column(Float, nullable=False, default=0.0)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)

    grievance = relationship("Grievance")


class AiAuditLog(Base):
    """PII-redacted agentic LangGraph execution trace ledger for public observability."""

    __tablename__ = "ai_audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    trace_id = Column(String(64), nullable=False, index=True)
    grievance_id = Column(
        Integer,
        ForeignKey("grievances.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    policy_tier = Column(String(40), nullable=False, index=True)
    decision = Column(String(60), nullable=False, index=True)
    actor = Column(String(60), nullable=False, default="AI_SYSTEM")
    node_path = Column(JSON, nullable=False, default=list)
    node_spans = Column(JSON, nullable=False, default=list)
    total_latency_ms = Column(Float, nullable=False, default=0.0)
    model_name = Column(String(80), nullable=False, default="gemini-2.5-flash")
    langfuse_url = Column(String(500), nullable=True)
    is_public_trace = Column(Boolean, nullable=False, default=False)
    redacted_summary = Column(Text, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)

    grievance = relationship("Grievance")


class PolicyVersion(Base):
    """Versioned live policy & schema update ledger (V1..V4+) with checksum idempotency."""

    __tablename__ = "policy_versions"

    id = Column(Integer, primary_key=True, index=True)
    version = Column(Integer, nullable=False, index=True)
    version_tag = Column(String(20), nullable=False, index=True)
    status = Column(String(20), nullable=False, index=True)  # ACTIVE, SUPERSEDED, REJECTED
    payload_json = Column(JSON, nullable=False, default=dict)
    checksum = Column(String(64), nullable=False, index=True)
    error_message = Column(Text, nullable=True)
    migrated_cases_count = Column(Integer, nullable=False, default=0)
    applied_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)


class CategoryPolicyRule(Base):
    """Live per-category routing, SLA, sensitivity, and dynamic schema rules queried on every request."""

    __tablename__ = "category_policy_rules"

    category_id = Column(String(32), primary_key=True, index=True)
    category_name = Column(String(160), nullable=False, index=True)
    department_id = Column(
        String(32),
        ForeignKey("department_directory.department_id"),
        nullable=False,
        index=True,
    )
    department_name = Column(String(220), nullable=True)
    sla_days = Column(Integer, nullable=False)
    sensitive = Column(Boolean, nullable=False, default=False)
    identity_hiding = Column(Boolean, nullable=False, default=False)
    subcategory = Column(String(220), nullable=True)
    default_assignee = Column(String(220), nullable=True)
    default_priority = Column(String(40), nullable=True)
    auto_resolution_allowed = Column(Boolean, nullable=False, default=True)
    policy_note = Column(Text, nullable=True)
    required_fields_json = Column(JSON, nullable=False, default=list)
    evidence_mode = Column(String(40), nullable=False, default="default")
    supervisor_escalation_hours = Column(Integer, nullable=False, default=24)
    senior_escalation_hours = Column(Integer, nullable=False, default=12)
    policy_version = Column(Integer, nullable=False, default=1, index=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

    department = relationship("DepartmentDirectory")


class PolicyLocalRule(Base):
    """Per-(category_id, taluka) policy override row parsed from snapshot `local_rules.csv`."""

    __tablename__ = "policy_local_rules"
    __table_args__ = (
        UniqueConstraint("category_id", "taluka", name="uq_policy_local_rule_cat_taluka"),
    )

    id = Column(Integer, primary_key=True, index=True)
    category_id = Column(String(32), nullable=False, index=True)
    taluka = Column(String(120), nullable=False, index=True)
    department_id = Column(
        String(32),
        ForeignKey("department_directory.department_id"),
        nullable=False,
        index=True,
    )
    department_name = Column(String(220), nullable=True)
    default_assignee = Column(String(220), nullable=True)
    sla_days = Column(Integer, nullable=False)
    require_review = Column(Boolean, nullable=False, default=False)
    policy_version = Column(Integer, nullable=False, default=1, index=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

    department = relationship("DepartmentDirectory")


class PolicyFieldDefinition(Base):
    """Dynamic schema question definitions parsed from snapshot `fields.csv`."""

    __tablename__ = "policy_field_definitions"

    field_id = Column(String(64), primary_key=True, index=True)
    prompt = Column(String(220), nullable=False)
    field_type = Column(String(32), nullable=False)  # text, integer, boolean, enum
    constraint_raw = Column(String(400), nullable=True)
    policy_version = Column(Integer, nullable=False, default=1, index=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)


class RepairVerification(Base):
    """Field officer repair verification & anti-spoofing audit record (human-gated closure)."""

    __tablename__ = "repair_verifications"

    id = Column(Integer, primary_key=True, index=True)
    verification_id = Column(String(32), nullable=False, unique=True, index=True)
    grievance_id = Column(
        Integer,
        ForeignKey("grievances.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    before_photo_url = Column(String(500), nullable=True)
    after_photo_url = Column(String(500), nullable=False)
    before_sha256 = Column(String(64), nullable=True, index=True)
    after_sha256 = Column(String(64), nullable=False, index=True)
    before_phash = Column(String(64), nullable=True, index=True)
    after_phash = Column(String(64), nullable=False, index=True)
    before_photo_bytes = Column(LargeBinary, nullable=True)
    after_photo_bytes = Column(LargeBinary, nullable=True)
    before_mime_type = Column(String(64), nullable=True)
    after_mime_type = Column(String(64), nullable=True)
    exif_timestamp = Column(DateTime, nullable=True)
    exif_lat = Column(Float, nullable=True)
    exif_lng = Column(Float, nullable=True)
    distance_from_complaint_meters = Column(Float, nullable=True)
    verdict = Column(String(40), nullable=False, index=True)  # PLAUSIBLE_FOR_REVIEW, NEEDS_MORE_EVIDENCE, SUSPICIOUS_HOLD
    matched_signals_json = Column(JSON, nullable=False, default=list)
    suspicious_signals_json = Column(JSON, nullable=False, default=list)
    uncertain_signals_json = Column(JSON, nullable=False, default=list)
    visual_change_summary = Column(Text, nullable=False)
    scene_consistent = Column(Boolean, nullable=True)
    human_decision = Column(String(40), nullable=False, default="PENDING", index=True)  # PENDING, APPROVED, REJECTED_REQUEST_REUPLOAD
    reviewer_note = Column(Text, nullable=True)
    reviewed_by = Column(String(160), nullable=True)
    reviewed_at = Column(DateTime, nullable=True)
    submitted_by = Column(String(160), nullable=True)
    langfuse_trace_id = Column(String(64), nullable=True)
    langfuse_trace_url = Column(String(500), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)

    grievance = relationship("Grievance", back_populates="verifications")


class GrievanceTask(Base):
    """Linked multi-department child task with dependency rules and loop escalation tracking."""

    __tablename__ = "grievance_tasks"

    task_id = Column(String(32), primary_key=True, index=True)
    grievance_id = Column(
        Integer,
        ForeignKey("grievances.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    title = Column(String(220), nullable=False)
    description = Column(Text, nullable=False, default="")
    owner_department_id = Column(
        String(32),
        ForeignKey("department_directory.department_id"),
        nullable=False,
        index=True,
    )
    deadline = Column(DateTime, nullable=False)
    status = Column(String(30), nullable=False, default="READY", index=True)
    depends_on_task_ids = Column(JSON, nullable=False, default=list)
    is_required = Column(Boolean, nullable=False, default=True)
    progress_version = Column(Integer, nullable=False, default=0)
    assigned_senior_officer = Column(String(220), nullable=True)
    latest_progress_note = Column(Text, nullable=True)
    evidence_note = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)
    updated_at = Column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )
    completed_at = Column(DateTime, nullable=True)

    grievance = relationship("Grievance", back_populates="tasks")
    owner_department = relationship("DepartmentDirectory")
    transfers = relationship(
        "TaskTransferHistory",
        back_populates="task",
        cascade="all, delete-orphan",
        order_by="TaskTransferHistory.transferred_at, TaskTransferHistory.id",
    )


class TaskTransferHistory(Base):
    """Immutable audit log of inter-department task hand-offs and A->B->A loop detection."""

    __tablename__ = "task_transfer_history"

    id = Column(Integer, primary_key=True, index=True)
    task_id = Column(
        String(32),
        ForeignKey("grievance_tasks.task_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    grievance_id = Column(
        Integer,
        ForeignKey("grievances.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    from_department_id = Column(
        String(32),
        ForeignKey("department_directory.department_id"),
        nullable=False,
        index=True,
    )
    to_department_id = Column(
        String(32),
        ForeignKey("department_directory.department_id"),
        nullable=False,
        index=True,
    )
    reason = Column(Text, nullable=False)
    progress_version_snapshot = Column(Integer, nullable=False, default=0)
    loop_detected = Column(Boolean, nullable=False, default=False, index=True)
    escalated_to = Column(String(220), nullable=True)
    transferred_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)

    task = relationship("GrievanceTask", back_populates="transfers")
    grievance = relationship("Grievance", back_populates="task_transfers")
    from_department = relationship(
        "DepartmentDirectory", foreign_keys=[from_department_id]
    )
    to_department = relationship(
        "DepartmentDirectory", foreign_keys=[to_department_id]
    )


class HotspotInspection(Base):
    """Stores officer approvals of AI-proposed preventive inspections for recurring hotspots."""

    __tablename__ = "hotspot_inspections"

    id = Column(Integer, primary_key=True, index=True)
    hotspot_id = Column(String(96), unique=True, nullable=False, index=True)
    locality = Column(String(180), nullable=False, index=True)
    category_group = Column(String(80), nullable=False, index=True)
    pattern_type = Column(String(40), nullable=False, default="RECURRING_HOTSPOT")
    status = Column(String(40), nullable=False, default="INSPECTION_APPROVED", index=True)
    actor = Column(String(60), nullable=False, default="HUMAN_OFFICER")
    approved_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    approved_by_email = Column(String(180), nullable=False)
    inspection_plan = Column(Text, nullable=False)
    notes = Column(Text, nullable=True)
    cited_grievance_ids = Column(JSON, nullable=False, default=list)
    primary_grievance_id = Column(
        Integer,
        ForeignKey("grievances.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    audit_event_id = Column(Integer, nullable=True)
    approved_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)

    approved_by = relationship("User")
    primary_grievance = relationship("Grievance")


class HotspotReview(Base):
    """Officer review decisions (`INSPECTION_APPROVED` / `DISMISSED_FALSE_POSITIVE`) for hotspot patterns."""

    __tablename__ = "hotspot_reviews"

    hotspot_id = Column(String(96), primary_key=True, index=True)
    decision = Column(String(40), nullable=False, index=True)  # INSPECTION_APPROVED | DISMISSED_FALSE_POSITIVE
    officer_note = Column(Text, nullable=True)
    reviewed_by = Column(String(180), nullable=False)
    reviewed_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)
    audit_event_id = Column(Integer, nullable=True)
    primary_grievance_id = Column(
        Integer,
        ForeignKey("grievances.id", ondelete="SET NULL"),
        nullable=True,
    )
    langfuse_trace_url = Column(String(500), nullable=True)

    primary_grievance = relationship("Grievance")


class EscalationHistory(Base):
    """Append-only timeline of citizen disputes, SLA escalations, and human intervention flags."""

    __tablename__ = "escalation_history"

    id = Column(Integer, primary_key=True, index=True)
    grievance_id = Column(
        Integer,
        ForeignKey("grievances.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    trigger_key = Column(String(120), unique=True, nullable=False, index=True)
    trigger_type = Column(String(40), nullable=False, index=True)
    from_level = Column(Integer, nullable=False)
    to_level = Column(Integer, nullable=False)
    from_owner = Column(String(220), nullable=False)
    to_owner = Column(String(220), nullable=False)
    previous_deadline = Column(DateTime, nullable=True)
    new_deadline = Column(DateTime, nullable=True)
    reason = Column(Text, nullable=False)
    notification_status = Column(String(40), nullable=False, default="SENT_LOGGED")
    notification_logged = Column(Boolean, nullable=False, default=True)
    triggered_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)

    grievance = relationship("Grievance", back_populates="escalation_history")


class EmailOtpChallenge(Base):
    """Hashed 6-digit email verification challenges for citizen signup and password changes."""

    __tablename__ = "email_otp_challenges"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String(150), nullable=False, index=True)
    purpose = Column(String(40), nullable=False, index=True)  # SIGNUP | PASSWORD_CHANGE
    code_hash = Column(String(128), nullable=False)
    verification_token_hash = Column(String(128), nullable=True, index=True)
    attempts = Column(Integer, default=0, nullable=False)
    max_attempts = Column(Integer, default=5, nullable=False)
    expires_at = Column(DateTime, nullable=False, index=True)
    verified_at = Column(DateTime, nullable=True)
    consumed_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)


