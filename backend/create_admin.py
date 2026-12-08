import argparse
import os
from pathlib import Path

from dotenv import load_dotenv

from app.auth.utils import hash_password
from app.db.connection import SessionLocal, initialize_database
from app.db.models import Authority, User, UserAuthority, UserRole
from app.services.authority_service import AUTHORITY_PASSWORD_ENVS, seed_default_authorities

BACKEND_DIR = Path(__file__).resolve().parent
load_dotenv(BACKEND_DIR / ".env")


def _upsert_admin(db, email: str, password: str, authority_id: str, name: str | None = None) -> None:
    authority = db.query(Authority).filter(Authority.id == authority_id, Authority.active.is_(True)).first()
    if not authority:
        raise SystemExit(f"Active authority not found: {authority_id}")

    resolved_name = (name or authority.head_title).strip() or "Authority Admin"
    user = db.query(User).filter(User.email == email).first()
    if user:
        if user.role != UserRole.admin:
            raise SystemExit(f"Email belongs to a citizen account: {email}")
        user.name = resolved_name
        user.password_hash = hash_password(password)
    else:
        user = User(
            name=resolved_name,
            email=email,
            password_hash=hash_password(password),
            role=UserRole.admin,
        )
        db.add(user)
        db.flush()

    assignment = db.query(UserAuthority).filter(UserAuthority.user_id == user.id).first()
    if assignment:
        assignment.authority_id = authority.id
    else:
        db.add(UserAuthority(user_id=user.id, authority_id=authority.id))
    print(f"Admin account provisioned: {email} -> {authority.name} ({authority.id})")


def provision_all() -> None:
    initialize_database()
    with SessionLocal() as db:
        seed_default_authorities(db)

        primary_email = os.getenv("ADMIN_EMAIL", "").strip().lower()
        primary_password = os.getenv("ADMIN_PASSWORD", "")
        primary_auth_id = os.getenv("ADMIN_AUTHORITY_ID", "auth-district-collector").strip()
        primary_name = os.getenv("ADMIN_NAME", "District Admin").strip() or "District Admin"
        if primary_email and primary_password:
            _upsert_admin(db, primary_email, primary_password, primary_auth_id, primary_name)

        for authority_id, env_key in AUTHORITY_PASSWORD_ENVS:
            password = os.getenv(env_key, "").strip()
            if not password:
                continue
            authority = db.query(Authority).filter(Authority.id == authority_id, Authority.active.is_(True)).first()
            if not authority:
                continue
            _upsert_admin(db, authority.contact_email.strip().lower(), password, authority_id, authority.head_title)

        db.commit()


def main():
    parser = argparse.ArgumentParser(description="Provision admin officer accounts.")
    parser.add_argument(
        "--all",
        action="store_true",
        help="Provision the primary admin plus every directory body configured in .env.",
    )
    args = parser.parse_args()

    if args.all:
        provision_all()
        return

    email = os.getenv("ADMIN_EMAIL", "").strip().lower()
    password = os.getenv("ADMIN_PASSWORD", "")
    authority_id = os.getenv("ADMIN_AUTHORITY_ID", "auth-district-collector").strip()
    name = os.getenv("ADMIN_NAME", "District Admin").strip() or "District Admin"
    if not email or not password:
        raise SystemExit("Set ADMIN_EMAIL and ADMIN_PASSWORD before creating an admin.")

    initialize_database()
    with SessionLocal() as db:
        seed_default_authorities(db)
        _upsert_admin(db, email, password, authority_id, name)
        db.commit()


if __name__ == "__main__":
    main()
