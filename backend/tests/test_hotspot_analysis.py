"""End-to-end tests for Extension 06: Recurring Hotspots & Root-Cause Analysis."""

from __future__ import annotations

import atexit
from datetime import date, datetime, timedelta
import os
from pathlib import Path
import sys
import tempfile
import unittest

from fastapi.testclient import TestClient
from sqlalchemy import inspect

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

_TEMP_DIR = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
_TEST_DB_PATH = Path(_TEMP_DIR.name) / "lokvani_hotspots_test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ["CHROMA_PERSIST_PATH"] = (Path(_TEMP_DIR.name) / "chroma").as_posix()
os.environ.setdefault("JWT_SECRET", "test-only-lokvani-hotspots-secret-key-32b")

from app.auth import utils as auth_utils  # noqa: E402
from app.core.resilience import reset_all_rate_limiters  # noqa: E402
from app.db import models  # noqa: E402
from app.db.connection import SessionLocal, engine, initialize_database  # noqa: E402
from app.main import app  # noqa: E402
from app.services.authority_service import (  # noqa: E402
    seed_default_authorities,
    seed_department_directory_if_empty,
)
from app.services.hotspot_analyzer import get_hotspots_analysis  # noqa: E402
from app.services.sla_predictor import seed_mock_grievance_history_if_empty  # noqa: E402

atexit.register(engine.dispose)


class RecurringHotspotAndRootCauseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        initialize_database()
        with SessionLocal() as db:
            seed_default_authorities(db)
            seed_department_directory_if_empty(db)

            cls.citizen = models.User(
                name="Seema Deshpande",
                email="citizen.hotspot@example.test",
                password_hash=auth_utils.hash_password("CitizenHotspot#2026"),
                role=models.UserRole.user,
            )
            cls.admin = models.User(
                name="Collector Officer",
                email="collector.hotspot@nanded.gov.in",
                password_hash=auth_utils.hash_password("DistrictHotspot#2026"),
                role=models.UserRole.admin,
            )
            db.add_all([cls.citizen, cls.admin])
            db.commit()
            db.refresh(cls.citizen)
            db.refresh(cls.admin)

            db.add(
                models.UserAuthority(
                    user_id=cls.admin.id,
                    authority_id="auth-district-collector",
                )
            )
            db.commit()

            cls.citizen_token = auth_utils.create_access_token(
                {"sub": cls.citizen.email, "user_id": cls.citizen.id, "role": "user"}
            )
            cls.admin_token = auth_utils.create_access_token(
                {"sub": cls.admin.email, "user_id": cls.admin.id, "role": "admin"}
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

    def _auth(self, token: str) -> dict[str, str]:
        return {"Authorization": f"Bearer {token}"}

    def test_01_schema_and_deduplication_separates_single_burst_from_recurring(self) -> None:
        inspector = inspect(engine)
        self.assertIn("hotspot_inspections", inspector.get_table_names())
        cols = {c["name"] for c in inspector.get_columns("hotspot_inspections")}
        for expected in (
            "hotspot_id",
            "locality",
            "category_group",
            "pattern_type",
            "status",
            "actor",
            "approved_by_email",
            "inspection_plan",
            "audit_event_id",
        ):
            self.assertIn(expected, cols)

        now = datetime.utcnow()
        with SessionLocal() as db:
            # 1) Create a 4-report active duplicate burst under 1 RootIncident in Ward Burst Test
            burst_rows: list[models.Grievance] = []
            for i in range(4):
                g = models.Grievance(
                    description=f"Active burst leak report #{i+1} at Hanuman Tekdi",
                    category="Water Supply",
                    priority="High",
                    region="Hanuman Tekdi",
                    latitude="19.1750",
                    longitude="77.3110",
                    status="In Progress",
                    created_at=now - timedelta(hours=36 - i * 8),
                    user_id=self.citizen.id,
                )
                db.add(g)
                db.flush()
                db.add(
                    models.GrievanceTriage(
                        grievance_id=g.id,
                        tier="TYPE_2_AUTOMATED",
                        tier_label="Type 2 · Routine Civic Action",
                        title=g.description,
                        assigned_authority_id="auth-water",
                        confidence=0.95,
                        ai_reasoning="Duplicate leak burst.",
                        action_plan="Isolate line.",
                        ward="Hanuman Tekdi",
                    )
                )
                burst_rows.append(g)

            root_inc = models.RootIncident(
                root_grievance_id=burst_rows[0].id,
                status="OPEN",
                linked_count=4,
                category="Water Supply",
                ward="Hanuman Tekdi",
                latitude=19.1750,
                longitude=77.3110,
                created_at=now - timedelta(hours=36),
                updated_at=now - timedelta(hours=12),
            )
            db.add(root_inc)
            db.flush()
            root_inc.incident_code = f"INC-{root_inc.id:04d}"
            for g in burst_rows:
                g.root_incident_id = root_inc.id
                db.add(
                    models.IncidentMembership(
                        root_incident_id=root_inc.id,
                        grievance_id=g.id,
                        similarity_score=0.95,
                    )
                )

            # 2) Also test short follow-up (<14 days) after resolution does NOT create RECURRING_HOTSPOT
            short_a = models.Grievance(
                description="Small puddle near Itwara Lane",
                category="Water Supply",
                priority="Medium",
                region="Itwara Fast Gap",
                status="Resolved",
                created_at=now - timedelta(days=10),
                user_id=self.citizen.id,
            )
            db.add(short_a)
            db.flush()
            db.add(
                models.GrievanceTriage(
                    grievance_id=short_a.id,
                    tier="TYPE_2_AUTOMATED",
                    tier_label="Type 2 · Routine Civic Action",
                    title=short_a.description,
                    assigned_authority_id="auth-water",
                    confidence=0.9,
                    ai_reasoning="Resolved fast",
                    action_plan="Repaired",
                    ward="Itwara Fast Gap",
                    resolved_at=now - timedelta(days=8),
                )
            )
            short_b = models.Grievance(
                description="Minor moisture follow-up near Itwara Lane",
                category="Water Supply",
                priority="Medium",
                region="Itwara Fast Gap",
                status="In Progress",
                created_at=now - timedelta(days=2),
                user_id=self.citizen.id,
            )
            db.add(short_b)
            db.flush()
            db.add(
                models.GrievanceTriage(
                    grievance_id=short_b.id,
                    tier="TYPE_2_AUTOMATED",
                    tier_label="Type 2 · Routine Civic Action",
                    title=short_b.description,
                    assigned_authority_id="auth-water",
                    confidence=0.9,
                    ai_reasoning="Follow-up within 6 days (<14d threshold)",
                    action_plan="Check seal",
                    ward="Itwara Fast Gap",
                )
            )
            db.commit()

            analysis = get_hotspots_analysis(db, include_history=False, min_gap_days=14)
            hanuman_recurring = [
                h for h in analysis["recurring_hotspots"] if h["locality"] == "Hanuman Tekdi"
            ]
            self.assertEqual(hanuman_recurring, [])

            hanuman_single = next(
                (h for h in analysis["single_incident_clusters"] if h["locality"] == "Hanuman Tekdi"),
                None,
            )
            self.assertIsNotNone(hanuman_single)
            self.assertEqual(hanuman_single["pattern_type"], "SINGLE_INCIDENT_CLUSTER")
            self.assertEqual(hanuman_single["distinct_incidents_count"], 1)
            self.assertEqual(hanuman_single["total_reports_count"], 4)
            self.assertIn("1 active incident (4 duplicate reports)", hanuman_single["comparison_summary"])

            itwara_rec = [
                h for h in analysis["recurring_hotspots"] if h["locality"] == "Itwara Fast Gap"
            ]
            self.assertEqual(itwara_rec, [])

    def test_02_cross_category_recurring_hotspot_and_mock_csv_detection(self) -> None:
        now = datetime.utcnow()
        with SessionLocal() as db:
            inserted = seed_mock_grievance_history_if_empty(db)
            self.assertGreaterEqual(inserted, 800)

            # Seed an explicit cross-category Water Supply + Roads recurring sequence in Shivaji Cross
            seq = [
                ("Water Supply", "auth-water", 150, 146),
                ("Roads & Civil Patchwork", "auth-pwd", 85, 81),
                ("Water Supply", "auth-water", 25, 22),
            ]
            for idx, (cat, auth_id, sub_d, res_d) in enumerate(seq):
                sub_dt = now - timedelta(days=sub_d)
                res_dt = now - timedelta(days=res_d)
                g = models.Grievance(
                    description=f"Utility cycle #{idx+1} at Shivaji Cross Corridor",
                    category=cat,
                    priority="High",
                    region="Shivaji Cross Corridor",
                    latitude="19.1651",
                    longitude="77.3181",
                    status="Resolved",
                    created_at=sub_dt,
                    user_id=self.citizen.id,
                )
                db.add(g)
                db.flush()
                db.add(
                    models.GrievanceTriage(
                        grievance_id=g.id,
                        tier="TYPE_2_AUTOMATED",
                        tier_label="Type 2 · Routine Civic Action",
                        title=g.description,
                        assigned_authority_id=auth_id,
                        confidence=0.92,
                        ai_reasoning="Resolved prior cycle",
                        action_plan="Patched",
                        ward="Shivaji Cross Corridor",
                        resolved_at=res_dt,
                    )
                )
            db.commit()

            analysis = get_hotspots_analysis(db, include_history=True, min_gap_days=14)
            # Both CSV historical hotspots (e.g. Kuntur) and our live cross-category corridor must appear
            self.assertGreaterEqual(len(analysis["recurring_hotspots"]), 2)
            localities = {item["locality"] for item in analysis["recurring_hotspots"]}
            self.assertIn("Kuntur", localities)
            self.assertIn("Shivaji Cross Corridor", localities)

            target = next(
                h for h in analysis["recurring_hotspots"] if h["locality"] == "Shivaji Cross Corridor"
            )
            self.assertEqual(target["pattern_type"], "RECURRING_HOTSPOT")
            self.assertEqual(target["distinct_incidents_count"], 3)
            self.assertEqual(target["total_reports_count"], 3)
            self.assertEqual(target["review_status"], "PENDING_OFFICER_REVIEW")
            self.assertIn("Roads & Civil Patchwork", target["categories_involved"])
            self.assertIn("Water Supply", target["categories_involved"])
            self.assertIn("Physical inspection is required", target["uncertainty_note"])
            self.assertIn("pressure-test", target["recommended_preventive_inspection"].lower())
            self.assertEqual(len(target["cited_cases"]), 3)
            for cited in target["cited_cases"]:
                self.assertTrue(cited["grievance_id"].startswith("GRV-"))
                self.assertIsNotNone(cited["resolved_at"])
                self.assertEqual(cited["locality"], "Shivaji Cross Corridor")

    def test_03_and_04_api_seed_demo_rbac_and_inspection_audit_ledger(self) -> None:
        with TestClient(app) as client:
            # RBAC checks
            self.assertEqual(client.get("/api/hotspots/analysis").status_code, 401)
            self.assertEqual(
                client.get("/api/hotspots/analysis", headers=self._auth(self.citizen_token)).status_code,
                403,
            )
            self.assertEqual(
                client.post("/api/hotspots/seed-demo", headers=self._auth(self.citizen_token)).status_code,
                403,
            )

            # Seed comparison demo pair (idempotent)
            seed_res = client.post(
                "/api/hotspots/seed-demo",
                headers=self._auth(self.admin_token),
            )
            self.assertEqual(seed_res.status_code, 200, seed_res.text)
            seed_body = seed_res.json()
            self.assertTrue(seed_body["seeded_pattern_a"])
            self.assertTrue(seed_body["seeded_pattern_b"])
            self.assertEqual(len(seed_body["created_grievance_ids"]), 7)

            # Second call is idempotent
            seed_again = client.post(
                "/api/hotspots/seed-demo",
                headers=self._auth(self.admin_token),
            )
            self.assertEqual(seed_again.status_code, 200)
            self.assertFalse(seed_again.json()["seeded_pattern_a"])
            self.assertFalse(seed_again.json()["seeded_pattern_b"])

            # Verify live analysis contains Pattern A & Pattern B cleanly separated
            analysis_res = client.get(
                "/api/hotspots/analysis?include_history=false",
                headers=self._auth(self.admin_token),
            )
            self.assertEqual(analysis_res.status_code, 200)
            body = analysis_res.json()

            ashok_cluster = next(
                (h for h in body["single_incident_clusters"] if h["locality"] == "Ashok Nagar"),
                None,
            )
            cidco_hotspot = next(
                (h for h in body["recurring_hotspots"] if h["locality"] == "Cidco Sector 4"),
                None,
            )
            self.assertIsNotNone(ashok_cluster)
            self.assertIsNotNone(cidco_hotspot)
            self.assertEqual(ashok_cluster["distinct_incidents_count"], 1)
            self.assertEqual(ashok_cluster["total_reports_count"], 4)
            self.assertEqual(cidco_hotspot["distinct_incidents_count"], 3)
            self.assertEqual(cidco_hotspot["total_reports_count"], 3)
            self.assertGreaterEqual(cidco_hotspot["post_repair_recurrences"], 2)

            # Unknown hotspot_id -> 404
            self.assertEqual(
                client.post(
                    "/api/hotspots/HS-UNKNOWN-000/schedule-inspection",
                    headers=self._auth(self.admin_token),
                ).status_code,
                404,
            )
            # Citizen forbidden -> 403
            self.assertEqual(
                client.post(
                    f"/api/hotspots/{cidco_hotspot['hotspot_id']}/schedule-inspection",
                    headers=self._auth(self.citizen_token),
                ).status_code,
                403,
            )

            # Officer approves preventive inspection -> INSPECTION_APPROVED logged with actor HUMAN_OFFICER
            approve_res = client.post(
                f"/api/hotspots/{cidco_hotspot['hotspot_id']}/schedule-inspection",
                json={"notes": "Scheduled CCTV line test with Water + PWD Friday 10:00 AM."},
                headers=self._auth(self.admin_token),
            )
            self.assertEqual(approve_res.status_code, 200, approve_res.text)
            app_body = approve_res.json()
            self.assertFalse(app_body["already_approved"])
            self.assertEqual(app_body["event_type"], "INSPECTION_APPROVED")
            self.assertEqual(app_body["actor"], "HUMAN_OFFICER")
            self.assertEqual(app_body["hotspot"]["review_status"], "INSPECTION_APPROVED")
            self.assertIsNotNone(app_body["approval"]["audit_event_id"])
            primary_gid = app_body["approval"]["primary_grievance_id"]
            self.assertIsNotNone(primary_gid)

            # Verify immutable audit ledger event recorded
            with SessionLocal() as db:
                ev = (
                    db.query(models.GrievanceEvent)
                    .filter(
                        models.GrievanceEvent.grievance_id == primary_gid,
                        models.GrievanceEvent.event_type == "INSPECTION_APPROVED",
                    )
                    .first()
                )
                self.assertIsNotNone(ev)
                self.assertEqual(ev.actor, "HUMAN_OFFICER")
                self.assertEqual(ev.event_metadata.get("hotspot_id"), cidco_hotspot["hotspot_id"])

            # Verify persisted approval survives subsequent GET /api/hotspots/analysis
            after_res = client.get(
                "/api/hotspots/analysis?include_history=false",
                headers=self._auth(self.admin_token),
            )
            self.assertEqual(after_res.status_code, 200)
            after_cidco = next(
                h for h in after_res.json()["recurring_hotspots"] if h["locality"] == "Cidco Sector 4"
            )
            self.assertEqual(after_cidco["review_status"], "INSPECTION_APPROVED")

            # Re-submitting approval is idempotent without duplicate events
            approve_again = client.post(
                f"/api/hotspots/{cidco_hotspot['hotspot_id']}/schedule-inspection",
                headers=self._auth(self.admin_token),
            )
            self.assertEqual(approve_again.status_code, 200)
            self.assertTrue(approve_again.json()["already_approved"])

    def test_04_group_complaints_generates_root_cause_report_and_audit(self) -> None:
        now = datetime.utcnow()
        with SessionLocal() as db:
            g1 = models.Grievance(
                description="Major water leak flooding society road near Sai Mandir",
                category="Water Supply",
                priority="High",
                region="Shivaji Nagar",
                taluka="Nanded",
                status="Resolved",
                created_at=now - timedelta(days=62),
                user_id=self.citizen.id,
            )
            g2 = models.Grievance(
                description="Drainage system completely obstructed with water seepage on society road",
                category="Drainage",
                priority="High",
                region="Shivaji Nagar",
                taluka="Nanded",
                status="In Progress",
                created_at=now - timedelta(days=2),
                user_id=self.citizen.id,
            )
            p1 = models.Grievance(
                description="Streetlight feeder outage on MG Road",
                category="Electricity",
                priority="Medium",
                region="Itwara",
                taluka="Nanded",
                status="AI Auto-Dispatched",
                created_at=now - timedelta(hours=10),
                user_id=self.citizen.id,
            )
            p2 = models.Grievance(
                description="Streetlights dark on MG Road crossing",
                category="Electricity",
                priority="Medium",
                region="Itwara",
                taluka="Nanded",
                status="AI Auto-Dispatched",
                created_at=now - timedelta(hours=4),
                user_id=self.citizen.id,
            )
            db.add_all([g1, g2, p1, p2])
            db.commit()
            for obj in (g1, g2, p1, p2):
                db.refresh(obj)
            g1_code = f"GRV-{g1.id:06d}"
            g2_code = f"GRV-{g2.id:06d}"
            p1_code = f"GRV-{p1.id:06d}"
            p2_code = f"GRV-{p2.id:06d}"
            g1_id, g2_id = g1.id, g2.id

        with TestClient(app) as client:
            # Groupable list search
            list_res = client.get(
                "/api/hotspots/groupable-cases",
                params={"search": "Shivaji Nagar"},
                headers=self._auth(self.admin_token),
            )
            self.assertEqual(list_res.status_code, 200, list_res.text)
            found_ids = {row["grievance_id"] for row in list_res.json()}
            self.assertIn(g1_code, found_ids)
            self.assertIn(g2_code, found_ids)

            # Recurring cross-category water + drainage report (no AI call needed)
            rep_res = client.post(
                "/api/hotspots/group-report",
                headers=self._auth(self.admin_token),
                json={
                    "grievance_ids": [g1_code, g2_code],
                    "title": "Shivaji Nagar Society Road Pipeline Survey",
                    "use_ai": False,
                },
            )
            self.assertEqual(rep_res.status_code, 200, rep_res.text)
            rep = rep_res.json()
            self.assertTrue(rep["report_id"].startswith("RCR-"))
            self.assertEqual(rep["pattern_type"], "RECURRING_HOTSPOT")
            self.assertGreaterEqual(rep["date_span_days"], 55)
            self.assertIn("pipeline", rep["possible_root_cause"].lower())
            self.assertIn("Water Supply", rep["departments_to_involve"])
            self.assertIn("Drainage & Sanitation", rep["departments_to_involve"])
            self.assertEqual({c["grievance_id"] for c in rep["cited_cases"]}, {g1_code, g2_code})

            # Audit event persisted on every grouped complaint
            with SessionLocal() as db:
                ev_count = (
                    db.query(models.GrievanceEvent)
                    .filter(
                        models.GrievanceEvent.grievance_id.in_([g1_id, g2_id]),
                        models.GrievanceEvent.event_type == "HOTSPOT_ROOT_CAUSE_REPORT_CREATED",
                    )
                    .count()
                )
                self.assertEqual(ev_count, 2)

            # Same-day burst classified as SINGLE_INCIDENT_CLUSTER
            single_res = client.post(
                "/api/hotspots/group-report",
                headers=self._auth(self.admin_token),
                json={"grievance_ids": [p1_code, p2_code], "use_ai": False},
            )
            self.assertEqual(single_res.status_code, 200, single_res.text)
            self.assertEqual(single_res.json()["pattern_type"], "SINGLE_INCIDENT_CLUSTER")


if __name__ == "__main__":
    unittest.main()
