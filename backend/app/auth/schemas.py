from datetime import datetime
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


OtpPurposeLiteral = Literal["SIGNUP", "PASSWORD_CHANGE"]


def _normalize_email(value: str) -> str:
    cleaned = value.strip().lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", cleaned):
        raise ValueError("Invalid email address")
    return cleaned


def _normalize_optional_otp(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if not re.fullmatch(r"\d{6}", cleaned):
        raise ValueError("Verification code must be a 6-digit number")
    return cleaned


class UserRegister(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    email: str = Field(min_length=3, max_length=150)
    password: str = Field(min_length=8, max_length=72)
    otp_code: str | None = None
    otp_verification_token: str | None = Field(default=None, max_length=200)
    turnstile_token: str | None = Field(default=None, max_length=4096)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if not cleaned:
            raise ValueError("Name cannot be blank")
        return cleaned

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return _normalize_email(value)

    @field_validator("password")
    @classmethod
    def check_password_bytes(cls, value: str) -> str:
        if len(value.encode("utf-8")) > 72:
            raise ValueError("Password must be 72 bytes or fewer")
        return value

    @field_validator("otp_code")
    @classmethod
    def check_otp_code(cls, value: str | None) -> str | None:
        return _normalize_optional_otp(value)

    @field_validator("otp_verification_token")
    @classmethod
    def clean_verif_token(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class EmailOtpRequest(BaseModel):
    email: str = Field(min_length=3, max_length=150)
    purpose: OtpPurposeLiteral = "SIGNUP"
    turnstile_token: str | None = Field(default=None, max_length=4096)

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return _normalize_email(value)


class EmailOtpVerify(BaseModel):
    email: str = Field(min_length=3, max_length=150)
    purpose: OtpPurposeLiteral = "SIGNUP"
    otp_code: str = Field(min_length=6, max_length=6)

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return _normalize_email(value)

    @field_validator("otp_code")
    @classmethod
    def check_otp_code(cls, value: str) -> str:
        cleaned = value.strip()
        if not re.fullmatch(r"\d{6}", cleaned):
            raise ValueError("Verification code must be a 6-digit number")
        return cleaned


class EmailOtpRequestResponse(BaseModel):
    sent: bool = True
    purpose: OtpPurposeLiteral
    email_masked: str
    expires_in_seconds: int
    delivery_mode: Literal["SMTP_EMAIL", "SIMULATED_LOCAL"]
    message: str
    demo_otp_preview: str | None = None


class EmailOtpVerifyResponse(BaseModel):
    verified: bool = True
    purpose: OtpPurposeLiteral
    verification_token: str
    expires_at: datetime
    message: str


class PasswordChangeRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=72)
    new_password: str = Field(min_length=8, max_length=72)
    otp_code: str | None = None
    otp_verification_token: str | None = Field(default=None, max_length=200)

    @field_validator("current_password", "new_password")
    @classmethod
    def check_password_bytes(cls, value: str) -> str:
        if len(value.encode("utf-8")) > 72:
            raise ValueError("Password must be 72 bytes or fewer")
        return value

    @field_validator("otp_code")
    @classmethod
    def check_otp_code(cls, value: str | None) -> str | None:
        return _normalize_optional_otp(value)

    @field_validator("otp_verification_token")
    @classmethod
    def clean_verif_token(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class PasswordChangeResponse(BaseModel):
    updated: bool = True
    message: str


class UserLogin(BaseModel):
    email: str = Field(min_length=3, max_length=150)
    password: str = Field(min_length=1, max_length=72)
    turnstile_token: str | None = Field(default=None, max_length=4096)

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return _normalize_email(value)

    @field_validator("password")
    @classmethod
    def check_password_bytes(cls, value: str) -> str:
        if len(value.encode("utf-8")) > 72:
            raise ValueError("Invalid email or password")
        return value


class AdminProvision(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    email: str = Field(min_length=3, max_length=150)
    password: str = Field(min_length=12, max_length=72)
    authority_id: str = Field(min_length=1, max_length=80)

    @field_validator("name")
    @classmethod
    def clean_admin_name(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if not cleaned:
            raise ValueError("Name cannot be blank")
        return cleaned

    @field_validator("email")
    @classmethod
    def normalize_admin_email(cls, value: str) -> str:
        return _normalize_email(value)

    @field_validator("password")
    @classmethod
    def check_admin_password_bytes(cls, value: str) -> str:
        if len(value.encode("utf-8")) > 72:
            raise ValueError("Password must be 72 bytes or fewer")
        return value


class AdminReassign(BaseModel):
    authority_id: str = Field(min_length=1, max_length=80)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: dict


class UserResponse(BaseModel):
    id: int
    name: str
    email: str
    role: str
    authority: dict | None = None

    model_config = ConfigDict(from_attributes=True)
