import csv
from datetime import datetime, timedelta
import json
import os

from sqlalchemy.orm import Session

from app.auth.utils import hash_password
from app.config import BACKEND_DIR
from app.core.resilience import app_cache
from app.db.models import (
    Authority,
    DepartmentDirectory,
    Grievance,
    GrievanceTriage,
    User,
    UserAuthority,
    UserRole,
)
from app.services.ground_truth_service import load_master_rows


DEFAULT_AUTHORITIES = [
    {
        "id": "auth-district-collector",
        "rank": 1,
        "tier_level": "DISTRICT",
        "parent_authority_id": None,
        "name": "District Collectorate Apex",
        "department": "Apex Collectorate & Disaster Control",
        "jurisdiction": "Entire District",
        "head_title": "District Magistrate & Collector",
        "contact_email": "district.collector@nanded.gov.in",
        "sla_hours": 6,
        "equipment_status": "District command desk",
        "is_apex": True,
        "active": True,
    },
    {
        "id": "auth-tahsil-nanded",
        "rank": 2,
        "tier_level": "TAHSIL",
        "parent_authority_id": "auth-district-collector",
        "name": "Nanded Urban Tahsil Authority",
        "department": "Sub-Divisional Magistracy & Town Coordination",
        "jurisdiction": "Nanded town and tahsil revenue circle",
        "head_title": "Tahsildar & Town Nodal Officer",
        "contact_email": "tahsil.nanded@nanded.gov.in",
        "sla_hours": 12,
        "equipment_status": "Town coordination desk",
        "is_apex": False,
        "active": True,
    },
    {
        "id": "auth-health",
        "rank": 3,
        "tier_level": "LOCAL_BODY",
        "parent_authority_id": "auth-tahsil-nanded",
        "name": "District Civil Hospital Management",
        "department": "Hospital Operations & Clinical Safety",
        "jurisdiction": "District Civil Hospital and PHCs",
        "head_title": "Medical Superintendent",
        "contact_email": "hospital.body@nanded.gov.in",
        "sla_hours": 4,
        "equipment_status": "Clinical response team",
        "is_apex": False,
        "active": True,
    },
    {
        "id": "auth-fire",
        "rank": 4,
        "tier_level": "LOCAL_BODY",
        "parent_authority_id": "auth-tahsil-nanded",
        "name": "Fire Brigade & Emergency Rescue",
        "department": "Fire Suppression & Emergency Rescue",
        "jurisdiction": "Nanded city and MIDC corridors",
        "head_title": "Chief Fire Officer",
        "contact_email": "fire.body@nanded.gov.in",
        "sla_hours": 2,
        "equipment_status": "Emergency rescue unit",
        "is_apex": False,
        "active": True,
    },
    {
        "id": "auth-water",
        "rank": 5,
        "tier_level": "LOCAL_BODY",
        "parent_authority_id": "auth-tahsil-nanded",
        "name": "Water Supply & Drainage Board",
        "department": "Water Pipelines, Water Quality & Drainage",
        "jurisdiction": "Municipal water and sewer network",
        "head_title": "Executive Water Engineer",
        "contact_email": "water.body@nanded.gov.in",
        "sla_hours": 18,
        "equipment_status": "Water maintenance unit",
        "is_apex": False,
        "active": True,
    },
    {
        "id": "auth-sanitation",
        "rank": 6,
        "tier_level": "LOCAL_BODY",
        "parent_authority_id": "auth-tahsil-nanded",
        "name": "Solid Waste & Sanitation Wing",
        "department": "Solid Waste, Drain Desilting & Hygiene",
        "jurisdiction": "Municipal sanitation beats",
        "head_title": "Chief Sanitary Inspector",
        "contact_email": "sanitation.body@nanded.gov.in",
        "sla_hours": 18,
        "equipment_status": "Sanitation field unit",
        "is_apex": False,
        "active": True,
    },
    {
        "id": "auth-pwd",
        "rank": 7,
        "tier_level": "LOCAL_BODY",
        "parent_authority_id": "auth-tahsil-nanded",
        "name": "PWD Roads & Bridges Division",
        "department": "Roads, Bridges, Footpaths & Culverts",
        "jurisdiction": "Municipal arterial roads and bridges",
        "head_title": "Superintending Engineer (PWD)",
        "contact_email": "pwd.body@nanded.gov.in",
        "sla_hours": 36,
        "equipment_status": "Road maintenance unit",
        "is_apex": False,
        "active": True,
    },
    {
        "id": "auth-msedcl",
        "rank": 8,
        "tier_level": "LOCAL_BODY",
        "parent_authority_id": "auth-tahsil-nanded",
        "name": "MSEDCL Electrical & Streetlight Grid",
        "department": "Transformers, Feeder Lines & Streetlights",
        "jurisdiction": "Urban electrical subdivisions",
        "head_title": "Divisional Electrical Engineer",
        "contact_email": "msedcl.body@nanded.gov.in",
        "sla_hours": 24,
        "equipment_status": "Electrical maintenance unit",
        "is_apex": False,
        "active": True,
    },
]


