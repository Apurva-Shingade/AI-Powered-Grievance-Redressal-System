import os

from app.auth.utils import hash_password
from app.db.connection import SessionLocal, initialize_database
from app.db.models import Authority, User, UserAuthority, UserRole
from app.services.authority_service import seed_default_authorities


def main():
    email = os.getenv("ADMIN_EMAIL", "").strip().lower()
    password = os.getenv("ADMIN_PASSWORD", "")
    authority_id = os.getenv("ADMIN_AUTHORITY_ID", "auth-district-collector").strip()
    name = os.getenv("ADMIN_NAME", "District Admin").strip() or "District Admin"
    if not email or not password:
        raise SystemExit("Set ADMIN_EMAIL and ADMIN_PASSWORD before creating an admin.")

    initialize_database()
    with SessionLocal() as db:
        seed_default_authorities(db)
        authority = db.query(Authority).filter(Authority.id == authority_id, Authority.active.is_(True)).first()
        if not authority:
            raise SystemExit(f"Active authority not found: {authority_id}")
        user = db.query(User).filter(User.email == email).first()
        if user:
            if user.role != UserRole.admin:
                raise SystemExit("That email belongs to a citizen account; choose another admin email.")
            user.name = name
            user.password_hash = hash_password(password)
        else:
            user = User(name=name, email=email, password_hash=hash_password(password), role=UserRole.admin)
            db.add(user)
            db.flush()
        assignment = db.query(UserAuthority).filter(UserAuthority.user_id == user.id).first()
        if assignment:
            assignment.authority_id = authority.id
        else:
            db.add(UserAuthority(user_id=user.id, authority_id=authority.id))
        db.commit()
        print(f"Admin account provisioned: {email} -> {authority.name} ({authority.id})")


if __name__ == "__main__":
    main()
