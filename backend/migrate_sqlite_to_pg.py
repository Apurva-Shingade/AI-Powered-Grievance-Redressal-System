"""Copy existing local SQLite rows into the active DATABASE_URL (e.g. Neon Postgres)."""

from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from app.config import BACKEND_DIR, DATABASE_URL
from app.db.connection import SessionLocal, initialize_database
from app.db.models import (
    Grievance,
    GrievanceAction,
    GrievanceChecklistItem,
    GrievanceTriage,
    User,
    UserAuthority,
)
from app.services.authority_service import seed_configured_admins, seed_default_authorities


def main() -> None:
    if DATABASE_URL.startswith("sqlite"):
        raise SystemExit("Active DATABASE_URL is SQLite. Set DATABASE_URL in backend/.env to Neon Postgres first.")

    sqlite_path = BACKEND_DIR / "grievance.db"
    if not sqlite_path.exists():
        raise SystemExit(f"Source SQLite database not found: {sqlite_path}")

    initialize_database()
    src_engine = create_engine(f"sqlite:///{sqlite_path.as_posix()}")
    SrcSession = sessionmaker(bind=src_engine)

    with SrcSession() as src, SessionLocal() as dst:
        seed_default_authorities(dst)
        seed_configured_admins(dst)

        user_id_map: dict[int, int] = {}
        for u in src.query(User).order_by(User.id).all():
            existing = dst.query(User).filter(User.email == u.email).first()
            if existing:
                user_id_map[u.id] = existing.id
                continue
            new_u = User(
                name=u.name,
                email=u.email,
                password_hash=u.password_hash,
                role=u.role,
                created_at=u.created_at,
            )
            dst.add(new_u)
            dst.flush()
            user_id_map[u.id] = new_u.id
            if u.authority_assignment:
                dst.add(
                    UserAuthority(
                        user_id=new_u.id,
                        authority_id=u.authority_assignment.authority_id,
                    )
                )

        migrated_grievances = 0
        for g in src.query(Grievance).order_by(Grievance.id).all():
            exists = (
                dst.query(Grievance.id)
                .filter(
                    Grievance.description == g.description,
                    Grievance.created_at == g.created_at,
                )
                .first()
            )
            if exists:
                continue
            new_g = Grievance(
                description=g.description,
                category=g.category,
                priority=g.priority,
                region=g.region,
                latitude=g.latitude,
                longitude=g.longitude,
                solution=g.solution,
                status=g.status,
                created_at=g.created_at,
                user_id=user_id_map.get(g.user_id) if g.user_id else None,
            )
            dst.add(new_g)
            dst.flush()
            if g.triage:
                t = g.triage
                dst.add(
                    GrievanceTriage(
                        grievance_id=new_g.id,
                        tier=t.tier,
                        tier_label=t.tier_label,
                        title=t.title,
                        assigned_authority_id=t.assigned_authority_id,
                        confidence=t.confidence,
                        ai_reasoning=t.ai_reasoning,
                        action_plan=t.action_plan,
                        work_order_id=t.work_order_id,
                        sla_eta=t.sla_eta,
                        source=t.source,
                        language=t.language,
                        ward=t.ward,
                        landmark=t.landmark,
                        pin_code=t.pin_code,
                        transferred_at=t.transferred_at,
                        sla_due_at=t.sla_due_at,
                        resolved_at=t.resolved_at,
                        solved_by_local_body=t.solved_by_local_body,
                        resolution_note=t.resolution_note,
                    )
                )
            for item in g.checklist_items:
                dst.add(
                    GrievanceChecklistItem(
                        grievance_id=new_g.id,
                        item_key=item.item_key,
                        label=item.label,
                        completed=item.completed,
                        completed_at=item.completed_at,
                    )
                )
            for act in g.actions:
                dst.add(
                    GrievanceAction(
                        grievance_id=new_g.id,
                        actor=act.actor,
                        actor_user_id=user_id_map.get(act.actor_user_id) if act.actor_user_id else None,
                        action=act.action,
                        details=act.details,
                        created_at=act.created_at,
                    )
                )
            migrated_grievances += 1

        dst.commit()
        user_count = dst.execute(text("SELECT COUNT(*) FROM users")).scalar_one()
        auth_count = dst.execute(text("SELECT COUNT(*) FROM authorities")).scalar_one()
        print(f"Migration complete -> users={user_count}, authorities={auth_count}, new_grievances={migrated_grievances}")


if __name__ == "__main__":
    main()