def seed_default_authorities(db: Session) -> None:
    if db.query(Authority.id).first():
        return
    for values in DEFAULT_AUTHORITIES:
        db.add(Authority(**values))
        db.flush()
    db.commit()


AUTHORITY_PASSWORD_ENVS = (
    ("auth-district-collector", "DISTRICT_ADMIN_PASSWORD"),
    ("auth-tahsil-nanded", "TAHSIL_ADMIN_PASSWORD"),
    ("auth-health", "HOSPITAL_ADMIN_PASSWORD"),
    ("auth-fire", "FIRE_ADMIN_PASSWORD"),
    ("auth-water", "WATER_ADMIN_PASSWORD"),
    ("auth-sanitation", "SANITATION_ADMIN_PASSWORD"),
    ("auth-pwd", "PWD_ADMIN_PASSWORD"),
    ("auth-msedcl", "MSEDCL_ADMIN_PASSWORD"),
)


def seed_configured_admins(db: Session) -> None:
    """Create missing provisioned admin accounts from .env without overwriting existing users."""
    specs: list[tuple[str, str, str, str]] = []
    primary_email = os.getenv("ADMIN_EMAIL", "").strip().lower()
    primary_password = os.getenv("ADMIN_PASSWORD", "").strip()
    if primary_email and primary_password:
        specs.append(
            (
                primary_email,
                primary_password,
                os.getenv("ADMIN_AUTHORITY_ID", "auth-district-collector").strip(),
                os.getenv("ADMIN_NAME", "District Admin").strip() or "District Admin",
            )
        )

    authorities = {a.id: a for a in db.query(Authority).filter(Authority.active.is_(True)).all()}
    for authority_id, env_key in AUTHORITY_PASSWORD_ENVS:
        password = os.getenv(env_key, "").strip()
        authority = authorities.get(authority_id)
        if password and authority:
            specs.append(
                (authority.contact_email.strip().lower(), password, authority_id, authority.head_title)
            )

    created = False
    for email, password, authority_id, name in specs:
        if authority_id not in authorities:
            continue
        if db.query(User.id).filter(User.email == email).first():
            continue
        user = User(
            name=name,
            email=email,
            password_hash=hash_password(password),
            role=UserRole.admin,
        )
        db.add(user)
        db.flush()
        db.add(UserAuthority(user_id=user.id, authority_id=authority_id))
        created = True
    if created:
        db.commit()


def authority_payload(authority: Authority) -> dict:
    return {
        "id": authority.id,
        "rank": authority.rank,
        "tier_level": authority.tier_level,
        "parent_authority_id": authority.parent_authority_id,
        "name": authority.name,
        "department": authority.department,
        "jurisdiction": authority.jurisdiction,
        "head_title": authority.head_title,
        "contact_email": authority.contact_email,
        "sla_hours": authority.sla_hours,
        "equipment_status": authority.equipment_status,
        "is_apex": authority.is_apex,
        "active": authority.active,
    }


def get_cached_public_authorities(db: Session) -> list[dict]:
    """Cache-aside loader for active authorities ordered by rank."""
    return app_cache.get_or_set(
        "authorities:public",
        ttl_seconds=300.0,
        loader=lambda: [
            authority_payload(a)
            for a in (
                db.query(Authority)
                .filter(Authority.active.is_(True))
                .order_by(Authority.rank, Authority.name)
                .all()
            )
        ],
    )


def seed_demo_grievances_if_empty(db: Session) -> int:
    """Seed initial civic grievances from Master CSV (or bundled demo CSV) when DB is empty."""
    if os.getenv("SEED_DEMO_DATA", "true").strip().lower() not in {"1", "true", "yes", "on"}:
        return 0
    if db.query(Grievance.id).first() is not None:
        return 0

    rows, _error = load_master_rows()
    if not rows:
        rows, _error = load_master_rows(BACKEND_DIR / "data" / "demo_master_policy.csv")
    if not rows:
        return 0

    authorities = {
        a.id: a for a in db.query(Authority).filter(Authority.active.is_(True)).all()
    }
    fallback_authority = next(
        (a for a in authorities.values() if a.tier_level == "LOCAL_BODY"),
        next(iter(authorities.values()), None),
    )
    tier_labels = {
        "TYPE_1_SENSITIVE": "Type 1 · Sensitive Escalation",
        "TYPE_2_AUTOMATED": "Type 2 · Routine Civic Action",
        "TYPE_3_INVALID": "Type 3 · Manual Review Required",
    }

    inserted = 0
    now = datetime.utcnow()
    for row in rows:
        description = (row.get("description") or "").strip()
        if not description:
            continue
        tier = (row.get("tier") or "TYPE_2_AUTOMATED").upper()
        if tier not in tier_labels:
            tier = "TYPE_2_AUTOMATED"
        requested_auth_id = (row.get("authority_id") or "").strip()
        authority = authorities.get(requested_auth_id) or fallback_authority
        resolution_note = (row.get("resolution_note") or "").strip() or None
        status = (
            "Resolved"
            if resolution_note
            else "Escalated to Rank #1"
            if tier == "TYPE_1_SENSITIVE"
            else "Pending"
            if tier == "TYPE_3_INVALID"
            else "AI Auto-Dispatched"
        )
        sla_hours = authority.sla_hours if authority else 24

        grievance = Grievance(
            description=description,
            category=(row.get("category") or "General Civic").strip(),
            priority=(row.get("priority") or "Medium").strip(),
            region=(row.get("region") or "Nanded").strip(),
            status=status,
            user_id=None,
        )
        db.add(grievance)
        db.flush()
        db.add(
            GrievanceTriage(
                grievance_id=grievance.id,
                tier=tier,
                tier_label=tier_labels[tier],
                title=description[:160],
                assigned_authority_id=authority.id if authority else None,
                confidence=0.92,
                ai_reasoning="Bootstrapped from LokVani AI reference policy dataset.",
                action_plan=json.dumps(
                    [
                        "Inspect reported ward location and civic infrastructure.",
                        "Coordinate assigned field desk and update ticket progress.",
                    ]
                ),
                sla_eta=f"{sla_hours} hours",
                sla_due_at=now + timedelta(hours=sla_hours),
                resolved_at=now if status == "Resolved" else None,
                solved_by_local_body=bool(
                    status == "Resolved" and authority and authority.tier_level == "LOCAL_BODY"
                ),
                resolution_note=resolution_note,
            )
        )
        inserted += 1

    if inserted:
        db.commit()
        from app.services.incident_service import sync_missing_root_incidents

        sync_missing_root_incidents(db)
    return inserted


