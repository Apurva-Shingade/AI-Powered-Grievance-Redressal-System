from datetime import datetime, timedelta
from email.message import EmailMessage
import logging
import os
import secrets
import smtplib

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
import httpx
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session, joinedload

from app import config
from app.auth.dependencies import (
    get_admin_authority,
    get_current_user,
    get_optional_current_user,
    require_admin,
    resolve_user_authority,
)
from app.auth.schemas import (
    AdminProvision,
    AdminReassign,
    EmailOtpRequest,
    EmailOtpRequestResponse,
    EmailOtpVerify,
    EmailOtpVerifyResponse,
    PasswordChangeRequest,
    PasswordChangeResponse,
    TokenResponse,
    UserLogin,
    UserRegister,
    UserResponse,
)
from app.auth.utils import (
    create_access_token,
    generate_numeric_otp,
    hash_otp_secret,
    hash_password,
    mask_email_address,
    verify_otp_secret,
    verify_password,
)
from app.core.resilience import _resolve_client_ip, enforce_rate_limit_key, rate_limit
from app.core.turnstile import verify_turnstile_token
from app.db.connection import get_db
from app.db.models import (
    AdminProvisionAudit,
    Authority,
    EmailOtpChallenge,
    GrievanceAction,
    SupervisorAlert,
    User,
    UserAuthority,
    UserRole,
)


router = APIRouter(prefix="/auth", tags=["Authentication"])
_auth_logger = logging.getLogger("lokvani.auth")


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


def _cookie_security_params(request: Request | None) -> tuple[bool, str]:
    forwarded_proto = (request.headers.get("x-forwarded-proto") or "").lower() if request else ""
    is_https = bool(
        config.AUTH_COOKIE_SECURE
        or (request is not None and request.url.scheme == "https")
        or forwarded_proto == "https"
    )
    samesite = config.AUTH_COOKIE_SAMESITE
    if not is_https and samesite == "none":
        samesite = "lax"
    return is_https, samesite


def _attach_session_cookie(response: Response | None, token: str, request: Request | None) -> None:
    if response is None:
        return
    is_https, samesite = _cookie_security_params(request)
    response.set_cookie(
        key=config.AUTH_COOKIE_NAME,
        value=token,
        max_age=config.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        httponly=True,
        secure=is_https,
        samesite=samesite,
        path="/",
    )


def _token_for(
    user: User,
    db: Session,
    *,
    response: Response | None = None,
    request: Request | None = None,
) -> dict:
    token = create_access_token({"sub": user.email, "role": user.role.value})
    _attach_session_cookie(response, token, request)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": _user_payload(user, db),
    }


def _is_local_demo_preview_allowed() -> bool:
    if config.ALLOW_DEMO_OTP_PREVIEW:
        return True
    if config.RESEND_API_KEY or config.SMTP_HOST:
        return False
    if os.getenv("RENDER") or config.APP_ENV in {"production", "staging"}:
        return False
    return True


