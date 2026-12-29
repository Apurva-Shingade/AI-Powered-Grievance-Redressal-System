"""Tests for Live Policy & Schema Changes (V1->V4): strict ordering, atomic migration, idempotency, and zero-restart intake."""

from __future__ import annotations

import atexit
from datetime import timedelta
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

_TEMP_DIR = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
_TEST_DB_PATH = Path(_TEMP_DIR.name) / "lokvani_live_policy_test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ.setdefault("JWT_SECRET", "test-only-lokvani-live-policy-secret-32b")

from fastapi.testclient import TestClient  # noqa: E402

from app.auth import utils as auth_utils  # noqa: E402
from app.core.resilience import reset_all_rate_limiters  # noqa: E402
from app.db import models  # noqa: E402
from app.db.connection import SessionLocal, engine, initialize_database  # noqa: E402
from app.main import app  # noqa: E402
from app.services.authority_service import seed_default_authorities  # noqa: E402
from app.services.live_policy_manager import seed_policy_catalog_if_empty  # noqa: E402

atexit.register(engine.dispose)

_V2_PAYLOAD = {
    "version": "V2",
    "category_id": "C003",
    "category_name": "Water Supply",
    "department_id": "D002",
    "sla_days": 3,
    "required_fields": [
        {
            "name": "nearest_landmark",
            "label": "Nearest Landmark",
            "type": "text",
            "required": True,
        },
        {
            "name": "pressure_note",
            "label": "Pressure Note",
            "type": "text",
            "required": False,
        },
    ],
}

_V3_PAYLOAD = {
    "version": 3,
    "category_id": "C003",
    "category_name": "Water Supply",
    "department_id": "D003",
    "sla_days": 5,
    "required_fields": [
        {
            "name": "nearest_landmark",
            "label": "Nearest Landmark",
            "type": "text",
            "required": True,
        }
    ],
}

_V4_PAYLOAD = {
    "version": "V4",
    "category_id": "C001",
    "category_name": "Roads and Infrastructure",
    "department_id": "D001",
    "sla_days": 2,
    "required_fields": [
        {
            "name": "road_segment",
            "label": "Affected Road / Crossing",
            "type": "text",
            "required": True,
        }
    ],
}


class LivePolicyEvolutionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        initialize_database()
        with SessionLocal() as db:
            seed_default_authorities(db)
            seed_policy_catalog_if_empty(db)

            cls.citizen = models.User(
                name="Aarti Jadhav",
                email="aarti.policy@example.test",
                password_hash=auth_utils.hash_password("CitizenPolicy#2026"),
                role=models.UserRole.user,
            )
            cls.other_citizen = models.User(
                name="Rohan Kale",
                email="rohan.other@example.test",
                password_hash=auth_utils.hash_password("OtherPolicy#2026"),
                role=models.UserRole.user,
            )
            cls.district_admin = models.User(
                name="District Collector",
                email="collector.policy@nanded.gov.in",
                password_hash=auth_utils.hash_password("DistrictPolicy#2026"),
                role=models.UserRole.admin,
            )
            cls.local_admin = models.User(
                name="Water Officer",
                email="water.policy@nanded.gov.in",
                password_hash=auth_utils.hash_password("WaterPolicy#2026"),
                role=models.UserRole.admin,
            )
            db.add_all([cls.citizen, cls.other_citizen, cls.district_admin, cls.local_admin])
            db.flush()
            db.add_all([
                models.UserAuthority(user_id=cls.district_admin.id, authority_id="auth-district-collector"),
                models.UserAuthority(user_id=cls.local_admin.id, authority_id="auth-water"),
            ])
            db.commit()
            for u in (cls.citizen, cls.other_citizen, cls.district_admin, cls.local_admin):
                db.refresh(u)

            cls.citizen_token = auth_utils.create_access_token(
                {"sub": cls.citizen.email, "role": "user", "uid": cls.citizen.id}
            )
            cls.other_token = auth_utils.create_access_token(
                {"sub": cls.other_citizen.email, "role": "user", "uid": cls.other_citizen.id}
            )
            cls.district_token = auth_utils.create_access_token(
                {"sub": cls.district_admin.email, "role": "admin", "uid": cls.district_admin.id}
            )
            cls.local_token = auth_utils.create_access_token(
                {"sub": cls.local_admin.email, "role": "admin", "uid": cls.local_admin.id}
            )

        cls.state: dict[str, object] = {}

    @classmethod
    def tearDownClass(cls) -> None:
        engine.dispose()
        try:
            _TEMP_DIR.cleanup()
        except OSError:
            pass

    def setUp(self) -> None:
        reset_all_rate_limiters()

    def _headers(self, token: str) -> dict[str, str]:
        return {"Authorization": f"Bearer {token}"}

    def test_01_base_v1_catalog_and_rbac_guards(self) -> None:
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            res_active = client.get("/api/policy/active")
            self.assertEqual(res_active.status_code, 200)
            self.assertIn("no-store", res_active.headers.get("cache-control", ""))
            active_data = res_active.json()
            self.assertEqual(active_data["active_version"], 1)
            self.assertEqual(active_data["version_tag"], "V1")
            self.assertEqual(len(active_data["rules"]), 30)

            with SessionLocal() as db:
                self.assertEqual(db.query(models.DepartmentDirectory).count(), 20)
                self.assertEqual(db.query(models.GrievanceCategoryMaster).count(), 30)

            # History & Apply remain auth-protected; Apply is restricted to District Apex
            self.assertEqual(client.get("/api/policy/history").status_code, 401)
            self.assertEqual(client.post("/api/policy/apply", json=_V2_PAYLOAD).status_code, 401)
            self.assertEqual(
                client.post("/api/policy/apply", headers=self._headers(self.citizen_token), json=_V2_PAYLOAD).status_code,
                403,
            )
            self.assertEqual(
                client.post("/api/policy/apply", headers=self._headers(self.local_token), json=_V2_PAYLOAD).status_code,
                403,
            )

    def test_02_v2_schema_apply_migrates_only_open_tickets_in_place(self) -> None:
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            open_res = client.post(
                "/grievances",
                headers=self._headers(self.citizen_token),
                json={
                    "description": "Main water supply pipeline leaking heavily near Ward 4 market.",
                    "ward": "Ward 4 Market",
                    "latitude": 19.1628,
                    "longitude": 77.3112,
                    "category_id": "C003",
                    "language": "en",
                    "source": "Web Portal",
                },
            )
            self.assertEqual(open_res.status_code, 201, open_res.text)
            open_ticket = open_res.json()
            self.assertEqual(open_ticket["category_id"], "C003")
            self.assertEqual(open_ticket["department_id"], "D002")
            self.assertEqual(open_ticket["policy_version_applied"], 1)
            self.assertIsNotNone(open_ticket["work_order_id"])

            closed_res = client.post(
                "/grievances",
                headers=self._headers(self.citizen_token),
                json={
                    "description": "Another water pipe burst earlier on Taroda road junction.",
                    "ward": "Taroda Naka",
                    "latitude": 19.1850,
                    "longitude": 77.3350,
                    "category_id": "C003",
                    "language": "en",
                    "source": "Web Portal",
                },
            )
            self.assertEqual(closed_res.status_code, 201, closed_res.text)
            closed_ticket = closed_res.json()

            resolve_res = client.put(
                f"/grievance/{closed_ticket['id']}/status",
                headers=self._headers(self.district_token),
                json={"status": "Resolved", "resolution_note": "Pipe welded earlier under V1."},
            )
            self.assertEqual(resolve_res.status_code, 200, resolve_res.text)

            apply_res = client.post(
                "/api/policy/apply",
                headers=self._headers(self.district_token),
                json=_V2_PAYLOAD,
            )
            self.assertEqual(apply_res.status_code, 200, apply_res.text)
            applied = apply_res.json()
            self.assertEqual(applied["status"], "APPLIED")
            self.assertEqual(applied["version"], 2)
            self.assertFalse(applied["idempotent_skip"])
            self.assertEqual(applied["migrated_cases_count"], 1)
            self.assertEqual([f["name"] for f in applied["new_required_fields"]], ["nearest_landmark", "pressure_note"])

            refreshed_open = client.get(
                f"/grievance/{open_ticket['id']}",
                headers=self._headers(self.citizen_token),
            ).json()
            self.assertEqual(refreshed_open["grievance_id"], open_ticket["grievance_id"])
            self.assertEqual(refreshed_open["work_order_id"], open_ticket["work_order_id"])
            self.assertEqual(refreshed_open["policy_version_applied"], 2)
            self.assertEqual([f["name"] for f in refreshed_open["missing_fields_json"]], ["nearest_landmark"])
            self.assertTrue(any(ev["event_type"] == "POLICY_MIGRATED" for ev in refreshed_open["events"]))

            refreshed_closed = client.get(
                f"/grievance/{closed_ticket['id']}",
                headers=self._headers(self.citizen_token),
            ).json()
            self.assertEqual(refreshed_closed["policy_version_applied"], 1)
            self.assertEqual(refreshed_closed["missing_fields_json"], [])
            self.assertFalse(any(ev["event_type"] == "POLICY_MIGRATED" for ev in refreshed_closed["events"]))

            self.state["open_id"] = open_ticket["id"]
            self.state["open_code"] = open_ticket["grievance_id"]
            self.state["open_wo"] = open_ticket["work_order_id"]

    def test_03_citizen_supplement_missing_fields_preserves_id_and_logs_event(self) -> None:
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            ticket_code = str(self.state["open_code"])
            unauth = client.patch(
                f"/api/grievances/{ticket_code}/supplement",
                headers=self._headers(self.other_token),
                json={"custom_fields": {"nearest_landmark": "Should fail"}},
            )
            self.assertEqual(unauth.status_code, 404)

            supp_res = client.patch(
                f"/api/grievances/{ticket_code}/supplement",
                headers=self._headers(self.citizen_token),
                json={"custom_fields": {"nearest_landmark": "Near Gandhi Chowk Water Tank"}},
            )
            self.assertEqual(supp_res.status_code, 200, supp_res.text)
            updated = supp_res.json()
            self.assertEqual(updated["grievance_id"], ticket_code)
            self.assertEqual(updated["work_order_id"], self.state["open_wo"])
            self.assertEqual(updated["custom_fields_json"]["nearest_landmark"], "Near Gandhi Chowk Water Tank")
            self.assertEqual(updated["landmark"], "Near Gandhi Chowk Water Tank")
            self.assertEqual(updated["missing_fields_json"], [])
            self.assertTrue(any(ev["event_type"] == "SCHEMA_FIELD_PROVIDED" for ev in updated["events"]))

    def test_04_invalid_updates_reject_atomically_and_keep_v2_active(self) -> None:
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            invalid_cases = [
                {"version": "V4", "category_id": "C003", "department_id": "D002", "sla_days": 3},
                {"version": "V3", "category_id": "C003", "department_id": "D999_FAKE", "sla_days": 3},
                {"version": "V3", "category_id": "C003", "department_id": "D003", "sla_days": 0},
                {
                    "version": "V3",
                    "category_id": "C003",
                    "department_id": "D003",
                    "sla_days": 4,
                    "required_fields": [{"name": "only_name_no_label"}],
                },
            ]
            for bad_payload in invalid_cases:
                res = client.post(
                    "/api/policy/apply",
                    headers=self._headers(self.district_token),
                    json=bad_payload,
                )
                self.assertEqual(res.status_code, 400, f"Expected 400 for {bad_payload}")

            # Malformed JSON body also rejects and logs REJECTED safely
            bad_json_res = client.post(
                "/api/policy/apply",
                headers={**self._headers(self.district_token), "Content-Type": "application/json"},
                content="{bad json payload",
            )
            self.assertEqual(bad_json_res.status_code, 400)

            active_after = client.get("/api/policy/active").json()
            self.assertEqual(active_after["active_version"], 2)
            c003_rule = next(r for r in active_after["rules"] if r["category_id"] == "C003")
            self.assertEqual(c003_rule["department_id"], "D002")
            self.assertEqual(c003_rule["sla_days"], 3)

            history = client.get("/api/policy/history", headers=self._headers(self.district_token)).json()
            rejected_rows = [row for row in history if row["status"] == "REJECTED"]
            self.assertEqual(len(rejected_rows), 5)

    def test_05_idempotent_reapply_creates_zero_duplicate_work_orders_or_events(self) -> None:
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            open_id = int(self.state["open_id"])  # type: ignore[arg-type]
            events_before = client.get(
                f"/grievance/{open_id}/events",
                headers=self._headers(self.citizen_token),
            ).json()

            reapply = client.post(
                "/api/policy/apply",
                headers=self._headers(self.district_token),
                json=_V2_PAYLOAD,
            )
            self.assertEqual(reapply.status_code, 200, reapply.text)
            body = reapply.json()
            self.assertEqual(body["status"], "ALREADY_APPLIED")
            self.assertTrue(body["idempotent_skip"])
            self.assertEqual(body["migrated_cases_count"], 0)
            self.assertIn("no duplicate", body["message"].lower())

            events_after = client.get(
                f"/grievance/{open_id}/events",
                headers=self._headers(self.citizen_token),
            ).json()
            self.assertEqual(len(events_after), len(events_before))

            # Different payload reusing V2 fails cleanly
            tampered = dict(_V2_PAYLOAD, sla_days=9)
            conflict = client.post(
                "/api/policy/apply",
                headers=self._headers(self.district_token),
                json=tampered,
            )
            self.assertEqual(conflict.status_code, 400)

    def test_06_v3_migration_from_created_at_immediate_intake_and_v4_file_upload(self) -> None:
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            v3_res = client.post(
                "/api/policy/apply",
                headers=self._headers(self.district_token),
                json=_V3_PAYLOAD,
            )
            self.assertEqual(v3_res.status_code, 200, v3_res.text)
            v3_body = v3_res.json()
            self.assertEqual(v3_body["status"], "APPLIED")
            self.assertEqual(v3_body["version"], 3)
            self.assertEqual(v3_body["new_department_id"], "D003")
            self.assertEqual(v3_body["new_sla_days"], 5)
            self.assertGreaterEqual(v3_body["migrated_cases_count"], 1)

            open_id = int(self.state["open_id"])  # type: ignore[arg-type]
            migrated = client.get(
                f"/grievance/{open_id}",
                headers=self._headers(self.citizen_token),
            ).json()
            self.assertEqual(migrated["department_id"], "D003")
            self.assertEqual(migrated["assigned_authority_id"], "auth-sanitation")
            self.assertEqual(migrated["work_order_id"], self.state["open_wo"])
            self.assertEqual(migrated["missing_fields_json"], [])
            with SessionLocal() as db:
                row = db.query(models.Grievance).filter(models.Grievance.id == open_id).first()
                self.assertIsNotNone(row)
                assert row is not None
                self.assertEqual(row.sla_deadline, row.created_at + timedelta(days=5))

            # New submission picks up V3 immediately without restart
            fresh_res = client.post(
                "/grievances",
                headers=self._headers(self.citizen_token),
                json={
                    "description": "Fresh water valve burst in Vazirabad near Old Cinema Hall.",
                    "ward": "Vazirabad",
                    "latitude": 19.1520,
                    "longitude": 77.3190,
                    "category_id": "C003",
                    "custom_fields": {"nearest_landmark": "Opp. Old Cinema Hall"},
                    "language": "en",
                    "source": "Web Portal",
                },
            )
            self.assertEqual(fresh_res.status_code, 201, fresh_res.text)
            fresh = fresh_res.json()
            self.assertEqual(fresh["department_id"], "D003")
            self.assertEqual(fresh["assigned_authority_id"], "auth-sanitation")
            self.assertEqual(fresh["policy_version_applied"], 3)
            self.assertEqual(fresh["missing_fields_json"], [])
            with SessionLocal() as db:
                fresh_row = db.query(models.Grievance).filter(models.Grievance.id == fresh["id"]).first()
                assert fresh_row is not None
                self.assertEqual(fresh_row.sla_deadline, fresh_row.created_at + timedelta(days=5))

            # Apply V4 via multipart JSON file upload
            v4_bytes = json.dumps(_V4_PAYLOAD).encode("utf-8")
            v4_res = client.post(
                "/api/policy/apply",
                headers=self._headers(self.district_token),
                files={"file": ("policy_v4.json", v4_bytes, "application/json")},
            )
            self.assertEqual(v4_res.status_code, 200, v4_res.text)
            self.assertEqual(v4_res.json()["version"], 4)

            final_active = client.get("/api/policy/active").json()
            self.assertEqual(final_active["active_version"], 4)
            c001_rule = next(r for r in final_active["rules"] if r["category_id"] == "C001")
            self.assertEqual(c001_rule["sla_days"], 2)
            self.assertEqual(c001_rule["required_fields_json"][0]["name"], "road_segment")


if __name__ == "__main__":
    unittest.main()