def invalidate_authority_cache() -> None:
    app_cache.invalidate_prefix("authorities:")


_FALLBACK_DEPARTMENT_DIRECTORY: tuple[dict[str, str], ...] = (
    {"department_id": "D001", "department_name": "Public Works Department", "service_scope": "Road maintenance, potholes, street infrastructure"},
    {"department_id": "D002", "department_name": "Water Supply Department", "service_scope": "Water supply, pipeline leakage, water quality"},
    {"department_id": "D003", "department_name": "Sanitation Department", "service_scope": "Waste collection, public cleanliness, drainage cleaning"},
    {"department_id": "D004", "department_name": "Public Health Department", "service_scope": "Public health facilities, sanitation-related health risks"},
    {"department_id": "D005", "department_name": "Electricity Distribution Department", "service_scope": "Streetlights, power supply and electrical hazards"},
    {"department_id": "D019", "department_name": "Disaster Management Cell", "service_scope": "Flooding, storm damage and emergency coordination"},
    {"department_id": "D020", "department_name": "District Grievance Coordination Cell", "service_scope": "Cross-department routing, tracking and escalation"},
)


_DEPT_SEEDED_CACHE_PREFIX = "departments:seeded:"


def seed_department_directory_if_empty(db: Session) -> int:
    """Idempotently seed `department_directory` from bundled CSV (with minimal fallback)."""
    bind_key = id(db.get_bind())
    if app_cache.get(f"{_DEPT_SEEDED_CACHE_PREFIX}{bind_key}"):
        return 0

    existing_ids = {row[0] for row in db.query(DepartmentDirectory.department_id).all()}
    if len(existing_ids) >= 20:
        app_cache.set(f"{_DEPT_SEEDED_CACHE_PREFIX}{bind_key}", True, ttl_seconds=300.0)
        return 0

    csv_path = BACKEND_DIR / "data" / "department_directory.csv"
    inserted = 0

    if csv_path.exists():
        with csv_path.open("r", encoding="utf-8-sig", newline="") as handle:
            for row in csv.DictReader(handle):
                did = (row.get("department_id") or "").strip()
                dname = (row.get("department_name") or "").strip()
                if not did or not dname or did in existing_ids:
                    continue
                existing_ids.add(did)
                db.add(
                    DepartmentDirectory(
                        department_id=did[:32],
                        department_name=dname[:220],
                        service_scope=(row.get("service_scope") or "").strip() or None,
                        jurisdiction_type=(row.get("jurisdiction_type") or "").strip()[:120] or None,
                        jurisdiction_mapping=(row.get("jurisdiction_mapping") or "").strip() or None,
                        contact_email_demo=(row.get("contact_email_demo") or "").strip()[:180] or None,
                        contact_channel=(row.get("contact_channel") or "").strip()[:180] or None,
                        mock_webhook_id=(row.get("mock_webhook_id") or "").strip()[:120] or None,
                        is_real_contact=str(row.get("is_real_contact") or "").strip().lower() in {"1", "true", "yes"},
                        notes=(row.get("notes") or "").strip() or None,
                    )
                )
                inserted += 1
    else:
        for item in _FALLBACK_DEPARTMENT_DIRECTORY:
            did = item["department_id"]
            if did in existing_ids:
                continue
            existing_ids.add(did)
            db.add(
                DepartmentDirectory(
                    department_id=did,
                    department_name=item["department_name"],
                    service_scope=item["service_scope"],
                    is_real_contact=False,
                )
            )
            inserted += 1

    if inserted:
        db.commit()
    return inserted