def _deliver_otp_email(*, recipient_email: str, purpose: str, otp_code: str) -> tuple[str, str | None]:
    subject = (
        "LokVani Citizen Account Verification Code"
        if purpose == "SIGNUP"
        else "LokVani Password Change Verification Code"
    )
    action_text = "complete creating your citizen account" if purpose == "SIGNUP" else "confirm your password change"
    body = (
        f"Your 6-digit LokVani verification code is: {otp_code}\n\n"
        f"Enter this code within {config.OTP_EXPIRY_MINUTES} minutes to {action_text}.\n"
        "If you did not request this code, you can safely ignore this message."
    )
    if config.RESEND_API_KEY:
        try:
            resp = httpx.post(
                "https://api.resend.com/emails",
                headers={
                    "Authorization": f"Bearer {config.RESEND_API_KEY}",
                    "Content-Type": "application/json",
                },
                json={
                    "from": config.RESEND_FROM,
                    "to": [recipient_email],
                    "subject": subject,
                    "text": body,
                },
                timeout=8.0,
            )
            if 200 <= resp.status_code < 300:
                return "RESEND_API", None
            _auth_logger.warning("otp_resend_send_failed status=%s", resp.status_code)
            if not config.SIMULATE_NOTIFICATIONS and not config.ALLOW_DEMO_OTP_PREVIEW:
                raise HTTPException(
                    status_code=503,
                    detail="Could not deliver the verification email right now. Please try again shortly.",
                )
        except HTTPException:
            raise
        except Exception as exc:
            _auth_logger.warning("otp_resend_send_failed err=%s", type(exc).__name__)
            if not config.SIMULATE_NOTIFICATIONS and not config.ALLOW_DEMO_OTP_PREVIEW:
                raise HTTPException(
                    status_code=503,
                    detail="Could not deliver the verification email right now. Please try again shortly.",
                ) from exc

    if config.SMTP_HOST:
        msg = EmailMessage()
        msg["Subject"] = subject
        msg["From"] = config.SMTP_FROM
        msg["To"] = recipient_email
        msg.set_content(body)
        try:
            with smtplib.SMTP(config.SMTP_HOST, config.SMTP_PORT, timeout=8.0) as smtp:
                if config.SMTP_USE_TLS:
                    smtp.starttls()
                if config.SMTP_USER and config.SMTP_PASSWORD:
                    smtp.login(config.SMTP_USER, config.SMTP_PASSWORD)
                smtp.send_message(msg)
            return "SMTP_EMAIL", None
        except Exception as exc:
            _auth_logger.warning("otp_smtp_send_failed err=%s", type(exc).__name__)
            if not config.SIMULATE_NOTIFICATIONS and not config.ALLOW_DEMO_OTP_PREVIEW:
                raise HTTPException(
                    status_code=503,
                    detail="Could not deliver the verification email right now. Please try again shortly.",
                ) from exc

    masked = mask_email_address(recipient_email)
    _auth_logger.info("SIMULATED_OTP_EMAIL recipient=%s purpose=%s", masked, purpose)
    preview = otp_code if _is_local_demo_preview_allowed() else None
    return "SIMULATED_LOCAL", preview


def _authorize_otp_purpose(purpose: str, email: str, current_user: User | None) -> None:
    if purpose == "PASSWORD_CHANGE":
        if current_user is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Please sign in before requesting a password-change verification code.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        if current_user.email.strip().lower() != email.strip().lower():
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You can only verify your own signed-in email address.",
            )


def _get_active_otp_challenge(db: Session, *, email: str, purpose: str) -> EmailOtpChallenge:
    challenge = (
        db.query(EmailOtpChallenge)
        .filter(
            EmailOtpChallenge.email == email,
            EmailOtpChallenge.purpose == purpose,
            EmailOtpChallenge.consumed_at.is_(None),
        )
        .order_by(EmailOtpChallenge.created_at.desc(), EmailOtpChallenge.id.desc())
        .first()
    )
    if challenge is None:
        raise HTTPException(
            status_code=400,
            detail="No active 6-digit verification code found. Request a new code first.",
        )
    now = datetime.utcnow()
    if challenge.expires_at < now:
        raise HTTPException(
            status_code=400,
            detail="Your 6-digit verification code has expired. Request a new code.",
        )
    if challenge.attempts >= challenge.max_attempts:
        raise HTTPException(
            status_code=429,
            detail="Too many incorrect code attempts. Request a new 6-digit verification code.",
        )
    return challenge


def _verify_challenge_code(db: Session, *, challenge: EmailOtpChallenge, otp_code: str) -> None:
    if not verify_otp_secret(
        otp_code,
        challenge.code_hash,
        context=f"{challenge.email}:{challenge.purpose}",
    ):
        challenge.attempts = int(challenge.attempts or 0) + 1
        remaining = max(0, int(challenge.max_attempts or 5) - challenge.attempts)
        db.commit()
        if remaining == 0:
            raise HTTPException(
                status_code=429,
                detail="Too many incorrect code attempts. Request a new 6-digit verification code.",
            )
        raise HTTPException(
            status_code=400,
            detail=f"Incorrect 6-digit verification code. {remaining} attempt(s) remaining.",
        )


