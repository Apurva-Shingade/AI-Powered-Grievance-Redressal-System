from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.auth.schemas import TokenResponse, UserLogin, UserRegister, UserResponse
from app.auth.utils import create_access_token, hash_password, verify_password
from app.db.connection import get_db
from app.db.models import Authority, User, UserAuthority, UserRole


router = APIRouter(prefix="/auth", tags=["Authentication"])


def _user_payload(user: User, db: Session) -> dict:
    authority = None
    assignment = db.query(UserAuthority).filter(UserAuthority.user_id == user.id).first()
    authority_id = assignment.authority_id if assignment else (
        "auth-district-collector" if user.role == UserRole.admin else None
    )
    if authority_id:
        authority = db.query(Authority).filter(Authority.id == authority_id).first()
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


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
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


@router.post("/login", response_model=TokenResponse)
def login_user(data: UserLogin, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == data.email).first()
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
