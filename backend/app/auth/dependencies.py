from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from jose import jwt, JWTError
from sqlalchemy.orm import Session
from app.db.connection import get_db
from app.db.models import Authority, User, UserAuthority
from app.auth.utils import SECRET_KEY, ALGORITHM

# Define how we extract token from request headers
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/auth/login")

#Verify and decode JWT token
def get_current_user(
    token: str = Depends(oauth2_scheme),
    db: Session = Depends(get_db)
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

    user = db.query(User).filter(User.email == email).first()
    if not user:
        raise credentials_exception

    return user


#Check if current user is an admin
def require_admin(current_user: User = Depends(get_current_user)):
    if current_user.role.value != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin access required"
        )
    return current_user


def get_admin_authority(db: Session, admin: User) -> Authority:
    assignment = db.query(UserAuthority).filter(UserAuthority.user_id == admin.id).first()
    authority_id = assignment.authority_id if assignment else "auth-district-collector"
    authority = db.query(Authority).filter(Authority.id == authority_id).first()
    if not authority or not authority.active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin authority is unavailable")
    return authority


def require_district_admin(db: Session, admin: User) -> Authority:
    authority = get_admin_authority(db, admin)
    if authority.tier_level != "DISTRICT":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="District authority access required")
    return authority
