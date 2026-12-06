from sqlalchemy.orm import Session

from app.auth.utils import hash_password
from app.core.resilience import app_cache
from app.db.models import Authority, User, UserAuthority, UserRole
import os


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


def invalidate_authority_cache() -> None:
    app_cache.invalidate_prefix("authorities:")
