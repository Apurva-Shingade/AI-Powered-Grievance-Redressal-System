"""End-to-end tests for Extension 07: Reopening, Escalation Ladder & Simulated SLA Clock."""

from __future__ import annotations

import atexit
from datetime import datetime, timedelta
import os
from pathlib import Path
import sys
import tempfile
import unittest

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

_TEMP_DIR = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
_TEST_DB_PATH = Path(_TEMP_DIR.name) / "lokvani_ext07_escalation_test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ.setdefault("JWT_SECRET", "test-only-lokvani-ext07-escalation-secret-key-32b")

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import inspect  # noqa: E402

from app.auth import utils as auth_utils  # noqa: E402
from app.core.resilience import reset_all_rate_limiters  # noqa: E402
from app.db import models  # noqa: E402
from app.db.connection import SessionLocal, engine, initialize_database  # noqa: E402
from app.main import app  # noqa: E402
from app.services.authority_service import seed_default_authorities  # noqa: E402
from app.services.escalation_engine import (  # noqa: E402
    dispute_resolution,
    evaluate_sla_escalations,
    get_unified_grievance_timeline,
)
from app.services.incident_service import format_ticket_code  # noqa: E402

atexit.register(engine.dispose)


class EscalationLadderAndSimulatedClockTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        initialize_database()
        reset_all_rate_limiters()
        with SessionLocal() as db:
            seed_default_authorities(db)
            cls.citizen = models.User(
                name="Ramesh Deshmukh",
                email="ramesh.dispute@example.test",
                password_hash=auth_utils.hash_password("CitizenPass#2026"),
                role=models.UserRole.user,
            )
            cls.other_citizen = models.User(
                name="Sneha Kulkarni",
                email="sneha.outsider@example.test",
                password_hash=auth_utils.hash_password("CitizenPass#2026"),
                role=models.UserRole.user,
            )
            cls.district_admin = models.User(
                name="Collector Officer",
                email="collector.ext07@nanded.gov.in",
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
            cls.other_citizen_id = cls.other_citizen.id
            cls.admin_id = cls.district_admin.id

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

    def _create_grievance(
        self,
        *,
        status: str = "Resolved",
        created_days_ago: int = 5,
        sla_hours_offset: int = 18,
        authority_id: str = "auth-water",
        user_id: int | None = None,
    ) -> tuple[int, str, datetime]:
        now = datetime.utcnow().replace(microsecond=0)
        original_ts = now - timedelta(days=created_days_ago)
        deadline_ts = now + timedelta(hours=sla_hours_offset)
        with SessionLocal() as db:
            g = models.Grievance(
                description="Major drinking water leak outside Vazirabad clinic causing road cave-in",
                category="Water Supply & Drainage",
                priority="High",
                region="Vazirabad",
                latitude="19.1692",
                longitude="77.3197",
                solution="Clamped feeder joint and pressured-tested pipeline.",
                status=status,
                created_at=original_ts,
                original_created_at=original_ts,
                escalation_level=1,
                owner_role="DUTY_OFFICER",
                current_owner_name="Er. Rajesh Kulkarni",
                current_owner_email="water.body@nanded.gov.in",
                current_sla_deadline=deadline_ts,
                human_intervention_required=False,
                reopen_count=0,
                user_id=user_id or self.citizen_id,
            )
            db.add(g)
            db.flush()
            db.add(
                models.GrievanceTriage(
                    grievance_id=g.id,
                    tier="TYPE_2_AUTOMATED",
                    tier_label="Type 2 · Routine Civic Action",
                    title="Vazirabad feeder pipe leak",
                    assigned_authority_id=authority_id,
                    confidence=95.0,
                    ai_reasoning="Assigned to Water Supply Board.",
                    action_plan="Inspect valve, clamp pipe, verify line pressure.",
                    work_order_id=f"WO-EXT07-{g.id:04d}",
                    sla_eta="18h Local Body SLA",
                    assigned_officer_name="Er. Rajesh Kulkarni",
                    assigned_officer_role="Executive Water Engineer",
                    ward="Vazirabad",
                    sla_due_at=deadline_ts,
                    resolved_at=now if status in {"Resolved", "RESOLVED", "Closed", "CLOSED"} else None,
                    resolution_note="Initial clamp installed." if status in {"Resolved", "RESOLVED", "Closed", "CLOSED"} else None,
                )
            )
            db.add(
                models.GrievanceChecklistItem(
                    grievance_id=g.id,
                    item_key="chk-1",
                    label="Inspect valve chamber and photograph repair",
                    completed=True,
                    completed_at=now,
                )
            )
            db.commit()
            return g.id, format_ticket_code(g.id), original_ts

    def test_01_schema_and_dispute_reopen_preserves_identity_and_idempotency(self) -> None:
        inspector = inspect(engine)
        grievance_cols = {col["name"] for col in inspector.get_columns("grievances")}
        for expected in (
            "escalation_level",
            "owner_role",
            "current_owner_name",
            "current_owner_email",
            "original_created_at",
            "current_sla_deadline",
            "human_intervention_required",
            "reopen_count",
        ):
            self.assertIn(expected, grievance_cols)

        self.assertTrue(inspector.has_table("escalation_history"))
        history_cols = {col["name"] for col in inspector.get_columns("escalation_history")}
        for expected in (
            "grievance_id",
            "trigger_key",
            "trigger_type",
            "from_level",
            "to_level",
            "from_owner",
            "to_owner",
            "previous_deadline",
            "new_deadline",
            "reason",
            "notification_status",
            "notification_logged",
            "triggered_at",
        ):
            self.assertIn(expected, history_cols)

        gid, ticket_code, orig_ts = self._create_grievance(status="Resolved", created_days_ago=6)
        sim_t0 = datetime.utcnow().replace(microsecond=0) + timedelta(hours=2)

        # Outsider citizen cannot dispute someone else's ticket (IDOR)
        outsider_resp = self.client.post(
            f"/api/grievances/{ticket_code}/dispute",
            headers={"Authorization": f"Bearer {self.other_citizen_token}"},
            json={"reason": "Trying to tamper with neighbor ticket"},
        )
        self.assertEqual(outsider_resp.status_code, 404)

        # Citizen disputes their resolved ticket using GRV-XXXXXX and client trigger id
        first_resp = self.client.post(
            f"/api/grievances/{ticket_code}/dispute",
            headers={"Authorization": f"Bearer {self.citizen_token}"},
            json={
                "reason": "Water started gushing again 3 hours after surface cement dried.",
                "simulated_now": sim_t0.isoformat(),
                "client_trigger_id": "citizen-retry-01",
            },
        )
        self.assertEqual(first_resp.status_code, 200, first_resp.text)
        body = first_resp.json()
        self.assertFalse(body["already_processed"])
        self.assertEqual(body["grievance_db_id"], gid)
        self.assertEqual(body["grievance_id"], ticket_code)
        self.assertEqual(body["status"], "REOPENED_ESCALATED")
        self.assertEqual(body["escalation_level"], 2)
        self.assertEqual(body["owner_role"], "SUPERVISOR")
        self.assertEqual(body["reopen_count"], 1)
        self.assertFalse(body["human_intervention_required"])
        self.assertEqual(body["trigger_key"], f"{ticket_code}:DISPUTE:citizen-retry-01")
        self.assertEqual(body["escalation_event"]["from_level"], 1)
        self.assertEqual(body["escalation_event"]["to_level"], 2)
        self.assertTrue(body["escalation_event"]["notification_logged"])

        returned_orig = datetime.fromisoformat(body["original_created_at"].replace("Z", ""))
        self.assertEqual(returned_orig.replace(microsecond=0), orig_ts)
        returned_deadline = datetime.fromisoformat(body["current_sla_deadline"].replace("Z", ""))
        self.assertAlmostEqual(
            (returned_deadline - sim_t0).total_seconds(),
            24 * 3600,
            delta=5,
        )

        # Replay with same client_trigger_id: must return 200 OK already_processed=True without re-escalating
        replay_resp = self.client.post(
            f"/api/grievances/{ticket_code}/dispute",
            headers={"Authorization": f"Bearer {self.citizen_token}"},
            json={
                "reason": "Water started gushing again 3 hours after surface cement dried.",
                "simulated_now": sim_t0.isoformat(),
                "client_trigger_id": "citizen-retry-01",
            },
        )
        self.assertEqual(replay_resp.status_code, 200, replay_resp.text)
        replay_body = replay_resp.json()
        self.assertTrue(replay_body["already_processed"])
        self.assertEqual(replay_body["escalation_level"], 2)
        self.assertEqual(replay_body["reopen_count"], 1)

        # Disputing again while still active without a known idempotency key is rejected (409)
        conflict_resp = self.client.post(
            f"/api/grievances/{ticket_code}/dispute",
            headers={"Authorization": f"Bearer {self.citizen_token}"},
            json={"reason": "Second complaint while ticket is already reopened"},
        )
        self.assertEqual(conflict_resp.status_code, 409)

        # Verify evidence, notifications, and original_created_at in DB
        with SessionLocal() as db:
            row = db.query(models.Grievance).filter_by(id=gid).one()
            self.assertEqual(row.original_created_at.replace(microsecond=0), orig_ts)
            self.assertEqual(len(row.checklist_items), 1)
            self.assertEqual(row.solution, "Clamped feeder joint and pressured-tested pipeline.")
            self.assertEqual(len(row.escalation_history), 1)
            notifs = db.query(models.NotificationLog).filter_by(grievance_id=gid).all()
            self.assertEqual(len(notifs), 1)
            # Reopening a lower-department ticket grants direct District Authority access immediately
            self.assertEqual(row.triage.assigned_authority_id, "auth-district-collector")

    def test_02_simulated_sla_ladder_strict_step_and_human_intervention_ceiling(self) -> None:
        base_now = datetime.utcnow().replace(microsecond=0)
        gid, ticket_code, orig_ts = self._create_grievance(
            status="In Progress",
            created_days_ago=3,
            sla_hours_offset=18,
            authority_id="auth-water",
        )

        with SessionLocal() as db:
            # Before deadline: no escalation
            res_early = evaluate_sla_escalations(
                db,
                simulated_now=base_now + timedelta(hours=12),
                grievance_ids=[gid],
            )
            self.assertEqual(res_early["escalated_count"], 0)

            # +30h: L1 missed -> moves strictly one level (1 -> 2 SUPERVISOR, +24h policy window)
            t_l1_miss = base_now + timedelta(hours=30)
            res_l1 = evaluate_sla_escalations(
                db,
                simulated_now=t_l1_miss,
                grievance_ids=[gid],
            )
            self.assertEqual(res_l1["escalated_count"], 1)
            esc1 = res_l1["escalations"][0]
            self.assertEqual(esc1["trigger_key"], f"{ticket_code}:MISSED_DEADLINE:LEVEL_1")
            self.assertEqual(esc1["trigger_type"], "MISSED_DEADLINE")
            self.assertEqual(esc1["from_level"], 1)
            self.assertEqual(esc1["to_level"], 2)
            self.assertEqual(esc1["notification_status"], "SENT_LOGGED")

            # Re-running while still before L2 deadline does nothing
            res_repeat_l1 = evaluate_sla_escalations(
                db,
                simulated_now=t_l1_miss + timedelta(hours=5),
                grievance_ids=[gid],
            )
            self.assertEqual(res_repeat_l1["escalated_count"], 0)

            # +26h after t_l1_miss: L2 deadline missed -> moves strictly one level (2 -> 3 SENIOR_OFFICER, +12h policy window)
            t_l2_miss = t_l1_miss + timedelta(hours=26)
            res_l2 = evaluate_sla_escalations(
                db,
                simulated_now=t_l2_miss,
                grievance_ids=[gid],
            )
            self.assertEqual(res_l2["escalated_count"], 1)
            esc2 = res_l2["escalations"][0]
            self.assertEqual(esc2["trigger_key"], f"{ticket_code}:MISSED_DEADLINE:LEVEL_2")
            self.assertEqual(esc2["trigger_type"], "MISSED_DEADLINE")
            self.assertEqual(esc2["from_level"], 2)
            self.assertEqual(esc2["to_level"], 3)

            # +15h after t_l2_miss: L3 Senior Officer deadline missed -> NEEDS_SENIOR_INTERVENTION (no Level 4)
            t_l3_miss = t_l2_miss + timedelta(hours=15)
            res_l3 = evaluate_sla_escalations(
                db,
                simulated_now=t_l3_miss,
                grievance_ids=[gid],
            )
            self.assertEqual(res_l3["escalated_count"], 1)
            self.assertEqual(res_l3["human_intervention_count"], 1)
            esc3 = res_l3["escalations"][0]
            self.assertEqual(esc3["trigger_key"], f"{ticket_code}:MISSED_DEADLINE:LEVEL_3")
            self.assertEqual(esc3["trigger_type"], "SENIOR_DEADLINE_MISSED")
            self.assertEqual(esc3["from_level"], 3)
            self.assertEqual(esc3["to_level"], 3)
            self.assertEqual(esc3["new_status"], "NEEDS_SENIOR_INTERVENTION")
            self.assertTrue(esc3["human_intervention_required"])

            # Re-evaluating far in the future skips L3 trigger exactly once (no Level 4!)
            res_after_l3 = evaluate_sla_escalations(
                db,
                simulated_now=t_l3_miss + timedelta(hours=96),
                grievance_ids=[gid],
            )
            self.assertEqual(res_after_l3["escalated_count"], 0)
            self.assertEqual(res_after_l3["skipped_duplicate_count"], 1)

            g_row = db.query(models.Grievance).filter_by(id=gid).one()
            self.assertEqual(g_row.escalation_level, 3)
            self.assertEqual(g_row.owner_role, "SENIOR_OFFICER")
            self.assertEqual(g_row.status, "NEEDS_SENIOR_INTERVENTION")
            self.assertTrue(g_row.human_intervention_required)
            self.assertEqual(g_row.original_created_at.replace(microsecond=0), orig_ts)
            self.assertEqual(len(g_row.escalation_history), 3)

            # Confirm District Collector EscalationAlert + Langfuse redacted AiAuditLog rows exist
            senior_alerts = (
                db.query(models.EscalationAlert)
                .filter_by(grievance_id=gid, alert_type="SENIOR_DEADLINE_MISSED")
                .all()
            )
            self.assertEqual(len(senior_alerts), 1)
            audit_rows = db.query(models.AiAuditLog).filter_by(grievance_id=gid).all()
            self.assertEqual(len(audit_rows), 3)
            for audit in audit_rows:
                self.assertNotIn("Ramesh Deshmukh", audit.redacted_summary)
                self.assertNotIn("ramesh.dispute@example.test", audit.redacted_summary)

            # Trigger key duplicate safety: trying direct evaluate after manually rolling level back must skip L1
            g_row.escalation_level = 1
            db.commit()
            res_dedup = evaluate_sla_escalations(
                db,
                simulated_now=t_l3_miss + timedelta(hours=120),
                grievance_ids=[gid],
            )
            self.assertEqual(res_dedup["escalated_count"], 0)
            self.assertEqual(res_dedup["skipped_duplicate_count"], 1)

    def test_03_api_endpoints_rbac_unified_timeline_and_resolution_reset(self) -> None:
        gid, ticket_code, orig_ts = self._create_grievance(
            status="Closed",
            created_days_ago=4,
            sla_hours_offset=6,
            authority_id="auth-water",
        )
        t_dispute = datetime.utcnow().replace(microsecond=0)

        # Citizen cannot call admin SLA evaluation endpoint
        forbidden_eval = self.client.post(
            "/api/escalations/check-deadlines",
            headers={"Authorization": f"Bearer {self.citizen_token}"},
            json={"simulated_now": (t_dispute + timedelta(hours=60)).isoformat()},
        )
        self.assertEqual(forbidden_eval.status_code, 403)

        # 1) Citizen disputes CLOSED case -> L1 -> L2 Supervisor (+24h window)
        dispute_resp = self.client.post(
            f"/api/grievances/{gid}/dispute",
            headers={"Authorization": f"Bearer {self.citizen_token}"},
            json={
                "reason": "Pressure dropped again in evening supply slot; joint still dripping.",
                "simulated_now": t_dispute.isoformat(),
            },
        )
        self.assertEqual(dispute_resp.status_code, 200, dispute_resp.text)
        self.assertEqual(dispute_resp.json()["escalation_level"], 2)
        self.assertEqual(dispute_resp.json()["owner_role"], "SUPERVISOR")

        # 2) Admin advances simulated clock +26h (past Supervisor +24h deadline) -> Senior Officer once
        t_eval_l2 = t_dispute + timedelta(hours=26)
        eval_resp = self.client.post(
            "/api/escalations/check-deadlines",
            headers={"Authorization": f"Bearer {self.admin_token}"},
            json={
                "simulated_now": t_eval_l2.isoformat(),
                "grievance_id": ticket_code,
            },
        )
        self.assertEqual(eval_resp.status_code, 200, eval_resp.text)
        eval_body = eval_resp.json()
        self.assertEqual(eval_body["escalated_count"], 1)
        self.assertEqual(eval_body["escalations"][0]["to_level"], 3)

        # Clicking check-deadlines a second time changes nothing
        eval_resp_2 = self.client.post(
            "/api/escalations/check-deadlines",
            headers={"Authorization": f"Bearer {self.admin_token}"},
            json={
                "simulated_now": t_eval_l2.isoformat(),
                "grievance_id": ticket_code,
            },
        )
        self.assertEqual(eval_resp_2.status_code, 200, eval_resp_2.text)
        self.assertEqual(eval_resp_2.json()["escalated_count"], 0)

        # 3) Admin advances simulated clock +15h after L3 +12h deadline -> NEEDS_SENIOR_INTERVENTION
        t_eval_l3 = t_eval_l2 + timedelta(hours=15)
        eval_l3_resp = self.client.post(
            "/api/escalations/check-deadlines",
            headers={"Authorization": f"Bearer {self.admin_token}"},
            json={
                "simulated_now": t_eval_l3.isoformat(),
                "grievance_id": ticket_code,
            },
        )
        self.assertEqual(eval_l3_resp.status_code, 200, eval_l3_resp.text)
        eval_l3_body = eval_l3_resp.json()
        self.assertEqual(eval_l3_body["human_intervention_count"], 1)
        self.assertEqual(eval_l3_body["escalations"][0]["new_status"], "NEEDS_SENIOR_INTERVENTION")

        # 4) Unified timeline returns everything under one GRV-XXXXXX identity
        timeline_resp = self.client.get(
            f"/api/grievances/{ticket_code}/timeline",
            headers={"Authorization": f"Bearer {self.citizen_token}"},
            params={"simulated_now": t_eval_l3.isoformat()},
        )
        self.assertEqual(timeline_resp.status_code, 200, timeline_resp.text)
        timeline = timeline_resp.json()
        self.assertEqual(timeline["grievance_id"], ticket_code)
        self.assertEqual(timeline["status"], "NEEDS_SENIOR_INTERVENTION")
        self.assertTrue(timeline["human_intervention_required"])
        self.assertEqual(timeline["reopen_count"], 1)
        self.assertGreater(timeline["original_age_hours"], 96.0)
        self.assertEqual(len(timeline["escalation_history"]), 3)
        self.assertEqual(len(timeline["notifications"]), 3)

        node_types = [n["node_type"] for n in timeline["timeline_items"]]
        self.assertIn("SUBMISSION", node_types)
        self.assertIn("EVIDENCE", node_types)
        self.assertIn("ESCALATION", node_types)
        self.assertIn("HUMAN_INTERVENTION", node_types)

        # 5) Admin status route accepts REOPENED_ESCALATED and resolves cleanly back to Resolved
        admin_status = self.client.put(
            f"/grievance/{gid}/status",
            headers={"Authorization": f"Bearer {self.admin_token}"},
            json={
                "status": "Resolved",
                "resolution_note": "Main line replaced by District Collector engineering team.",
            },
        )
        self.assertEqual(admin_status.status_code, 200, admin_status.text)
        self.assertEqual(admin_status.json()["status"], "Resolved")
        self.assertFalse(admin_status.json()["human_intervention_required"])
        self.assertEqual(
            datetime.fromisoformat(admin_status.json()["original_created_at"].replace("Z", "")).replace(microsecond=0),
            orig_ts,
        )

    def test_04_similar_complaint_by_other_user_escalates_severity_by_one_level(self) -> None:
        from unittest.mock import patch
        from app.services.incident_service import format_ticket_code as fmt_code

        with SessionLocal() as db:
            third_citizen = models.User(
                name="Vikram Joshi",
                email="vikram.third@example.test",
                password_hash=auth_utils.hash_password("CitizenPass#2026"),
                role=models.UserRole.user,
            )
            fourth_citizen = models.User(
                name="Meena Shinde",
                email="meena.fourth@example.test",
                password_hash=auth_utils.hash_password("CitizenPass#2026"),
                role=models.UserRole.user,
            )
            db.add_all([third_citizen, fourth_citizen])
            db.commit()
            db.refresh(third_citizen)
            db.refresh(fourth_citizen)
            tok3 = auth_utils.create_access_token({"sub": third_citizen.email, "user_id": third_citizen.id, "role": "user"})
            tok4 = auth_utils.create_access_token({"sub": fourth_citizen.email, "user_id": fourth_citizen.id, "role": "user"})

        payload_common = {
            "description": "Large pothole near Shivaji Nagar bus stop causing accidents every evening",
            "ward": "Shivaji Nagar",
            "region": "Shivaji Nagar",
            "latitude": 19.1555,
            "longitude": 77.3111,
            "source": "Web Portal",
            "language": "en",
        }
        with patch("app.main.seed_mock_grievance_history_if_empty", return_value=0):
            # 1) Citizen A files initial report -> Medium
            r1 = self.client.post(
                "/grievances",
                headers={"Authorization": f"Bearer {self.citizen_token}"},
                json=payload_common,
            )
            self.assertEqual(r1.status_code, 201, r1.text)
            g1 = r1.json()
            self.assertEqual(g1["priority"], "Medium")
            inc_id = g1["root_incident_id"]

            # 2) Same Citizen A files duplicate -> severity stays Medium (no self-inflation)
            r1_dup = self.client.post(
                "/grievances",
                headers={"Authorization": f"Bearer {self.citizen_token}"},
                json={**payload_common, "description": "Large pothole near Shivaji Nagar bus stop causing accidents"},
            )
            self.assertEqual(r1_dup.status_code, 201, r1_dup.text)
            self.assertEqual(r1_dup.json()["root_incident_id"], inc_id)
            self.assertEqual(r1_dup.json()["priority"], "Medium")

            # 3) Citizen B (different user) files similar report -> Medium -> High
            r2 = self.client.post(
                "/grievances",
                headers={"Authorization": f"Bearer {self.other_citizen_token}"},
                json={**payload_common, "description": "Big pothole near Shivaji Nagar bus stop causing evening accidents"},
            )
            self.assertEqual(r2.status_code, 201, r2.text)
            g2 = r2.json()
            self.assertEqual(g2["root_incident_id"], inc_id)
            self.assertEqual(g2["priority"], "High")

            # Original ticket A is also escalated to High
            g1_check = self.client.get(
                f"/grievance/{g1['id']}",
                headers={"Authorization": f"Bearer {self.citizen_token}"},
            ).json()
            self.assertEqual(g1_check["priority"], "High")

            # 4) Citizen C (third distinct user) files similar report -> High -> Critical
            r3 = self.client.post(
                "/grievances",
                headers={"Authorization": f"Bearer {tok3}"},
                json={**payload_common, "description": "Large pothole near Shivaji Nagar bus stop causing accidents daily"},
            )
            self.assertEqual(r3.status_code, 201, r3.text)
            self.assertEqual(r3.json()["root_incident_id"], inc_id)
            self.assertEqual(r3.json()["priority"], "Critical")

            # 5) Citizen D (fourth distinct user) -> stays capped at Critical
            r4 = self.client.post(
                "/grievances",
                headers={"Authorization": f"Bearer {tok4}"},
                json={**payload_common, "description": "Huge pothole near Shivaji Nagar bus stop causing accidents"},
            )
            self.assertEqual(r4.status_code, 201, r4.text)
            self.assertEqual(r4.json()["root_incident_id"], inc_id)
            self.assertEqual(r4.json()["priority"], "Critical")

            # Unified timeline on Citizen A's ticket records both escalations + notifications (PII-redacted)
            tl = self.client.get(
                f"/api/grievances/{fmt_code(g1['id'])}/timeline",
                headers={"Authorization": f"Bearer {self.citizen_token}"},
            )
            self.assertEqual(tl.status_code, 200, tl.text)
            tl_body = tl.json()
            self.assertEqual(tl_body["priority"], "Critical")
            sev_events = [
                h for h in tl_body["escalation_history"]
                if h["trigger_type"] == "SIMILAR_REPORT_SEVERITY"
            ]
            self.assertGreaterEqual(len(sev_events), 2)
            self.assertEqual(sev_events[0]["from_owner"], "Severity: Medium")
            self.assertEqual(sev_events[0]["to_owner"], "Severity: High")
            self.assertEqual(sev_events[1]["from_owner"], "Severity: High")
            self.assertEqual(sev_events[1]["to_owner"], "Severity: Critical")
            # Second citizen's personal identity is not exposed in the audit summary
            self.assertNotIn("Sneha Kulkarni", tl.text)
            self.assertNotIn("sneha.outsider@example.test", tl.text)

            # Second citizen also sees the severity escalation in their timeline
            tl2 = self.client.get(
                f"/api/grievances/{fmt_code(g2['id'])}/timeline",
                headers={"Authorization": f"Bearer {self.other_citizen_token}"},
            )
            self.assertEqual(tl2.status_code, 200, tl2.text)
            self.assertEqual(tl2.json()["priority"], "Critical")
            self.assertTrue(
                any(h["trigger_type"] == "SIMILAR_REPORT_SEVERITY" for h in tl2.json()["escalation_history"])
            )


if __name__ == "__main__":
    unittest.main()
