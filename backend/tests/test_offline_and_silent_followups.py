"""End-to-end tests for Extension 05: Offline Idempotency, Silent Citizen Reminders & Silence != Agreement."""

from __future__ import annotations

import atexit
from datetime import datetime, timedelta
import os
from pathlib import Path
import sys
import tempfile
import unittest
import uuid

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

_TEMP_DIR = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
_TEST_DB_PATH = Path(_TEMP_DIR.name) / "lokvani_ext05_offline_silent_test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ["RATE_LIMIT_ENABLED"] = "false"
os.environ.setdefault("JWT_SECRET", "test-only-lokvani-ext05-offline-silent-secret-32b")

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import inspect  # noqa: E402

from app.auth import utils as auth_utils  # noqa: E402
from app.core.resilience import reset_all_rate_limiters  # noqa: E402
from app.db import models  # noqa: E402
from app.db.connection import SessionLocal, engine, initialize_database  # noqa: E402
from app.main import app  # noqa: E402
from app.services.authority_service import seed_default_authorities  # noqa: E402
from app.services.incident_service import format_ticket_code  # noqa: E402

atexit.register(engine.dispose)


class OfflineIdempotencyAndSilentFollowupsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        initialize_database()
        reset_all_rate_limiters()
        with SessionLocal() as db:
            seed_default_authorities(db)
            cls.citizen = models.User(
                name="Meera Sawant",
                email="meera.ext05@example.test",
                password_hash=auth_utils.hash_password("CitizenPass#2026"),
                role=models.UserRole.user,
            )
            cls.other_citizen = models.User(
                name="Kiran Joshi",
                email="kiran.ext05@example.test",
                password_hash=auth_utils.hash_password("CitizenPass#2026"),
                role=models.UserRole.user,
            )
            cls.district_admin = models.User(
                name="District Officer",
                email="collector.ext05@nanded.gov.in",
                password_hash=auth_utils.hash_password("DistrictPass#2026"),
                role=models.UserRole.admin,
            )
            db.add_all([cls.citizen, cls.other_citizen, cls.district_admin])
            db.commit()
            db.refresh(cls.citizen)
            db.refresh(cls.other_citizen)
            db.refresh(cls.district_admin)

            db.add(
                models.UserAuthority(
                    user_id=cls.district_admin.id,
                    authority_id="auth-district-collector",
                )
            )
            db.commit()

            cls.citizen_id = cls.citizen.id
            cls.citizen_token = auth_utils.create_access_token(
                {"sub": cls.citizen.email, "user_id": cls.citizen.id, "role": "user"}
            )
            cls.other_citizen_token = auth_utils.create_access_token(
                {"sub": cls.other_citizen.email, "user_id": cls.other_citizen.id, "role": "user"}
            )
            cls.admin_token = auth_utils.create_access_token(
                {"sub": cls.district_admin.email, "user_id": cls.district_admin.id, "role": "admin"}
            )

        cls.client = TestClient(app)

    def test_01_schema_columns_and_offline_retry_idempotency(self) -> None:
        inspector = inspect(engine)
        grievance_cols = {col["name"] for col in inspector.get_columns("grievances")}
        for expected in (
            "client_request_id",
            "citizen_reply_status",
            "awaiting_reply_since",
            "reminder_count",
        ):
            self.assertIn(expected, grievance_cols)

        req_uuid = str(uuid.uuid4())
        payload = {
            "description": "Streetlight transformer sparking near Vazirabad market road.",
            "ward": "Nanded",
            "taluka": "Nanded",
            "landmark": "Vazirabad Market Gate",
            "pin_code": "431601",
            "latitude": 19.1692,
            "longitude": 77.3197,
            "source": "Web Portal",
            "language": "en",
            "client_request_id": req_uuid,
        }

        first = self.client.post(
            "/grievances",
            headers={"Authorization": f"Bearer {self.citizen_token}"},
            json=payload,
        )
        self.assertEqual(first.status_code, 201, first.text)
        first_body = first.json()
        self.assertFalse(first_body["already_received"])
        self.assertEqual(first_body["client_request_id"], req_uuid)
        first_ticket = first_body["grievance_id"]
        first_id = first_body["id"]
        first_wo = first_body.get("work_order_id")

        with SessionLocal() as db:
            events_count_before = db.query(models.GrievanceEvent).filter_by(grievance_id=first_id).count()
            grievances_count_before = db.query(models.Grievance).filter_by(client_request_id=req_uuid).count()
            self.assertEqual(grievances_count_before, 1)

        # Retry twice with exact same client_request_id (simulating offline queue retries)
        retry_1 = self.client.post(
            "/grievances",
            headers={"Authorization": f"Bearer {self.citizen_token}"},
            json=payload,
        )
        self.assertEqual(retry_1.status_code, 200, retry_1.text)
        retry_1_body = retry_1.json()
        self.assertTrue(retry_1_body["already_received"])
        self.assertEqual(retry_1_body["grievance_id"], first_ticket)
        self.assertEqual(retry_1_body["id"], first_id)
        self.assertEqual(retry_1_body.get("work_order_id"), first_wo)

        retry_2 = self.client.post(
            "/grievances",
            headers={"Authorization": f"Bearer {self.citizen_token}"},
            json=payload,
        )
        self.assertEqual(retry_2.status_code, 200, retry_2.text)
        self.assertTrue(retry_2.json()["already_received"])
        self.assertEqual(retry_2.json()["grievance_id"], first_ticket)

        # Another citizen cannot reuse someone else's client_request_id
        hijack = self.client.post(
            "/grievances",
            headers={"Authorization": f"Bearer {self.other_citizen_token}"},
            json=payload,
        )
        self.assertEqual(hijack.status_code, 409)

        with SessionLocal() as db:
            self.assertEqual(
                db.query(models.Grievance).filter_by(client_request_id=req_uuid).count(),
                1,
            )
            self.assertEqual(
                db.query(models.GrievanceEvent).filter_by(grievance_id=first_id).count(),
                events_count_before,
            )
            dedup_actions = (
                db.query(models.GrievanceAction)
                .filter_by(grievance_id=first_id, action="OFFLINE_RETRY_DEDUPLICATED")
                .all()
            )
            self.assertEqual(len(dedup_actions), 2)

    def test_02_silent_citizen_reminders_and_never_auto_close_invariant(self) -> None:
        with SessionLocal() as db:
            urgent = models.Grievance(
                description="Major gas pipeline smell near Civil Hospital gate.",
                category="Fire & Electrical Hazard",
                priority="High",
                region="Nanded",
                status="In Progress",
                user_id=self.citizen_id,
                created_at=datetime.utcnow() - timedelta(days=3),
                original_created_at=datetime.utcnow() - timedelta(days=3),
                escalation_level=1,
                owner_role="DUTY_OFFICER",
                citizen_reply_status="NONE",
                reminder_count=0,
            )
            routine = models.Grievance(
                description="Broken footpath kerb near Shivaji Nagar bus stop.",
                category="Roads & Civil Patchwork",
                priority="Medium",
                region="Nanded",
                status="In Progress",
                user_id=self.citizen_id,
                created_at=datetime.utcnow() - timedelta(days=3),
                original_created_at=datetime.utcnow() - timedelta(days=3),
                escalation_level=1,
                owner_role="DUTY_OFFICER",
                citizen_reply_status="NONE",
                reminder_count=0,
            )
            db.add_all([urgent, routine])
            db.flush()
            db.add_all(
                [
                    models.GrievanceTriage(
                        grievance_id=urgent.id,
                        tier="TYPE_1_SENSITIVE",
                        tier_label="Type 1 · Protected Human Review",
                        title="Gas leak smell near hospital",
                        assigned_authority_id="auth-district-collector",
                        confidence=96.0,
                        ai_reasoning="Critical hazard.",
                        action_plan="Inspect line immediately.",
                    ),
                    models.GrievanceTriage(
                        grievance_id=routine.id,
                        tier="TYPE_2_AUTOMATED",
                        tier_label="Type 2 · Routine Civic Action",
                        title="Broken footpath kerb",
                        assigned_authority_id="auth-district-collector",
                        confidence=90.0,
                        ai_reasoning="Routine PWD repair.",
                        action_plan="Patch footpath.",
                    ),
                ]
            )
            db.commit()
            urgent_id = urgent.id
            routine_id = routine.id

        urgent_code = format_ticket_code(urgent_id)
        routine_code = format_ticket_code(routine_id)

        # Citizen cannot call admin mark-awaiting-reply or check-silent
        forbidden_mark = self.client.post(
            f"/api/grievances/{urgent_code}/mark-awaiting-reply",
            headers={"Authorization": f"Bearer {self.citizen_token}"},
        )
        self.assertEqual(forbidden_mark.status_code, 403)
        forbidden_check = self.client.post(
            "/api/followups/check-silent?simulate_timeout=true",
            headers={"Authorization": f"Bearer {self.citizen_token}"},
        )
        self.assertEqual(forbidden_check.status_code, 403)

        # Mark both cases awaiting reply
        mark_u = self.client.post(
            f"/api/grievances/{urgent_code}/mark-awaiting-reply",
            headers={"Authorization": f"Bearer {self.admin_token}"},
            json={"note": "Please confirm if smell has cleared after valve adjustment."},
        )
        self.assertEqual(mark_u.status_code, 200, mark_u.text)
        self.assertEqual(mark_u.json()["citizen_reply_status"], "AWAITING_REPLY")

        mark_r = self.client.post(
            f"/api/grievances/{routine_code}/mark-awaiting-reply",
            headers={"Authorization": f"Bearer {self.admin_token}"},
            json={"note": "Please confirm exact landmark pole number."},
        )
        self.assertEqual(mark_r.status_code, 200, mark_r.text)

        # First check-silent with simulate_timeout=true:
        # - Urgent case: logs reminder (reminder_count=1) AND sets NEEDS_HUMAN_ATTENTION, stays open!
        # - Routine case: logs reminder (reminder_count=1), sets REMINDER_SENT, stays open!
        # - Hard invariant: auto_closed_count == 0
        check_1 = self.client.post(
            "/api/followups/check-silent?simulate_timeout=true",
            headers={"Authorization": f"Bearer {self.admin_token}"},
        )
        self.assertEqual(check_1.status_code, 200, check_1.text)
        c1_body = check_1.json()
        self.assertEqual(c1_body["auto_closed_count"], 0)
        self.assertIn("No reply never counts as confirmation", c1_body["note"])
        self.assertEqual(c1_body["reminders_sent_count"], 2)
        self.assertEqual(c1_body["needs_attention_count"], 1)

        items_by_id = {item["grievance_db_id"]: item for item in c1_body["items"]}
        self.assertEqual(items_by_id[urgent_id]["citizen_reply_status"], "NEEDS_HUMAN_ATTENTION")
        self.assertTrue(items_by_id[urgent_id]["reminder_logged"])
        self.assertEqual(items_by_id[urgent_id]["reminder_count"], 1)
        self.assertNotIn(items_by_id[urgent_id]["status"], {"Resolved", "RESOLVED", "CLOSED"})

        self.assertEqual(items_by_id[routine_id]["citizen_reply_status"], "REMINDER_SENT")
        self.assertTrue(items_by_id[routine_id]["reminder_logged"])
        self.assertEqual(items_by_id[routine_id]["reminder_count"], 1)
        self.assertNotIn(items_by_id[routine_id]["status"], {"Resolved", "RESOLVED", "CLOSED"})

        # Second check-silent: routine case still silent after reminder -> NEEDS_HUMAN_ATTENTION, never auto-closed!
        check_2 = self.client.post(
            "/api/followups/check-silent?simulate_timeout=true",
            headers={"Authorization": f"Bearer {self.admin_token}"},
        )
        self.assertEqual(check_2.status_code, 200, check_2.text)
        c2_body = check_2.json()
        self.assertEqual(c2_body["auto_closed_count"], 0)
        self.assertEqual(c2_body["needs_attention_count"], 1)
        self.assertEqual(c2_body["items"][0]["grievance_db_id"], routine_id)
        self.assertEqual(c2_body["items"][0]["citizen_reply_status"], "NEEDS_HUMAN_ATTENTION")

        with SessionLocal() as db:
            u_row = db.query(models.Grievance).filter_by(id=urgent_id).one()
            r_row = db.query(models.Grievance).filter_by(id=routine_id).one()
            self.assertEqual(u_row.status, "In Progress")
            self.assertEqual(r_row.status, "In Progress")
            self.assertEqual(u_row.citizen_reply_status, "NEEDS_HUMAN_ATTENTION")
            self.assertEqual(r_row.citizen_reply_status, "NEEDS_HUMAN_ATTENTION")

            u_notifs = db.query(models.NotificationLog).filter_by(grievance_id=urgent_id).all()
            r_notifs = db.query(models.NotificationLog).filter_by(grievance_id=routine_id).all()
            self.assertGreaterEqual(len(u_notifs), 1)
            self.assertGreaterEqual(len(r_notifs), 1)

        # Citizen replies on routine case -> citizen_reply_status becomes REPLIED, still stays open for officer
        reply_res = self.client.post(
            f"/api/grievances/{routine_code}/citizen-reply",
            headers={"Authorization": f"Bearer {self.citizen_token}"},
            json={"message": "It is right opposite Pole #14, water is still leaking too."},
        )
        self.assertEqual(reply_res.status_code, 200, reply_res.text)
        self.assertEqual(reply_res.json()["citizen_reply_status"], "REPLIED")
        self.assertEqual(reply_res.json()["status"], "In Progress")


if __name__ == "__main__":
    unittest.main()
