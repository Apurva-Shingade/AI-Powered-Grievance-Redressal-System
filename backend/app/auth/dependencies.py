from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from jose import JWTError, jwt
from sqlalchemy.orm import Session, joinedload

from app.auth.utils import ALGORITHM, SECRET_KEY
from app.db.connection import get_db
from app.db.models import Authority, User, UserAuthority, UserRole

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/auth/login")


def get_current_user(
    token: str = Depends(oauth2_scheme),
    db: Session = Depends(get_db),
):
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )

    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        email: str = payload.get("sub")
        if email is None:
            raise credentials_exception
    except JWTError:
        raise credentials_exception

    user = (
        db.query(User)
        .options(joinedload(User.authority_assignment).joinedload(UserAuthority.authority))
        .filter(User.email == email)
        .first()
    )
    if not user:
        raise credentials_exception

    return user


def require_admin(current_user: User = Depends(get_current_user)):
    if current_user.role != UserRole.admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin access required",
        )
    return current_user


def resolve_user_authority(db: Session, user: User) -> Authority | None:
    """Resolve assigned Authority via preloaded relationship or apex default for admins."""
    if user.authority_assignment and user.authority_assignment.authority:
        return user.authority_assignment.authority
    if user.role == UserRole.admin:
        return db.query(Authority).filter(Authority.id == "auth-district-collector").first()
    return None


def get_admin_authority(db: Session, admin: User) -> Authority:
    authority = resolve_user_authority(db, admin)
    if not authority or not authority.active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin authority is unavailable",
        )
    return authority


def require_district_admin(db: Session, admin: User) -> Authority:
    authority = get_admin_authority(db, admin)
    if authority.tier_level != "DISTRICT":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="District authority access required",
        )
    return authority
