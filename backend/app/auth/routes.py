from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session, joinedload

from app.auth.dependencies import get_current_user, resolve_user_authority
from app.auth.schemas import TokenResponse, UserLogin, UserRegister, UserResponse
from app.auth.utils import create_access_token, hash_password, verify_password
from app.core.resilience import rate_limit
from app.db.connection import get_db
from app.db.models import User, UserAuthority, UserRole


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
