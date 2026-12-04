import secrets
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth.dependencies import require_admin, require_district_admin
from app.db.connection import get_db
from app.db.models import Authority, Grievance, GrievanceAction, GrievanceTriage, User, UserAuthority
from app.db.schemas import AuthorityCreate, AuthorityUpdate
from app.services.authority_service import authority_payload


router = APIRouter(prefix="/authorities", tags=["Authorities"])
AI_ACTOR = "AI_SYSTEM"


@router.get("/public")
def list_public_authorities(db: Session = Depends(get_db)):
    authorities = (
        db.query(Authority)
        .filter(Authority.active.is_(True))
        .order_by(Authority.rank, Authority.name)
        .all()
    )
    return [authority_payload(authority) for authority in authorities]


def _active_children_exist(db: Session, authority_id: str) -> bool:
    return bool(
        db.query(Authority.id)
        .filter(Authority.parent_authority_id == authority_id, Authority.active.is_(True))
        .first()
    )


def _reassign_active_grievances(
    db: Session,
    authority: Authority,
    district: Authority,
) -> int:
    assigned = (
        db.query(Grievance, GrievanceTriage)
        .join(GrievanceTriage, Grievance.id == GrievanceTriage.grievance_id)
        .filter(
            GrievanceTriage.assigned_authority_id == authority.id,
            Grievance.status != "Resolved",
        )
        .all()
    )
    for grievance, triage in assigned:
        triage.assigned_authority_id = district.id
        triage.transferred_at = datetime.utcnow()
        triage.sla_eta = f"{district.sla_hours}h Mandatory Evaluation"
        triage.sla_due_at = datetime.utcnow() + timedelta(hours=district.sla_hours)
        grievance.status = "Escalated to Rank #1"
        db.add(
            GrievanceAction(
                grievance_id=grievance.id,
                actor=AI_ACTOR,
                action="AUTHORITY_REMOVED_REASSIGNED",
                details={
                    "from_authority_id": authority.id,
                    "from": authority.name,
                    "to_authority_id": district.id,
                    "to": district.name,
                },
            )
        )
    return len(assigned)


@router.get("")
def list_authorities(
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    authorities = db.query(Authority).order_by(Authority.rank, Authority.name).all()
    return [authority_payload(authority) for authority in authorities]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_authority(
    payload: AuthorityCreate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    require_district_admin(db, admin)
    if payload.tier_level == "DISTRICT":
        if not payload.is_apex:
            raise HTTPException(status_code=422, detail="The District Authority must be the apex")
        if db.query(Authority).filter(Authority.is_apex.is_(True)).first():
            raise HTTPException(status_code=409, detail="A District Authority already exists")
        if payload.parent_authority_id:
            raise HTTPException(status_code=422, detail="The District Authority cannot have a parent")
    if payload.is_apex and payload.tier_level != "DISTRICT":
        raise HTTPException(status_code=422, detail="Only a District Authority can be the apex")
    if payload.tier_level != "DISTRICT":
        parent = db.query(Authority).filter(Authority.id == payload.parent_authority_id).first()
        if not parent or not parent.active:
            raise HTTPException(status_code=422, detail="An active parent authority is required")
        if payload.tier_level == "TAHSIL" and parent.tier_level != "DISTRICT":
            raise HTTPException(status_code=422, detail="Tahsil authorities must report to the District")
        if payload.tier_level == "LOCAL_BODY" and parent.tier_level != "TAHSIL":
            raise HTTPException(status_code=422, detail="Local Bodies must report to a Tahsil")

    authority_id = payload.id or f"auth-custom-{secrets.token_hex(5)}"
    if db.query(Authority.id).filter(Authority.id == authority_id).first():
        raise HTTPException(status_code=409, detail="Authority ID already exists")
    values = payload.model_dump(exclude={"id"})
    authority = Authority(id=authority_id, **values)
    db.add(authority)
    db.commit()
    db.refresh(authority)
    return authority_payload(authority)


@router.put("/{authority_id}")
def update_authority(
    authority_id: str,
    payload: AuthorityUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    require_district_admin(db, admin)
    authority = db.query(Authority).filter(Authority.id == authority_id).first()
    if not authority:
        raise HTTPException(status_code=404, detail="Authority not found")
    values = payload.model_dump(exclude_unset=True)
    if values.get("active") is False and authority.active and db.query(UserAuthority.user_id).filter(
        UserAuthority.authority_id == authority.id
    ).first():
        raise HTTPException(status_code=409, detail="Reassign provisioned admin accounts before deactivating this authority")
    parent_id = values.get("parent_authority_id", authority.parent_authority_id)
    tier = values.get("tier_level", authority.tier_level)
    if authority.is_apex and values.get("active") is False:
        raise HTTPException(status_code=409, detail="The District Authority must remain active")
    if values.get("active") is False and _active_children_exist(db, authority.id):
        raise HTTPException(status_code=409, detail="Deactivate child authorities first")
    if (
        "tier_level" in values
        and values["tier_level"] != authority.tier_level
        and _active_children_exist(db, authority.id)
    ):
        raise HTTPException(status_code=409, detail="An authority with active children cannot change tiers")
    if parent_id == authority.id:
        raise HTTPException(status_code=422, detail="An authority cannot report to itself")
    if tier == "DISTRICT":
        values["parent_authority_id"] = None
        if not authority.is_apex and db.query(Authority).filter(Authority.is_apex.is_(True)).first():
            raise HTTPException(status_code=409, detail="A District Authority already exists")
    else:
        parent = db.query(Authority).filter(Authority.id == parent_id).first()
        expected_parent_tier = "DISTRICT" if tier == "TAHSIL" else "TAHSIL"
        if not parent or not parent.active or parent.tier_level != expected_parent_tier:
            raise HTTPException(status_code=422, detail="Parent authority does not match the selected tier")
    reassigned_count = 0
    if values.get("active") is False and authority.active:
        district = db.query(Authority).filter(Authority.is_apex.is_(True), Authority.active.is_(True)).first()
        if not district:
            raise HTTPException(status_code=409, detail="No active District Authority is available")
        reassigned_count = _reassign_active_grievances(db, authority, district)
    for key, value in values.items():
        setattr(authority, key, value)
    db.commit()
    db.refresh(authority)
    return {**authority_payload(authority), "reassigned_grievances": reassigned_count}


@router.delete("/{authority_id}")
def deactivate_authority(
    authority_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    require_district_admin(db, admin)
    authority = db.query(Authority).filter(Authority.id == authority_id).first()
    if not authority:
        raise HTTPException(status_code=404, detail="Authority not found")
    if authority.is_apex:
        raise HTTPException(status_code=409, detail="The District Authority cannot be removed")
    if db.query(UserAuthority.user_id).filter(UserAuthority.authority_id == authority.id).first():
        raise HTTPException(status_code=409, detail="Reassign provisioned admin accounts before removing this authority")
    if _active_children_exist(db, authority.id):
        raise HTTPException(status_code=409, detail="Deactivate child authorities first")
    district = db.query(Authority).filter(Authority.is_apex.is_(True), Authority.active.is_(True)).first()
    if not district:
        raise HTTPException(status_code=409, detail="No active District Authority is available")

    reassigned_count = _reassign_active_grievances(db, authority, district)
    authority.active = False
    db.commit()
    return {
        "message": "Authority deactivated",
        "reassigned_grievances": reassigned_count,
    }