def _verify_and_consume_otp(
    db: Session,
    *,
    email: str,
    purpose: str,
    otp_code: str | None,
    verification_token: str | None,
) -> EmailOtpChallenge:
    challenge = _get_active_otp_challenge(db, email=email, purpose=purpose)
    now = datetime.utcnow()
    if verification_token:
        if challenge.verified_at is None or not verify_otp_secret(
            verification_token,
            challenge.verification_token_hash,
            context=f"token:{challenge.email}:{challenge.purpose}",
        ):
            raise HTTPException(
                status_code=400,
                detail="Email verification has expired or is invalid. Verify a new 6-digit code.",
            )
    elif otp_code:
        _verify_challenge_code(db, challenge=challenge, otp_code=otp_code)
    else:
        raise HTTPException(
            status_code=400,
            detail="Enter the 6-digit verification code sent to your email address.",
        )
    challenge.verified_at = challenge.verified_at or now
    challenge.consumed_at = now
    return challenge


@router.post(
    "/otp/request",
    response_model=EmailOtpRequestResponse,
    dependencies=[Depends(rate_limit("auth-otp-request", max_requests=5, window_seconds=60))],
)
def request_email_otp(
    data: EmailOtpRequest,
    request: Request = None,
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
):
    client_ip = _resolve_client_ip(request) if request is not None else "direct"
    enforce_rate_limit_key(
        "auth-otp-request-acct",
        f"{client_ip}:{data.email}",
        max_requests=5,
        window_seconds=60,
    )
    if data.purpose == "SIGNUP":
        verify_turnstile_token(data.turnstile_token, request=request)
    _authorize_otp_purpose(data.purpose, data.email, current_user)
    if data.purpose == "SIGNUP" and db.query(User.id).filter(User.email == data.email).first():
        raise HTTPException(status_code=409, detail="Email already registered")

    now = datetime.utcnow()
    db.query(EmailOtpChallenge).filter(
        EmailOtpChallenge.email == data.email,
        EmailOtpChallenge.purpose == data.purpose,
        EmailOtpChallenge.consumed_at.is_(None),
    ).update({EmailOtpChallenge.consumed_at: now}, synchronize_session=False)

    otp_code = generate_numeric_otp(6)
    expires_at = now + timedelta(minutes=config.OTP_EXPIRY_MINUTES)
    challenge = EmailOtpChallenge(
        email=data.email,
        purpose=data.purpose,
        code_hash=hash_otp_secret(otp_code, context=f"{data.email}:{data.purpose}"),
        attempts=0,
        max_attempts=config.OTP_MAX_ATTEMPTS,
        expires_at=expires_at,
    )
    db.add(challenge)
    db.flush()

    delivery_mode, demo_preview = _deliver_otp_email(
        recipient_email=data.email,
        purpose=data.purpose,
        otp_code=otp_code,
    )
    db.commit()

    masked = mask_email_address(data.email)
    return {
        "sent": True,
        "purpose": data.purpose,
        "email_masked": masked,
        "expires_in_seconds": config.OTP_EXPIRY_MINUTES * 60,
        "delivery_mode": delivery_mode,
        "message": f"Sent a 6-digit verification code to {masked}.",
        "demo_otp_preview": demo_preview,
    }


@router.post(
    "/otp/verify",
    response_model=EmailOtpVerifyResponse,
    dependencies=[Depends(rate_limit("auth-otp-verify", max_requests=10, window_seconds=60))],
)
def verify_email_otp(
    data: EmailOtpVerify,
    request: Request = None,
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
):
    client_ip = _resolve_client_ip(request) if request is not None else "direct"
    enforce_rate_limit_key(
        "auth-otp-verify-acct",
        f"{client_ip}:{data.email}",
        max_requests=10,
        window_seconds=60,
    )
    _authorize_otp_purpose(data.purpose, data.email, current_user)
    challenge = _get_active_otp_challenge(db, email=data.email, purpose=data.purpose)
    _verify_challenge_code(db, challenge=challenge, otp_code=data.otp_code)

    verification_token = secrets.token_urlsafe(32)
    now = datetime.utcnow()
    challenge.verified_at = now
    challenge.verification_token_hash = hash_otp_secret(
        verification_token,
        context=f"token:{challenge.email}:{challenge.purpose}",
    )
    db.commit()
    return {
        "verified": True,
        "purpose": data.purpose,
        "verification_token": verification_token,
        "expires_at": challenge.expires_at,
        "message": "6-digit verification code confirmed.",
    }


