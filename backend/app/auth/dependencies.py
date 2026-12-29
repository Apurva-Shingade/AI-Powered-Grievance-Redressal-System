import re
from urllib.parse import urlparse

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from jose import JWTError, jwt
from sqlalchemy.orm import Session, joinedload

from app import config
from app.auth.utils import ALGORITHM, SECRET_KEY
from app.db.connection import get_db
from app.db.models import Authority, User, UserAuthority, UserRole

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/auth/login")
oauth2_optional_scheme = OAuth2PasswordBearer(tokenUrl="/auth/login", auto_error=False)
_UNSAFE_HTTP_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
_ORIGIN_REGEX = re.compile(config.ALLOWED_ORIGIN_REGEX) if config.ALLOWED_ORIGIN_REGEX else None


def _is_trusted_origin(origin: str) -> bool:
    cleaned = origin.strip().rstrip("/")
    if not cleaned:
        return False
    if cleaned in config.ALLOWED_ORIGINS:
        return True
    if _ORIGIN_REGEX and _ORIGIN_REGEX.fullmatch(cleaned):
        return True
    return False


def _enforce_cookie_csrf(request: Request) -> None:
    if request.method.upper() not in _UNSAFE_HTTP_METHODS:
        return

    origin = (request.headers.get("origin") or "").strip()
    if origin:
        if not _is_trusted_origin(origin):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Cross-site request blocked (untrusted origin).",
            )
        return

    referer = (request.headers.get("referer") or "").strip()
    if referer:
        parsed = urlparse(referer)
        ref_origin = f"{parsed.scheme}://{parsed.netloc}" if parsed.scheme and parsed.netloc else ""
        if not ref_origin or not _is_trusted_origin(ref_origin):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Cross-site request blocked (untrusted referer).",
            )
        return

    if config.IS_PRODUCTION and request.headers.get("x-requested-with") != "XMLHttpRequest":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Missing origin header for cookie-authenticated request.",
        )


def _extract_auth_token(request: Request | None, bearer_token: str | None) -> tuple[str | None, bool]:
    if bearer_token:
        return bearer_token, False
    if request is not None:
        cookie_token = request.cookies.get(config.AUTH_COOKIE_NAME)
        if cookie_token:
            return cookie_token, True
    return None, False


def _lookup_user_by_token(token: str, db: Session) -> User | None:
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        email: str | None = payload.get("sub")
        if email is None:
            return None
    except JWTError:
        return None

    return (
        db.query(User)
        .options(joinedload(User.authority_assignment).joinedload(UserAuthority.authority))
        .filter(User.email == email)
        .first()
    )


def get_current_user(
    request: Request = None,
    token: str | None = Depends(oauth2_optional_scheme),
    db: Session = Depends(get_db),
):
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    resolved_token, from_cookie = _extract_auth_token(request, token)
    if not resolved_token:
        raise credentials_exception
    if from_cookie and request is not None:
        _enforce_cookie_csrf(request)
    user = _lookup_user_by_token(resolved_token, db)
    if not user:
        raise credentials_exception
    return user


def get_optional_current_user(
    request: Request = None,
    token: str | None = Depends(oauth2_optional_scheme),
    db: Session = Depends(get_db),
) -> User | None:
    resolved_token, from_cookie = _extract_auth_token(request, token)
    if not resolved_token:
        return None
    if from_cookie and request is not None:
        _enforce_cookie_csrf(request)
    return _lookup_user_by_token(resolved_token, db)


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
