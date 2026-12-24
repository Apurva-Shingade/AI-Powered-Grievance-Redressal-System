"""Verification tests for Autonomous Backend Action Tools, LangGraph Execution, and /api/actions APIs."""

from __future__ import annotations

import atexit
import asyncio
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest

import httpx

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

_TEMP_DIR = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
_TEST_DB_PATH = Path(_TEMP_DIR.name) / "lokvani_actions_test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ.setdefault("JWT_SECRET", "test-only-lokvani-actions-secret-key-at-least-32b")

from fastapi import BackgroundTasks  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy.orm import joinedload  # noqa: E402

from app import config  # noqa: E402
from app.auth import utils as auth_utils  # noqa: E402
from app.core.resilience import reset_all_rate_limiters  # noqa: E402
from app.db import models, schemas as db_schemas  # noqa: E402
from app.db.connection import SessionLocal, engine, initialize_database  # noqa: E402
from app.main import app  # noqa: E402
from app.routes import grievance as grievance_routes  # noqa: E402
from app.services import agent_tools  # noqa: E402
from app.services.authority_service import seed_default_authorities  # noqa: E402

atexit.register(engine.dispose)


class AutonomousActionsAndLangGraphTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        initialize_database()
        with SessionLocal() as db:
            seed_default_authorities(db)
            cls.seeded_assignees = agent_tools.seed_department_assignees_if_empty(db)

            cls.citizen = models.User(
                name="Priya Deshmukh",
                email="priya.actions@example.test",
                password_hash=auth_utils.hash_password("CitizenPass#2026"),
                role=models.UserRole.user,
            )
            cls.district_admin = models.User(
                name="District Collector",
                email="district.actions@nanded.gov.in",
                password_hash=auth_utils.hash_password("DistrictPass#2026"),
                role=models.UserRole.admin,
            )
            cls.water_admin = models.User(
                name="Water Officer",
                email="water.actions@nanded.gov.in",
                password_hash=auth_utils.hash_password("WaterPass#2026"),
                role=models.UserRole.admin,
            )
            db.add_all([cls.citizen, cls.district_admin, cls.water_admin])
            db.commit()
            for obj in (cls.citizen, cls.district_admin, cls.water_admin):
                db.refresh(obj)
            db.add_all(
                [
                    models.UserAuthority(user_id=cls.district_admin.id, authority_id="auth-district-collector"),
                    models.UserAuthority(user_id=cls.water_admin.id, authority_id="auth-water"),
                ]
            )
            db.commit()

            cls.citizen_id = cls.citizen.id
            cls.district_id = cls.district_admin.id
            cls.water_id = cls.water_admin.id

    @classmethod
    def tearDownClass(cls) -> None:
        engine.dispose()
        try:
            _TEMP_DIR.cleanup()
        except OSError:
            pass

    def setUp(self) -> None:
        reset_all_rate_limiters()

    def _load_user(self, db, user_id: int) -> models.User:
        return (
            db.query(models.User)
            .options(joinedload(models.User.authority_assignment))
            .filter(models.User.id == user_id)
            .first()
        )

    def test_tool_registry_direct_execution_and_webhook_transports(self) -> None:
        self.assertGreaterEqual(self.seeded_assignees, 8)
        with SessionLocal() as db:
            self.assertEqual(agent_tools.seed_department_assignees_if_empty(db), 0)

            w4 = agent_tools.resolve_department_assignee(
                db, department="Water Supply & Drainage Board", ward="Ward 4"
            )
            self.assertEqual(w4["officer_name"], "Er. Aniket Sawant")

            fallback = agent_tools.resolve_department_assignee(
                db, department="Water Supply & Drainage Board", ward="Ward 99"
            )
            self.assertEqual(fallback["officer_name"], "Er. Rajesh Kulkarni")

            g = models.Grievance(
                user_id=self.citizen_id,
                description="Manual tool test water main issue in Ward 4",
                category="Water Supply & Drainage",
                priority="Medium",
                region="Ward 4",
                status="OPEN",
            )
            db.add(g)
            db.flush()
            db.add(
                models.GrievanceTriage(
                    grievance_id=g.id,
                    tier="TYPE_2_AUTOMATED",
                    tier_label="Type 2 · Routine Civic Action",
                    title="Manual tool test",
                    assigned_authority_id="auth-water",
                    confidence=0.95,
                    ai_reasoning="Manual check",
                    action_plan="Inspect valve",
                    ward="Ward 4",
                )
            )
            db.commit()

            # 1. Direct state update tool
            st_res = agent_tools.update_grievance_state(
                g.id,
                "HUMAN_REVIEW",
                actor="supervisor@nanded.gov.in",
                reason="Escalating for manual inspection",
                db=db,
            )
            self.assertEqual(st_res["result_status"], "SUCCESS")
            db.refresh(g)
            self.assertEqual(g.status, "HUMAN_REVIEW")
            self.assertTrue(
                db.query(models.GrievanceEvent)
                .filter(models.GrievanceEvent.grievance_id == g.id)
                .count()
                >= 1
            )

            # 2. Direct assign department & assignee tool
            as_res = agent_tools.assign_department_and_assignee(
                g.id,
                "Water Supply & Drainage Board",
                "Ward 4",
                db=db,
            )
            self.assertEqual(as_res["result_status"], "SUCCESS")
            self.assertEqual(as_res["data"]["officer_name"], "Er. Aniket Sawant")
            self.assertTrue(str(as_res["data"]["work_order_id"]).startswith("WO-"))

            # 3. Direct notification tool (Email & WhatsApp)
            em_res = agent_tools.send_status_notification(
                g.id,
                "priya.actions@example.test",
                "EMAIL",
                "Direct email update check",
                db=db,
            )
            wa_res = agent_tools.send_status_notification(
                g.id,
                "+91-98000-00504",
                "WHATSAPP",
                "Direct whatsapp ping check",
                db=db,
            )
            self.assertEqual(em_res["data"]["delivery_status"], "SIMULATED")
            self.assertEqual(wa_res["data"]["channel"], "WHATSAPP")

            # 4. Async httpx webhook dispatch (202 OK verified + timeout graceful fallback)
            seen_headers: dict[str, str] = {}

            def _ok_handler(request: httpx.Request) -> httpx.Response:
                seen_headers.update({k.lower(): v for k, v in request.headers.items()})
                return httpx.Response(202, json={"accepted": True})

            orig_secret = config.WEBHOOK_SECRET
            try:
                config.WEBHOOK_SECRET = "live-hmac-test-secret"
                ok_receipt = asyncio.run(
                    agent_tools.dispatch_webhook(
                        "ticket.assigned",
                        {"ticket_id": f"GRV-{g.id:06d}", "ok": True},
                        grievance_id=g.id,
                        target_url="https://hooks.n8n.example.test/webhook/abc",
                        db=db,
                        transport=httpx.MockTransport(_ok_handler),
                    )
                )
            finally:
                config.WEBHOOK_SECRET = orig_secret

            self.assertEqual(ok_receipt["result_status"], "SUCCESS")
            self.assertEqual(ok_receipt["data"]["status"], "DELIVERED")
            self.assertEqual(ok_receipt["data"]["http_status_code"], 202)
            self.assertTrue(seen_headers.get("x-webhook-signature", "").startswith("sha256="))

            def _timeout_handler(_request: httpx.Request) -> httpx.Response:
                raise httpx.ReadTimeout("Simulated remote timeout")

            fallback_receipt = asyncio.run(
                agent_tools.dispatch_webhook(
                    "ticket.assigned",
                    {"ticket_id": f"GRV-{g.id:06d}", "timeout_case": True},
                    grievance_id=g.id,
                    target_url="https://slow.n8n.example.test/webhook/xyz",
                    db=db,
                    transport=httpx.MockTransport(_timeout_handler),
                )
            )
            self.assertEqual(fallback_receipt["result_status"], "SIMULATED")
            self.assertEqual(fallback_receipt["data"]["status"], "SIMULATED")
            self.assertIn("ReadTimeout", fallback_receipt["data"]["response_preview"])

    def test_langgraph_three_tier_side_effects_on_submit(self) -> None:
        with SessionLocal() as db:
            citizen = self._load_user(db, self.citizen_id)

            # Tier 1 -> HUMAN_REVIEW + Collector EMAIL & WHATSAPP + tier1.human_review_locked webhook
            t1 = grievance_routes.submit_grievance(
                payload=db_schemas.GrievanceCreate(
                    description="Hospital oxygen supply failure in ICU emergency ward endangering patients",
                    ward="Ward 4",
                    region="Ward 4",
                    latitude=19.1700,
                    longitude=77.3200,
                    source="Web Portal",
                    language="en",
                ),
                background_tasks=BackgroundTasks(),
                db=db,
                current_user=citizen,
            )
            self.assertEqual(t1["status"], "HUMAN_REVIEW")
            t1_logs = (
                db.query(models.AgentActionLog)
                .filter(models.AgentActionLog.grievance_id == t1["id"])
                .all()
            )
            self.assertEqual(
                {row.tool_name for row in t1_logs},
                {"update_grievance_state", "send_status_notification", "dispatch_webhook"},
            )
            t1_notifs = (
                db.query(models.NotificationLog)
                .filter(models.NotificationLog.grievance_id == t1["id"])
                .all()
            )
            self.assertEqual({n.channel for n in t1_notifs}, {"EMAIL", "WHATSAPP"})
            t1_wh = (
                db.query(models.WebhookDelivery)
                .filter(models.WebhookDelivery.grievance_id == t1["id"])
                .first()
            )
            self.assertIsNotNone(t1_wh)
            self.assertEqual(t1_wh.event_type, "tier1.human_review_locked")

            # Tier 2 -> ASSIGNED + WO-XXXX + Ward 5 Officer + Citizen Notification + ticket.assigned webhook
            t2 = grievance_routes.submit_grievance(
                payload=db_schemas.GrievanceCreate(
                    description="Drinking water pipeline leak flooding main lane in Ward 5",
                    ward="Ward 5",
                    region="Ward 5",
                    latitude=19.1800,
                    longitude=77.3300,
                    source="Web Portal",
                    language="en",
                ),
                background_tasks=BackgroundTasks(),
                db=db,
                current_user=citizen,
            )
            self.assertEqual(t2["status"], "ASSIGNED")
            self.assertTrue(str(t2["work_order_id"]).startswith("WO-"))
            self.assertEqual(t2["assigned_officer_name"], "Er. Prachi Chavan")
            t2_wh = (
                db.query(models.WebhookDelivery)
                .filter(models.WebhookDelivery.grievance_id == t2["id"])
                .first()
            )
            self.assertIsNotNone(t2_wh)
            self.assertEqual(t2_wh.event_type, "ticket.assigned")
            self.assertEqual(t2_wh.payload_json.get("work_order_id"), t2["work_order_id"])

            # Tier 3 -> CLARIFICATION_NEEDED + Citizen notification requesting clarification
            t3 = grievance_routes.submit_grievance(
                payload=db_schemas.GrievanceCreate(
                    description="hello world testing 12345",
                    ward="Unknown",
                    region="Unknown",
                    source="Web Portal",
                    language="en",
                ),
                background_tasks=BackgroundTasks(),
                db=db,
                current_user=citizen,
            )
            self.assertEqual(t3["status"], "CLARIFICATION_NEEDED")
            t3_notifs = (
                db.query(models.NotificationLog)
                .filter(models.NotificationLog.grievance_id == t3["id"])
                .all()
            )
            self.assertGreaterEqual(len(t3_notifs), 1)
            self.assertIn("CLARIFICATION_NEEDED", t3_notifs[0].message_preview)

    def test_actions_http_endpoints_rbac_idor_and_draft_isolation(self) -> None:
        with SessionLocal() as db:
            citizen = self._load_user(db, self.citizen_id)
            district = self._load_user(db, self.district_id)
            water = self._load_user(db, self.water_id)
            # Ensure standalone Tier 1 + Tier 2 grievances exist even when run alphabetically first
            grievance_routes.submit_grievance(
                payload=db_schemas.GrievanceCreate(
                    description="Hospital oxygen valve leak endangering patients in Ward 4",
                    ward="Ward 4",
                    region="Ward 4",
                    source="Web Portal",
                    language="en",
                ),
                background_tasks=BackgroundTasks(),
                db=db,
                current_user=citizen,
            )
            grievance_routes.submit_grievance(
                payload=db_schemas.GrievanceCreate(
                    description="Water pipeline rupture flooding street near Ward 4 chowk",
                    ward="Ward 4",
                    region="Ward 4",
                    source="Web Portal",
                    language="en",
                ),
                background_tasks=BackgroundTasks(),
                db=db,
                current_user=citizen,
            )
            citizen_tok = auth_utils.create_access_token({"sub": citizen.email, "role": "user"})
            district_tok = auth_utils.create_access_token({"sub": district.email, "role": "admin"})
            water_tok = auth_utils.create_access_token({"sub": water.email, "role": "admin"})

        with TestClient(app) as client:
            # 1. Draft preview does NOT execute autonomous side effects in DB
            before_count = client.get(
                "/api/actions/summary", headers={"Authorization": f"Bearer {district_tok}"}
            ).json()["total_tool_executions"]
            draft_res = client.post(
                "/intake/draft",
                json={"message": "Broken water pipe in Ward 4", "language": "en"},
            )
            self.assertEqual(draft_res.status_code, 200, draft_res.text)
            after_count = client.get(
                "/api/actions/summary", headers={"Authorization": f"Bearer {district_tok}"}
            ).json()["total_tool_executions"]
            self.assertEqual(before_count, after_count)

            # 2. Citizen blocked from /api/actions/*
            self.assertEqual(
                client.get("/api/actions/logs", headers={"Authorization": f"Bearer {citizen_tok}"}).status_code,
                403,
            )
            self.assertEqual(
                client.post("/api/actions/test-webhook", headers={"Authorization": f"Bearer {citizen_tok}"}).status_code,
                403,
            )

            # 3. Scoped admin visibility: Water officer cannot view District Tier-1 hospital webhooks
            water_webhooks = client.get(
                "/api/actions/webhooks", headers={"Authorization": f"Bearer {water_tok}"}
            )
            self.assertEqual(water_webhooks.status_code, 200)
            self.assertTrue(
                all(row["event_type"] != "tier1.human_review_locked" for row in water_webhooks.json())
            )

            # 4. District admin filters + SSRF check + live test webhook
            logs_res = client.get(
                "/api/actions/logs?tool_name=assign_department_and_assignee",
                headers={"Authorization": f"Bearer {district_tok}"},
            )
            self.assertEqual(logs_res.status_code, 200)
            self.assertGreaterEqual(len(logs_res.json()), 1)

            notif_res = client.get(
                "/api/actions/notifications?channel=WHATSAPP",
                headers={"Authorization": f"Bearer {district_tok}"},
            )
            self.assertEqual(notif_res.status_code, 200)
            self.assertGreaterEqual(len(notif_res.json()), 1)

            ssrf_res = client.post(
                "/api/actions/test-webhook",
                json={"target_url": "http://169.254.169.254/latest/meta-data"},
                headers={"Authorization": f"Bearer {district_tok}"},
            )
            self.assertEqual(ssrf_res.status_code, 422)

            probe_res = client.post(
                "/api/actions/test-webhook",
                json={"event_type": "lokvani.webhook.test", "message": "Judging connectivity check"},
                headers={"Authorization": f"Bearer {district_tok}"},
            )
            self.assertEqual(probe_res.status_code, 200, probe_res.text)
            probe_data = probe_res.json()
            self.assertEqual(probe_data["delivery"]["event_type"], "lokvani.webhook.test")
            self.assertEqual(probe_data["delivery"]["status"], "SIMULATED")


if __name__ == "__main__":
    unittest.main(verbosity=2)