@router.post(
    "/register",
    response_model=TokenResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("auth-register", max_requests=5, window_seconds=60))],
)
def register_user(
    data: UserRegister,
    request: Request = None,
    response: Response = None,
    db: Session = Depends(get_db),
):
    client_ip = _resolve_client_ip(request) if request is not None else "direct"
    enforce_rate_limit_key(
        "auth-register-acct",
        f"{client_ip}:{data.email}",
        max_requests=5,
        window_seconds=60,
    )
    verify_turnstile_token(data.turnstile_token, request=request)
    if db.query(User.id).filter(User.email == data.email).first():
        raise HTTPException(status_code=409, detail="Email already registered")

    if config.AUTH_REQUIRE_SIGNUP_OTP:
        _verify_and_consume_otp(
            db,
            email=data.email,
            purpose="SIGNUP",
            otp_code=data.otp_code,
            verification_token=data.otp_verification_token,
        )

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

    return _token_for(user, db, response=response, request=request)


@router.post(
    "/password/change",
    response_model=PasswordChangeResponse,
    dependencies=[Depends(rate_limit("auth-password-change", max_requests=8, window_seconds=60))],
)
def change_password(
    data: PasswordChangeRequest,
    request: Request = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    client_ip = _resolve_client_ip(request) if request is not None else "direct"
    enforce_rate_limit_key(
        "auth-password-change-user",
        f"{client_ip}:{current_user.id}",
        max_requests=8,
        window_seconds=60,
    )
    if not verify_password(data.current_password, current_user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Current password is incorrect",
        )
    if data.new_password == data.current_password:
        raise HTTPException(
            status_code=400,
            detail="Choose a new password that is different from your current password.",
        )

    _verify_and_consume_otp(
        db,
        email=current_user.email.strip().lower(),
        purpose="PASSWORD_CHANGE",
        otp_code=data.otp_code,
        verification_token=data.otp_verification_token,
    )
    current_user.password_hash = hash_password(data.new_password)
    db.commit()
    return {
        "updated": True,
        "message": "Your password has been updated cleanly.",
    }


@router.post(
    "/login",
    response_model=TokenResponse,
    dependencies=[Depends(rate_limit("auth-login", max_requests=10, window_seconds=60))],
)
def login_user(
    data: UserLogin,
    request: Request = None,
    response: Response = None,
    db: Session = Depends(get_db),
):
    client_ip = _resolve_client_ip(request) if request is not None else "direct"
    enforce_rate_limit_key(
        "auth-login-acct",
        f"{client_ip}:{data.email}",
        max_requests=10,
        window_seconds=60,
    )
    verify_turnstile_token(data.turnstile_token, request=request)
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
    return _token_for(user, db, response=response, request=request)


@router.post("/logout")
def logout_user(request: Request = None, response: Response = None):
    if response is not None:
        is_https, samesite = _cookie_security_params(request)
        response.delete_cookie(
            key=config.AUTH_COOKIE_NAME,
            path="/",
            httponly=True,
            secure=is_https,
            samesite=samesite,
        )
    return {"logged_out": True}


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


@router.get(
    "/admins/targets",
    dependencies=[Depends(rate_limit("auth-admin-read", max_requests=60, window_seconds=60))],
)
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


@router.get(
    "/admins",
    dependencies=[Depends(rate_limit("auth-admin-read", max_requests=60, window_seconds=60))],
)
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


@router.post(
    "/admins",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("auth-admin-write", max_requests=20, window_seconds=60))],
)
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


@router.get(
    "/admins/audit",
    dependencies=[Depends(rate_limit("auth-admin-read", max_requests=60, window_seconds=60))],
)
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


@router.patch(
    "/admins/{user_id}",
    dependencies=[Depends(rate_limit("auth-admin-write", max_requests=20, window_seconds=60))],
)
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


@router.delete(
    "/admins/{user_id}",
    dependencies=[Depends(rate_limit("auth-admin-write", max_requests=20, window_seconds=60))],
)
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
