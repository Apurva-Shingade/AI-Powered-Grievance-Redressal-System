"""End-to-end verification tests for Extension 03: Department Dependencies, Linked Sub-Tasks & Hand-Off Loop Detection."""

from __future__ import annotations

import atexit
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import inspect

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

_TEMP_DIR = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
_TEST_DB_PATH = Path(_TEMP_DIR.name) / "lokvani_tasks_test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ["CHROMA_PERSIST_PATH"] = (Path(_TEMP_DIR.name) / "chroma").as_posix()
os.environ.setdefault("JWT_SECRET", "test-only-lokvani-tasks-secret-key-at-least-32-bytes")

from app.auth import utils as auth_utils  # noqa: E402
from app.core.resilience import reset_all_rate_limiters  # noqa: E402
from app.db import models  # noqa: E402
from app.db.connection import SessionLocal, engine, initialize_database  # noqa: E402
from app.main import app  # noqa: E402
from app.services import agent_tools, incident_service, observability_service  # noqa: E402
from app.services.authority_service import (  # noqa: E402
    seed_default_authorities,
    seed_department_directory_if_empty,
)
from app.services.task_orchestrator import ParentClosureBlockedError  # noqa: E402

atexit.register(engine.dispose)


class TaskOrchestrationAndLoopBreakerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        initialize_database()
        with SessionLocal() as db:
            seed_default_authorities(db)
            cls.seeded_depts = seed_department_directory_if_empty(db)

            cls.citizen_a = models.User(
                name="Asha Kulkarni",
                email="asha.tasks@example.test",
                password_hash=auth_utils.hash_password("CitizenPass#2026"),
                role=models.UserRole.user,
            )
            cls.citizen_b = models.User(
                name="Rohan Verma",
                email="rohan.tasks@example.test",
                password_hash=auth_utils.hash_password("CitizenPass#2026"),
                role=models.UserRole.user,
            )
            cls.district_admin = models.User(
                name="District Collector",
                email="collector.tasks@nanded.gov.in",
                password_hash=auth_utils.hash_password("DistrictPass#2026"),
                role=models.UserRole.admin,
            )
            cls.water_admin = models.User(
                name="Water Executive Engineer",
                email="water.tasks@nanded.gov.in",
                password_hash=auth_utils.hash_password("WaterPass#2026"),
                role=models.UserRole.admin,
            )
            cls.health_admin = models.User(
                name="Health Superintendent",
                email="health.tasks@nanded.gov.in",
                password_hash=auth_utils.hash_password("HealthPass#2026"),
                role=models.UserRole.admin,
            )
            db.add_all(
                [
                    cls.citizen_a,
                    cls.citizen_b,
                    cls.district_admin,
                    cls.water_admin,
                    cls.health_admin,
                ]
            )
            db.commit()
            for obj in (
                cls.citizen_a,
                cls.citizen_b,
                cls.district_admin,
                cls.water_admin,
                cls.health_admin,
            ):
                db.refresh(obj)

            db.add_all(
                [
                    models.UserAuthority(
                        user_id=cls.district_admin.id,
                        authority_id="auth-district-collector",
                    ),
                    models.UserAuthority(
                        user_id=cls.water_admin.id,
                        authority_id="auth-water",
                    ),
                    models.UserAuthority(
                        user_id=cls.health_admin.id,
                        authority_id="auth-health",
                    ),
                ]
            )

            cls.grievance = models.Grievance(
                description="Burst water main near Vazirabad Chowk flooding road and damaging streetlight pole",
                category="Water Supply & Drainage",
                priority="High",
                region="Vazirabad",
                latitude="19.1692",
                longitude="77.3197",
                status="Assigned",
                user_id=cls.citizen_a.id,
            )
            cls.grievance_loop = models.Grievance(
                description="Collapsed roadside utility box causing water logging and live wire hazard",
                category="Water Supply & Drainage",
                priority="High",
                region="Cidco",
                latitude="19.1720",
                longitude="77.3210",
                status="Assigned",
                user_id=cls.citizen_a.id,
            )
            cls.grievance_private_b = models.Grievance(
                description="Citizen B private complaint",
                category="Roads & Civil Patchwork",
                priority="Medium",
                region="Shivaji Nagar",
                status="Pending",
                user_id=cls.citizen_b.id,
            )
            db.add_all([cls.grievance, cls.grievance_loop, cls.grievance_private_b])
            db.flush()

            for g, auth_id in (
                (cls.grievance, "auth-district-collector"),
                (cls.grievance_loop, "auth-district-collector"),
                (cls.grievance_private_b, "auth-pwd"),
            ):
                db.add(
                    models.GrievanceTriage(
                        grievance_id=g.id,
                        tier="TYPE_2_AUTOMATED",
                        tier_label="Type 2 · Routine Civic Action",
                        title=g.description[:80],
                        assigned_authority_id=auth_id,
                        confidence=94.0,
                        ai_reasoning="Multi-department civic incident",
                        action_plan="Coordinate department tasks",
                        ward=g.region,
                    )
                )
            db.commit()
            incident_service.sync_missing_root_incidents(db)
            db.refresh(cls.grievance)
            db.refresh(cls.grievance_loop)
            db.refresh(cls.grievance_private_b)

            cls.grievance_id = cls.grievance.id
            cls.grievance_loop_id = cls.grievance_loop.id
            cls.grievance_b_id = cls.grievance_private_b.id

            cls.citizen_a_token = auth_utils.create_access_token(
                {"sub": cls.citizen_a.email, "role": "user"}
            )
            cls.citizen_b_token = auth_utils.create_access_token(
                {"sub": cls.citizen_b.email, "role": "user"}
            )
            cls.district_token = auth_utils.create_access_token(
                {"sub": cls.district_admin.email, "role": "admin"}
            )
            cls.water_token = auth_utils.create_access_token(
                {"sub": cls.water_admin.email, "role": "admin"}
            )
            cls.health_token = auth_utils.create_access_token(
                {"sub": cls.health_admin.email, "role": "admin"}
            )

    @classmethod
    def tearDownClass(cls) -> None:
        engine.dispose()
        try:
            _TEMP_DIR.cleanup()
        except OSError:
            pass

    def setUp(self) -> None:
        reset_all_rate_limiters()

    @staticmethod
    def _auth(token: str) -> dict[str, str]:
        return {"Authorization": f"Bearer {token}"}

    def test_01_schema_tables_columns_and_directory_seeded(self) -> None:
        inspector = inspect(engine)
        tables = set(inspector.get_table_names())
        self.assertIn("grievance_tasks", tables)
        self.assertIn("task_transfer_history", tables)

        task_cols = {col["name"] for col in inspector.get_columns("grievance_tasks")}
        expected_task_cols = {
            "task_id",
            "grievance_id",
            "title",
            "description",
            "owner_department_id",
            "deadline",
            "status",
            "depends_on_task_ids",
            "is_required",
            "progress_version",
            "assigned_senior_officer",
        }
        self.assertTrue(expected_task_cols.issubset(task_cols))

        transfer_cols = {col["name"] for col in inspector.get_columns("task_transfer_history")}
        expected_transfer_cols = {
            "id",
            "task_id",
            "grievance_id",
            "from_department_id",
            "to_department_id",
            "reason",
            "progress_version_snapshot",
            "loop_detected",
            "escalated_to",
            "transferred_at",
        }
        self.assertTrue(expected_transfer_cols.issubset(transfer_cols))

        with SessionLocal() as db:
            self.assertGreaterEqual(db.query(models.DepartmentDirectory).count(), 20)

    def test_02_decompose_dependency_enforcement_auto_unblock_and_parent_closure(self) -> None:
        with TestClient(app) as client:
            res = client.post(
                f"/api/grievances/{self.grievance_id}/tasks/decompose",
                json={"preset": "burst_pipe_demo"},
                headers=self._auth(self.district_token),
            )
            self.assertEqual(res.status_code, 200, res.text)
            bundle = res.json()
            self.assertEqual(bundle["summary"]["total_tasks"], 3)
            self.assertEqual(bundle["summary"]["ready_tasks"], 2)
            self.assertEqual(bundle["summary"]["blocked_tasks"], 1)
            self.assertFalse(bundle["can_close_parent"])

            tasks_by_dept = {t["owner_department_id"]: t for t in bundle["tasks"]}
            t_water = tasks_by_dept["D002"]
            t_elec = tasks_by_dept["D005"]
            t_road = tasks_by_dept["D001"]

            self.assertEqual(t_water["status"], "READY")
            self.assertEqual(t_elec["status"], "READY")
            self.assertEqual(t_road["status"], "BLOCKED")
            self.assertEqual(t_road["depends_on_task_ids"], [t_water["task_id"]])
            self.assertEqual(t_road["blocking_tasks"][0]["task_id"], t_water["task_id"])

            # 1. Block early start or completion of BLOCKED task (HTTP 400 naming unfinished prerequisite)
            early_start = client.patch(
                f"/api/tasks/{t_road['task_id']}/status",
                json={"status": "IN_PROGRESS"},
                headers=self._auth(self.district_token),
            )
            self.assertEqual(early_start.status_code, 400)
            self.assertIn(t_water["task_id"], early_start.json()["detail"])

            early_complete = client.patch(
                f"/api/tasks/{t_road['task_id']}/status",
                json={"status": "COMPLETED"},
                headers=self._auth(self.district_token),
            )
            self.assertEqual(early_complete.status_code, 400)
            self.assertIn(t_water["title"], early_complete.json()["detail"])

            # POST alias returns 409 Conflict on blocked tasks with plain-English dept blocker wording
            self.assertEqual(
                t_road["blocking_tasks"][0]["owner_department_name"],
                t_water["owner_department_name"],
            )
            post_blocked = client.post(
                f"/api/tasks/{t_road['task_id']}/status",
                json={"status": "IN_PROGRESS", "work_note": "Tried starting early"},
                headers=self._auth(self.district_token),
            )
            self.assertEqual(post_blocked.status_code, 409, post_blocked.text)
            self.assertIn("waiting for", post_blocked.json()["detail"].lower())
            self.assertIn(t_water["owner_department_name"], post_blocked.json()["detail"])

            # 2. Parent closure blocked while required child tasks remain incomplete (REST + incident + tool)
            close_attempt = client.put(
                f"/grievance/{self.grievance_id}/status",
                json={"status": "Resolved", "resolution_note": "Attempt early close"},
                headers=self._auth(self.district_token),
            )
            self.assertEqual(close_attempt.status_code, 400)
            self.assertIn(t_water["task_id"], close_attempt.json()["detail"])

            with SessionLocal() as db:
                g_row = db.query(models.Grievance).filter_by(id=self.grievance_id).first()
                inc_code = g_row.incident_membership.root_incident.incident_code
                with self.assertRaises(ParentClosureBlockedError):
                    agent_tools.update_grievance_state(
                        self.grievance_id,
                        "RESOLVED",
                        actor="AI_SYSTEM",
                        db=db,
                        auto_commit=False,
                    )
                db.rollback()

            inc_close = client.patch(
                f"/incidents/{inc_code}/status",
                json={"status": "RESOLVED", "resolution_note": "Early fanout close"},
                headers=self._auth(self.district_token),
            )
            self.assertEqual(inc_close.status_code, 400)
            self.assertIn("required child task", inc_close.json()["detail"].lower())

            # 3. Complete Task 1 (Water Supply) -> Task 3 (Road) auto-unblocks to READY + TASK_UNBLOCKED audit
            # Verify water_admin (auth-water -> D002) is authorized to work on their task
            start_water = client.patch(
                f"/api/tasks/{t_water['task_id']}/status",
                json={"status": "IN_PROGRESS"},
                headers=self._auth(self.water_token),
            )
            self.assertEqual(start_water.status_code, 200)
            # Status change without notes/evidence keeps progress_version at 0
            self.assertEqual(start_water.json()["task"]["progress_version"], 0)

            done_water = client.patch(
                f"/api/tasks/{t_water['task_id']}/status",
                json={
                    "status": "COMPLETED",
                    "progress_note": "Repaired cracked 150mm main pipe and pressure tested.",
                },
                headers=self._auth(self.water_token),
            )
            self.assertEqual(done_water.status_code, 200, done_water.text)
            done_payload = done_water.json()
            self.assertEqual(done_payload["task"]["status"], "COMPLETED")
            self.assertEqual(done_payload["task"]["progress_version"], 1)
            self.assertEqual(done_payload["unblocked_task_ids"], [t_road["task_id"]])

            # Check TASK_UNBLOCKED event in grievance_events
            ev_res = client.get(
                f"/grievance/{self.grievance_id}/events",
                headers=self._auth(self.district_token),
            )
            self.assertEqual(ev_res.status_code, 200)
            event_types = [e["event_type"] for e in ev_res.json()]
            self.assertIn("TASK_UNBLOCKED", event_types)

            # 4. Complete unblocked Task 3 (Road) & Task 2 (Electricity)
            self.assertEqual(
                client.patch(
                    f"/api/tasks/{t_road['task_id']}/status",
                    json={"status": "IN_PROGRESS"},
                    headers=self._auth(self.district_token),
                ).status_code,
                200,
            )
            self.assertEqual(
                client.patch(
                    f"/api/tasks/{t_road['task_id']}/status",
                    json={"status": "COMPLETED", "evidence_note": "Asphalt patch laid"},
                    headers=self._auth(self.district_token),
                ).status_code,
                200,
            )

            # Add an optional task (is_required=False) and verify it does NOT block parent closure
            opt_res = client.post(
                f"/api/grievances/GRV-{self.grievance_id:06d}/tasks/decompose",
                json={
                    "tasks": [
                        {
                            "title": "Optional citizen satisfaction call",
                            "owner_department_id": "D020",
                            "is_required": False,
                            "deadline_hours": 48,
                        }
                    ]
                },
                headers=self._auth(self.district_token),
            )
            self.assertEqual(opt_res.status_code, 200)
            self.assertFalse(opt_res.json()["can_close_parent"])  # Electricity still incomplete

            # Complete Electricity
            self.assertEqual(
                client.patch(
                    f"/api/tasks/{t_elec['task_id']}/status",
                    json={"status": "COMPLETED"},
                    headers=self._auth(self.district_token),
                ).status_code,
                200,
            )

            # 5. Parent grievance can now close even though optional task is still READY
            final_close = client.put(
                f"/grievance/{self.grievance_id}/status",
                json={"status": "Resolved", "resolution_note": "All required dept tasks finished"},
                headers=self._auth(self.district_token),
            )
            self.assertEqual(final_close.status_code, 200, final_close.text)
            self.assertEqual(final_close.json()["status"], "Resolved")
            self.assertEqual(final_close.json()["required_tasks_completed"], 3)
            self.assertEqual(final_close.json()["required_tasks_total"], 3)

    def test_03_handoff_loop_breaker_and_progress_version_unlock(self) -> None:
        with TestClient(app) as client:
            res = client.post(
                f"/api/grievances/{self.grievance_loop_id}/tasks/decompose",
                json={
                    "tasks": [
                        {
                            "ref_id": "t_loop",
                            "title": "Resolve utility chamber & cable fault",
                            "owner_department_id": "D002",
                            "deadline_hours": 18,
                        },
                        {
                            "ref_id": "t_legit",
                            "title": "Inspect drain outfall & manhole cover",
                            "owner_department_id": "D002",
                            "deadline_hours": 24,
                        },
                    ]
                },
                headers=self._auth(self.district_token),
            )
            self.assertEqual(res.status_code, 200, res.text)
            t_loop, t_legit = res.json()["tasks"]

            # --- Part A: Unchanged A -> B -> A loop at progress_version = 0 ---
            tr1 = client.post(
                f"/api/tasks/{t_loop['task_id']}/transfer",
                json={
                    "to_department_id": "D005",
                    "reason": "Chamber houses electrical junction box",
                },
                headers=self._auth(self.district_token),
            )
            self.assertEqual(tr1.status_code, 200, tr1.text)
            self.assertFalse(tr1.json()["loop_detected"])
            self.assertEqual(tr1.json()["task"]["owner_department_id"], "D005")
            self.assertEqual(tr1.json()["transfer_record"]["progress_version_snapshot"], 0)

            # Empty status flip without notes/evidence must NOT increment progress_version
            flip_res = client.patch(
                f"/api/tasks/{t_loop['task_id']}/status",
                json={"status": "IN_PROGRESS"},
                headers=self._auth(self.district_token),
            )
            self.assertEqual(flip_res.status_code, 200)
            self.assertEqual(flip_res.json()["task"]["progress_version"], 0)

            # Bounce back D005 -> D002 without meaningful progress -> LOOP DETECTED + Langfuse PII-redacted trace!
            class _FakeSpan:
                def __enter__(self):
                    return self

                def __exit__(self, *_args):
                    return False

            class _FakeLangfuse:
                def __init__(self) -> None:
                    self.spans: list[dict] = []

                def start_as_current_observation(self, **kwargs):
                    self.spans.append(kwargs)
                    return _FakeSpan()

                def set_current_trace_as_public(self) -> None:
                    return None

                def get_trace_url(self, *, trace_id: str) -> str:
                    return f"https://cloud.langfuse.com/project/demo/traces/{trace_id}"

            fake_lf = _FakeLangfuse()
            with patch.object(observability_service, "_get_client", return_value=fake_lf):
                tr2 = client.post(
                    f"/api/tasks/{t_loop['task_id']}/transfer",
                    json={
                        "to_department_id": "D002",
                        "reason": "Water seepage inside chamber, contact ramesh@example.com or 9876543210",
                    },
                    headers=self._auth(self.district_token),
                )
            self.assertEqual(tr2.status_code, 200, tr2.text)
            tr2_body = tr2.json()
            self.assertTrue(tr2_body["loop_detected"])
            self.assertTrue(tr2_body["transfer_stopped"])
            self.assertEqual(
                tr2_body["escalated_to"],
                "District Collector / Senior Nodal Officer",
            )
            self.assertIsNotNone(tr2_body.get("langfuse_trace_id"))
            self.assertIn("cloud.langfuse.com", tr2_body.get("langfuse_trace_url") or "")
            loop_spans = [s for s in fake_lf.spans if s.get("name") == "HANDOFF_LOOP_ESCALATED"]
            self.assertEqual(len(loop_spans), 1)
            redacted_reason = loop_spans[0]["input"]["reason_redacted"]
            self.assertNotIn("ramesh@example.com", redacted_reason)
            self.assertNotIn("9876543210", redacted_reason)
            self.assertIn("[REDACTED_EMAIL]", redacted_reason)
            self.assertIn("[REDACTED_PHONE]", redacted_reason)
            # Task did NOT bounce back to D002
            self.assertEqual(tr2_body["task"]["owner_department_id"], "D005")
            self.assertEqual(tr2_body["task"]["status"], "ESCALATED")
            self.assertEqual(
                tr2_body["task"]["assigned_senior_officer"],
                "District Collector / Senior Nodal Officer",
            )
            self.assertTrue(tr2_body["transfer_record"]["loop_detected"])
            self.assertEqual(
                tr2_body["transfer_record"]["escalated_to"],
                "District Collector / Senior Nodal Officer",
            )

            # Further transfers on an ESCALATED task are blocked (409)
            tr3 = client.post(
                f"/api/tasks/{t_loop['task_id']}/transfer",
                json={"to_department_id": "D001", "reason": "Try forwarding anyway"},
                headers=self._auth(self.district_token),
            )
            self.assertEqual(tr3.status_code, 409)

            # Check TRANSFER_LOOP_ESCALATED in grievance_events
            ev_res = client.get(
                f"/grievance/{self.grievance_loop_id}/events",
                headers=self._auth(self.district_token),
            )
            self.assertEqual(ev_res.status_code, 200)
            self.assertIn("TRANSFER_LOOP_ESCALATED", [e["event_type"] for e in ev_res.json()])

            # --- Part B: Legitimate return after meaningful progress increments progress_version ---
            legit_1 = client.post(
                f"/api/tasks/{t_legit['task_id']}/transfer",
                json={
                    "to_department_id": "D003",
                    "reason": "Need Sanitation team to desilt drain chamber first",
                },
                headers=self._auth(self.district_token),
            )
            self.assertEqual(legit_1.status_code, 200)
            self.assertFalse(legit_1.json()["loop_detected"])

            prog_res = client.patch(
                f"/api/tasks/{t_legit['task_id']}/status",
                json={
                    "status": "IN_PROGRESS",
                    "progress_note": "Desilted 40m storm drain and cleared manhole obstruction.",
                    "evidence_note": "FIELD-LOG-2026-09",
                },
                headers=self._auth(self.district_token),
            )
            self.assertEqual(prog_res.status_code, 200)
            self.assertEqual(prog_res.json()["task"]["progress_version"], 1)

            # Now returning D003 -> D002 at progress_version=1 is allowed (not an unchanged loop)
            legit_2 = client.post(
                f"/api/tasks/{t_legit['task_id']}/transfer",
                json={
                    "to_department_id": "D002",
                    "reason": "Desilting complete; returning to Water Dept for valve resealing",
                },
                headers=self._auth(self.district_token),
            )
            self.assertEqual(legit_2.status_code, 200)
            self.assertFalse(legit_2.json()["loop_detected"])
            self.assertEqual(legit_2.json()["task"]["owner_department_id"], "D002")
            self.assertEqual(legit_2.json()["transfer_record"]["progress_version_snapshot"], 1)

    def test_04_cycle_validation_rbac_and_idor(self) -> None:
        with TestClient(app) as client:
            # Unauthenticated -> 401
            self.assertEqual(
                client.get(f"/api/grievances/{self.grievance_id}/tasks").status_code,
                401,
            )

            # Citizen A can read own grievance tasks (read-only), gets 404 on Citizen B's grievance
            own_get = client.get(
                f"/api/grievances/GRV-{self.grievance_id:06d}/tasks",
                headers=self._auth(self.citizen_a_token),
            )
            self.assertEqual(own_get.status_code, 200)
            self.assertEqual(own_get.json()["grievance_id"], f"GRV-{self.grievance_id:06d}")

            idor_get = client.get(
                f"/api/grievances/{self.grievance_b_id}/tasks",
                headers=self._auth(self.citizen_a_token),
            )
            self.assertEqual(idor_get.status_code, 404)

            # Citizens cannot mutate tasks (403)
            self.assertEqual(
                client.post(
                    f"/api/grievances/{self.grievance_id}/tasks/decompose",
                    json={"preset": "auto"},
                    headers=self._auth(self.citizen_a_token),
                ).status_code,
                403,
            )

            # Health admin owns no task on grievance_id and is not assigned authority -> 404
            self.assertEqual(
                client.get(
                    f"/api/grievances/{self.grievance_id}/tasks",
                    headers=self._auth(self.health_token),
                ).status_code,
                404,
            )

            # Cyclic dependency rejection -> 400
            cycle_res = client.post(
                f"/api/grievances/{self.grievance_b_id}/tasks/decompose",
                json={
                    "tasks": [
                        {
                            "ref_id": "a",
                            "title": "Step A",
                            "owner_department_id": "D001",
                            "depends_on": ["b"],
                        },
                        {
                            "ref_id": "b",
                            "title": "Step B",
                            "owner_department_id": "D002",
                            "depends_on": ["a"],
                        },
                    ]
                },
                headers=self._auth(self.district_token),
            )
            self.assertEqual(cycle_res.status_code, 400)
            self.assertIn("cyclic", cycle_res.json()["detail"].lower())


if __name__ == "__main__":
    unittest.main()
