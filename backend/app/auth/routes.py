from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session, joinedload

from app.auth.dependencies import get_admin_authority, get_current_user, require_admin, resolve_user_authority
from app.auth.schemas import AdminProvision, AdminReassign, TokenResponse, UserLogin, UserRegister, UserResponse
from app.auth.utils import create_access_token, hash_password, verify_password
from app.core.resilience import rate_limit
from app.db.connection import get_db
from app.db.models import AdminProvisionAudit, Authority, GrievanceAction, SupervisorAlert, User, UserAuthority, UserRole


router = APIRouter(prefix="/auth", tags=["Authentication"])


def _user_payload(user: User, db: Session) -> dict:
    authority = resolve_user_authority(db, user)
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "role": user.role.value,
        "authority": {
            "id": authority.id,
            "rank": authority.rank,
            "tier_level": authority.tier_level,
            "name": authority.name,
            "head_title": authority.head_title,
        } if authority else None,
    }


def _token_for(user: User, db: Session) -> dict:
    token = create_access_token({"sub": user.email, "role": user.role.value})
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": _user_payload(user, db),
    }


@router.post(
    "/register",
    response_model=TokenResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("auth-register", max_requests=5, window_seconds=60))],
)
def register_user(data: UserRegister, db: Session = Depends(get_db)):
    if db.query(User.id).filter(User.email == data.email).first():
        raise HTTPException(status_code=409, detail="Email already registered")

    try:
        user = User(
            name=data.name,
            email=data.email,
            password_hash=hash_password(data.password),
            role=UserRole.user,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Email already registered")
    except (SQLAlchemyError, ValueError):
        db.rollback()
        raise HTTPException(status_code=500, detail="Could not create account")

    return _token_for(user, db)


@router.post(
    "/login",
    response_model=TokenResponse,
    dependencies=[Depends(rate_limit("auth-login", max_requests=10, window_seconds=60))],
)
def login_user(data: UserLogin, db: Session = Depends(get_db)):
    user = (
        db.query(User)
        .options(joinedload(User.authority_assignment).joinedload(UserAuthority.authority))
        .filter(User.email == data.email)
        .first()
    )
    if not user or not verify_password(data.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return _token_for(user, db)


@router.get("/me", response_model=UserResponse)
def get_profile(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return _user_payload(current_user, db)


def _provisionable_authorities(db: Session, admin: User) -> list[Authority]:
    authority = get_admin_authority(db, admin)
    if authority.tier_level == "DISTRICT":
        return (
            db.query(Authority)
            .filter(Authority.active.is_(True), Authority.tier_level.in_(["TAHSIL", "LOCAL_BODY"]))
            .order_by(Authority.rank, Authority.name)
            .all()
        )
    if authority.tier_level == "TAHSIL":
        return (
            db.query(Authority)
            .filter(
                Authority.active.is_(True),
                Authority.tier_level == "LOCAL_BODY",
                Authority.parent_authority_id == authority.id,
            )
            .order_by(Authority.rank, Authority.name)
            .all()
        )
    return []


def _authority_admin_payload(user: User, assignment: UserAuthority | None) -> dict:
    authority = assignment.authority if assignment else None
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "authority_id": authority.id if authority else None,
        "authority_name": authority.name if authority else None,
        "tier_level": authority.tier_level if authority else None,
        "created_at": user.created_at,
    }


@router.get("/admins/targets")
def get_admin_provision_targets(
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    return [
        {
            "id": authority.id,
            "name": authority.name,
            "tier_level": authority.tier_level,
            "rank": authority.rank,
            "parent_authority_id": authority.parent_authority_id,
        }
        for authority in _provisionable_authorities(db, admin)
    ]


@router.get("/admins")
def list_provisioned_admins(
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    authority = get_admin_authority(db, admin)
    if authority.tier_level == "DISTRICT":
        scoped_ids = [authority_id for (authority_id,) in db.query(Authority.id).filter(Authority.active.is_(True)).all()]
    elif authority.tier_level == "TAHSIL":
        child_ids = [
            authority_id for (authority_id,) in db.query(Authority.id).filter(
                Authority.parent_authority_id == authority.id,
                Authority.tier_level == "LOCAL_BODY",
            ).all()
        ]
        scoped_ids = [authority.id, *child_ids]
    else:
        scoped_ids = [authority.id]
    rows = (
        db.query(User, UserAuthority)
        .join(UserAuthority, UserAuthority.user_id == User.id)
        .options(joinedload(UserAuthority.authority))
        .filter(User.role == UserRole.admin, UserAuthority.authority_id.in_(scoped_ids))
        .order_by(User.created_at.desc())
        .all()
    )
    return [_authority_admin_payload(user, assignment) for user, assignment in rows]


@router.post("/admins", status_code=status.HTTP_201_CREATED)
def provision_admin(
    data: AdminProvision,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    targets = {authority.id: authority for authority in _provisionable_authorities(db, admin)}
    target = targets.get(data.authority_id)
    if not target:
        raise HTTPException(status_code=403, detail="This authority is outside your provisioning scope")
    if db.query(User.id).filter(User.email == data.email).first():
        raise HTTPException(status_code=409, detail="Email already registered")
    try:
        user = User(
            name=data.name,
            email=data.email,
            password_hash=hash_password(data.password),
            role=UserRole.admin,
        )
        db.add(user)
        db.flush()
        assignment = UserAuthority(user_id=user.id, authority_id=target.id)
        db.add(assignment)
        db.add(AdminProvisionAudit(
            actor_user_id=admin.id,
            target_user_id=user.id,
            authority_id=target.id,
        ))
        db.commit()
        db.refresh(user)
        db.refresh(assignment)
        return _authority_admin_payload(user, assignment)
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Email already registered")
    except SQLAlchemyError:
        db.rollback()
        raise HTTPException(status_code=500, detail="Could not provision administrator")


@router.get("/admins/audit")
def list_admin_provision_audit(
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    authority = get_admin_authority(db, admin)
    if authority.tier_level == "DISTRICT":
        scoped_ids = [authority_id for (authority_id,) in db.query(Authority.id).all()]
    elif authority.tier_level == "TAHSIL":
        child_ids = [
            authority_id for (authority_id,) in db.query(Authority.id).filter(
                Authority.parent_authority_id == authority.id,
                Authority.tier_level == "LOCAL_BODY",
            ).all()
        ]
        scoped_ids = [authority.id, *child_ids]
    else:
        scoped_ids = [authority.id]
    rows = (
        db.query(AdminProvisionAudit)
        .options(
            joinedload(AdminProvisionAudit.actor),
            joinedload(AdminProvisionAudit.target),
            joinedload(AdminProvisionAudit.authority),
        )
        .filter(AdminProvisionAudit.authority_id.in_(scoped_ids))
        .order_by(AdminProvisionAudit.created_at.desc())
        .limit(50)
        .all()
    )
    return [
        {
            "id": row.id,
            "actor_email": row.actor.email if row.actor else None,
            "actor_name": row.actor.name if row.actor else None,
            "target_email": row.target.email if row.target else None,
            "target_name": row.target.name if row.target else None,
            "authority_id": row.authority_id,
            "authority_name": row.authority.name if row.authority else None,
            "tier_level": row.authority.tier_level if row.authority else None,
            "created_at": row.created_at,
        }
        for row in rows
    ]


@router.patch("/admins/{user_id}")
def reassign_provisioned_admin(
    user_id: int,
    data: AdminReassign,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    targets = {authority.id: authority for authority in _provisionable_authorities(db, admin)}
    target_authority = targets.get(data.authority_id)
    if not target_authority:
        raise HTTPException(status_code=403, detail="Target authority is outside your provisioning scope")
    user = (
        db.query(User)
        .options(joinedload(User.authority_assignment))
        .filter(User.id == user_id, User.role == UserRole.admin)
        .first()
    )
    if not user:
        raise HTTPException(status_code=404, detail="Provisioned administrator not found")
    if user.id == admin.id:
        raise HTTPException(status_code=409, detail="You cannot reassign your own administrator account")
    current_assignment = user.authority_assignment
    if current_assignment and current_assignment.authority_id not in targets:
        raise HTTPException(status_code=403, detail="Administrator is outside your provisioning scope")
    if current_assignment:
        current_assignment.authority_id = target_authority.id
    else:
        current_assignment = UserAuthority(user_id=user.id, authority_id=target_authority.id)
        db.add(current_assignment)
    db.add(AdminProvisionAudit(
        actor_user_id=admin.id,
        target_user_id=user.id,
        authority_id=target_authority.id,
    ))
    db.commit()
    db.refresh(current_assignment)
    return _authority_admin_payload(user, current_assignment)


@router.delete("/admins/{user_id}")
def revoke_provisioned_admin(
    user_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    targets = {authority.id: authority for authority in _provisionable_authorities(db, admin)}
    user = (
        db.query(User)
        .options(joinedload(User.authority_assignment))
        .filter(User.id == user_id, User.role == UserRole.admin)
        .first()
    )
    if not user:
        raise HTTPException(status_code=404, detail="Provisioned administrator not found")
    if user.id == admin.id:
        raise HTTPException(status_code=409, detail="You cannot revoke your own administrator account")
    assignment = user.authority_assignment
    if not assignment or assignment.authority_id not in targets:
        raise HTTPException(status_code=403, detail="Administrator is outside your provisioning scope")
    db.query(GrievanceAction).filter(GrievanceAction.actor_user_id == user.id).update(
        {GrievanceAction.actor_user_id: None}, synchronize_session=False
    )
    db.query(SupervisorAlert).filter(SupervisorAlert.acknowledged_by_user_id == user.id).update(
        {SupervisorAlert.acknowledged_by_user_id: None}, synchronize_session=False
    )
    db.query(AdminProvisionAudit).filter(
        (AdminProvisionAudit.target_user_id == user.id) | (AdminProvisionAudit.actor_user_id == user.id)
    ).delete(synchronize_session=False)
    db.delete(user)
    db.commit()
    return {"message": "Administrator access revoked"}
