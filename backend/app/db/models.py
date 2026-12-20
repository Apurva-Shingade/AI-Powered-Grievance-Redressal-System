from datetime import datetime
import enum

from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    Integer,
    JSON,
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
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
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
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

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

