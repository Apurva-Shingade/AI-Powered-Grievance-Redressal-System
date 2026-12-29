"""Verify database backup / restore integrity for LokVani (IGRS 2.0)."""

from __future__ import annotations

import json
from pathlib import Path
import sys

from sqlalchemy import func, inspect, text

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.db import models  # noqa: E402
from app.db.connection import SessionLocal, engine  # noqa: E402

REQUIRED_TABLES = (
    "users",
    "authorities",
    "grievances",
    "grievance_triage",
    "grievance_tasks",
    "repair_verifications",
    "mock_grievance_history",
    "policy_versions",
    "ai_audit_logs",
    "email_otp_challenges",
)


def verify_backup_integrity() -> dict:
    inspector = inspect(engine)
    existing_tables = set(inspector.get_table_names())
    missing_tables = [t for t in REQUIRED_TABLES if t not in existing_tables]
    if missing_tables:
        raise RuntimeError(f"Missing required tables in restored DB: {', '.join(missing_tables)}")

    with SessionLocal() as db:
        db.execute(text("SELECT 1"))
        users_count = db.query(func.count(models.User.id)).scalar() or 0
        grievances_count = db.query(func.count(models.Grievance.id)).scalar() or 0
        history_count = db.query(func.count(models.MockGrievanceHistory.id)).scalar() or 0
        authorities_count = db.query(func.count(models.Authority.id)).scalar() or 0
        policy_versions_count = db.query(func.count(models.PolicyVersion.id)).scalar() or 0

        orphaned_triage = (
            db.query(func.count(models.GrievanceTriage.grievance_id))
            .filter(
                ~models.GrievanceTriage.grievance_id.in_(
                    db.query(models.Grievance.id)
                )
            )
            .scalar()
            or 0
        )

    return {
        "status": "ok" if history_count >= 800 and orphaned_triage == 0 else "warning",
        "tables_verified": len(REQUIRED_TABLES),
        "users": int(users_count),
        "authorities": int(authorities_count),
        "grievances": int(grievances_count),
        "mock_grievance_history": int(history_count),
        "policy_versions": int(policy_versions_count),
        "orphaned_triage": int(orphaned_triage),
    }


if __name__ == "__main__":
    summary = verify_backup_integrity()
    print(json.dumps(summary, indent=2))
    if summary["status"] != "ok":
        sys.exit(1)
