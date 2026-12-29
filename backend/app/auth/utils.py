from datetime import datetime, timedelta
import hashlib
import hmac
import secrets

from jose import JWTError, jwt
from passlib.context import CryptContext

from app.config import ACCESS_TOKEN_EXPIRE_MINUTES, JWT_ALGORITHM, JWT_SECRET


SECRET_KEY = JWT_SECRET
ALGORITHM = JWT_ALGORITHM
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")


def hash_password(password: str) -> str:
    if len(password.encode("utf-8")) > 72:
        raise ValueError("Password must be 72 bytes or fewer")
    return pwd_context.hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    if len(plain_password.encode("utf-8")) > 72:
        return False
    try:
        return pwd_context.verify(plain_password, hashed_password)
    except (ValueError, TypeError):
        return False


def create_access_token(data: dict) -> str:
    payload = data.copy()
    payload["exp"] = datetime.utcnow() + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def decode_token(token: str):
    try:
        return jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except JWTError:
        return None


def generate_numeric_otp(length: int = 6) -> str:
    """Return a cryptographically random zero-padded numeric OTP."""
    return f"{secrets.randbelow(10 ** length):0{length}d}"


def hash_otp_secret(raw_value: str, *, context: str) -> str:
    return hmac.new(
        SECRET_KEY.encode("utf-8"),
        f"lokvani-otp:{context}:{raw_value}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def verify_otp_secret(raw_value: str, expected_hash: str | None, *, context: str) -> bool:
    if not raw_value or not expected_hash:
        return False
    candidate = hash_otp_secret(raw_value, context=context)
    return hmac.compare_digest(candidate, expected_hash)


def mask_email_address(email: str) -> str:
    cleaned = (email or "").strip().lower()
    if "@" not in cleaned:
        return "***"
    local, domain = cleaned.split("@", 1)
    prefix = local[:2] if len(local) > 2 else local[:1]
    return f"{prefix}***@{domain}"
