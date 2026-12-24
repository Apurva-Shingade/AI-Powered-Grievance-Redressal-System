"""Verification tests for Proactive SLA Breach Prediction, Recurrence Detection, and Pre-Emptive Alerts."""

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
_TEST_DB_PATH = Path(_TEMP_DIR.name) / "lokvani_sla_test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ.setdefault("JWT_SECRET", "test-only-lokvani-sla-secret-key-at-least-32-bytes")

from fastapi import BackgroundTasks, HTTPException, Response  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy.orm import joinedload  # noqa: E402

from app.auth import utils as auth_utils  # noqa: E402
from app.core.resilience import reset_all_rate_limiters  # noqa: E402
from app.db import models  # noqa: E402
from app.db.connection import SessionLocal, engine, initialize_database  # noqa: E402
from app.main import app  # noqa: E402
from app.routes import grievance as grievance_routes, incidents as incident_routes, sla as sla_routes  # noqa: E402
from app.services import sla_predictor  # noqa: E402
from app.services.authority_service import seed_default_authorities  # noqa: E402

atexit.register(engine.dispose)


class ProactiveSlaPredictionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        initialize_database()
        with SessionLocal() as db:
            seed_default_authorities(db)
            cls.inserted_history = sla_predictor.seed_mock_grievance_history_if_empty(db)

            cls.citizen = models.User(
                name="Suresh Nair",
                email="suresh.sla@example.test",
                password_hash=auth_utils.hash_password("CitizenPass#2026"),
                role=models.UserRole.user,
            )
            cls.district_admin = models.User(
                name="District Officer",
                email="district.sla@nanded.gov.in",
                password_hash=auth_utils.hash_password("DistrictPass#2026"),
                role=models.UserRole.admin,
            )
            cls.water_admin = models.User(
                name="Water Officer",
                email="water.sla@nanded.gov.in",
                password_hash=auth_utils.hash_password("WaterPass#2026"),
                role=models.UserRole.admin,
            )
            cls.msedcl_admin = models.User(
                name="MSEDCL Officer",
                email="msedcl.sla@nanded.gov.in",
                password_hash=auth_utils.hash_password("MsedclPass#2026"),
                role=models.UserRole.admin,
            )
            db.add_all([cls.citizen, cls.district_admin, cls.water_admin, cls.msedcl_admin])
            db.commit()
            for obj in (cls.citizen, cls.district_admin, cls.water_admin, cls.msedcl_admin):
                db.refresh(obj)

            db.add_all(
                [
                    models.UserAuthority(user_id=cls.district_admin.id, authority_id="auth-district-collector"),
                    models.UserAuthority(user_id=cls.water_admin.id, authority_id="auth-water"),
                    models.UserAuthority(user_id=cls.msedcl_admin.id, authority_id="auth-msedcl"),
                ]
            )
            db.commit()

            cls.citizen_id = cls.citizen.id
            cls.district_id = cls.district_admin.id
            cls.water_id = cls.water_admin.id
            cls.msedcl_id = cls.msedcl_admin.id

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

    def _create_ticket(
        self,
        db,
        *,
        description: str,
        category: str,
        authority_id: str,
        ward: str,
        hours_ago: float,
        status: str = "AI Auto-Dispatched",
        resolved_hours: float | None = None,
        latitude: str | None = "19.1692",
        longitude: str | None = "77.3197",
    ) -> models.Grievance:
        created = datetime.utcnow() - timedelta(hours=hours_ago)
        g = models.Grievance(
            user_id=self.citizen_id,
            description=description,
            category=category,
            priority="Medium",
            region=ward,
            latitude=latitude,
            longitude=longitude,
            status=status,
            created_at=created,
        )
        db.add(g)
        db.flush()
        root = models.RootIncident(
            incident_code=f"INC-{8000 + g.id}",
            root_grievance_id=g.id,
            status="RESOLVED" if status == "Resolved" else "OPEN",
            linked_count=1,
            category=category,
            ward=ward,
            latitude=float(latitude) if latitude else None,
            longitude=float(longitude) if longitude else None,
            created_at=created,
            updated_at=created,
        )
        db.add(root)
        db.flush()
        g.root_incident_id = root.id
        db.add(
            models.IncidentMembership(
                root_incident_id=root.id,
                grievance_id=g.id,
                similarity_score=1.0,
                matched_factors=["root_report"],
            )
        )
        db.add(
            models.GrievanceTriage(
                grievance_id=g.id,
                tier="TYPE_2_AUTOMATED",
                tier_label="Type 2 · Routine Civic Action",
                title=description[:74],
                assigned_authority_id=authority_id,
                confidence=0.95,
                ai_reasoning="SLA test fixture",
                action_plan="Inspect site",
                ward=ward,
                sla_eta="24h Local Body SLA",
                sla_due_at=created + timedelta(hours=24),
                resolved_at=(created + timedelta(hours=resolved_hours)) if resolved_hours is not None else None,
            )
        )
        db.flush()
        return g

    def test_historical_baselines_and_sparse_department_fallback(self) -> None:
        self.assertGreater(self.inserted_history, 300)
        with SessionLocal() as db:
            # Second seed is strictly idempotent
            self.assertEqual(sla_predictor.seed_mock_grievance_history_if_empty(db), 0)
            baselines = sla_predictor.compute_historical_baselines(db)

            # Find a real (dept, category, ward) tuple from the 800-row dataset with >= 3 samples
            dense_key = next(
                (
                    key
                    for key, samples in baselines["by_tuple"].items()
                    if len(samples) >= 3 and "water" in key[0]
                ),
                None,
            )
            self.assertIsNotNone(dense_key)
            # Lookup using a representative history row for that exact tuple
            sample_row = (
                db.query(models.MockGrievanceHistory)
                .filter(models.MockGrievanceHistory.authority_id == "auth-water")
                .all()
            )
            matching_row = next(
                r
                for r in sample_row
                if sla_predictor._norm(r.department) == dense_key[0]
                and sla_predictor._norm(r.category) == dense_key[1]
                and sla_predictor._norm(r.ward) == dense_key[2]
            )
            exact_stats = sla_predictor._lookup_baseline(
                baselines,
                department=matching_row.department,
                category=matching_row.category,
                ward=matching_row.ward,
                fallback_sla_hours=18,
            )
            self.assertFalse(exact_stats["used_department_fallback"])
            self.assertGreaterEqual(exact_stats["sample_count"], 3)

            # Unseen sparse ward (< 3 samples): gracefully falls back to global department average
            sparse_stats = sla_predictor._lookup_baseline(
                baselines,
                department="Water Supply & Drainage Board",
                category="Water Supply & Drainage",
                ward="Ward 99 Sparse",
                fallback_sla_hours=18,
            )
            self.assertTrue(sparse_stats["used_department_fallback"])
            self.assertGreaterEqual(sparse_stats["sample_count"], 20)

    def test_risk_levels_recurrence_alert_dedup_and_audit(self) -> None:
        with SessionLocal() as db:
            # Isolate open grievances + controlled department history so SLA calculations are deterministic
            for g_obj in db.query(models.Grievance).all():
                g_obj.root_incident_id = None
            db.flush()
            db.query(models.MockGrievanceHistory).delete()
            db.query(models.EscalationAlert).delete()
            db.query(models.GrievanceEvent).delete()
            db.query(models.GrievanceAction).delete()
            db.query(models.IncidentMembership).delete()
            db.query(models.RootIncident).delete()
            db.query(models.GrievanceTriage).delete()
            db.query(models.Grievance).delete()
            now = datetime.utcnow()
            # Fast MSEDCL historical baseline (p85 ~13.9h < 24h SLA)
            for h in (8.0, 10.0, 12.0, 14.0):
                db.add(
                    models.MockGrievanceHistory(
                        authority_id="auth-msedcl",
                        department="MSEDCL Electrical & Streetlight Grid",
                        category="Streetlights & Grid Maintenance",
                        ward="Ward 5",
                        sla_hours=24,
                        resolution_hours=h,
                        breached=False,
                        resolved_at=now - timedelta(days=3),
                    )
                )
            # Slow Ward 4 Water historical baseline (p85 > 24h > 18h SLA -> predicted overrun)
            for h in (22.0, 26.0, 30.0):
                db.add(
                    models.MockGrievanceHistory(
                        authority_id="auth-water",
                        department="Water Supply & Drainage Board",
                        category="Water Supply & Drainage",
                        ward="Ward 4",
                        sla_hours=18,
                        resolution_hours=h,
                        breached=True,
                        resolved_at=now - timedelta(days=4),
                    )
                )
            # Additional department pairs so bottlenecks endpoint lists >= 4 (dept, category) pairs
            for dept_id, dept_name, cat_name, sla_h, res_h in (
                ("auth-pwd", "PWD Roads & Bridges Division", "Roads & Civil Patchwork", 36, 30.0),
                ("auth-sanitation", "Solid Waste & Sanitation Wing", "Sanitation & Solid Waste", 18, 24.0),
            ):
                db.add(
                    models.MockGrievanceHistory(
                        authority_id=dept_id,
                        department=dept_name,
                        category=cat_name,
                        ward="Ward 11",
                        sla_hours=sla_h,
                        resolution_hours=res_h,
                        breached=res_h > sla_h,
                        resolved_at=now - timedelta(days=5),
                    )
                )
            db.commit()

            # Fast baseline department (MSEDCL sla=24h, historical p85 ~13.9h < 24h)
            g_low = self._create_ticket(
                db,
                description="Single streetlight flickering near Railway Gate 1",
                category="Streetlights & Grid Maintenance",
                authority_id="auth-msedcl",
                ward="Ward 5",
                hours_ago=5.0,  # ~20.8% -> LOW
                latitude="19.1100",
                longitude="77.2100",
            )
            g_med = self._create_ticket(
                db,
                description="Streetlight pole 12 dark on Ring Road",
                category="Streetlights & Grid Maintenance",
                authority_id="auth-msedcl",
                ward="Ward 9",
                hours_ago=14.4,  # 60.0% -> MEDIUM
                latitude="19.1200",
                longitude="77.2200",
            )
            g_high = self._create_ticket(
                db,
                description="Feeder box timing off near Bus Stand",
                category="Streetlights & Grid Maintenance",
                authority_id="auth-msedcl",
                ward="Ward 10",
                hours_ago=19.2,  # 80.0% -> HIGH (SLA_PRE_BREACH)
                latitude="19.1300",
                longitude="77.2300",
            )
            g_breached = self._create_ticket(
                db,
                description="Feeder transformer breaker down near MIDC Gate",
                category="Streetlights & Grid Maintenance",
                authority_id="auth-msedcl",
                ward="Ward 12",
                hours_ago=27.0,  # 112.5% -> BREACHED (CRITICAL SLA_PRE_BREACH)
                latitude="19.1400",
                longitude="77.2400",
            )

            # High predicted overrun BEFORE 75% elapsed + Chronic Recurrence (>=3 in Ward 4 in 30d)
            g_water_closed_1 = self._create_ticket(
                db,
                description="Water main leak 1 in Ward 4",
                category="Water Supply & Drainage",
                authority_id="auth-water",
                ward="Ward 4",
                hours_ago=120.0,
                status="Resolved",
                resolved_hours=20.0,
                latitude="19.1690",
                longitude="77.3190",
            )
            g_water_closed_2 = self._create_ticket(
                db,
                description="Water main leak 2 in Ward 4",
                category="Water Supply & Drainage",
                authority_id="auth-water",
                ward="Ward 4",
                hours_ago=72.0,
                status="Resolved",
                resolved_hours=24.0,
                latitude="19.1695",
                longitude="77.3195",
            )
            g_water_early = self._create_ticket(
                db,
                description="Water main valve bursting again in Ward 4",
                category="Water Supply & Drainage",
                authority_id="auth-water",
                ward="Ward 4",
                hours_ago=3.0,  # Only 16.7% elapsed, but Ward 4 p85 > 18h -> HIGH (PREDICTED_OVERRUN + CHRONIC_RECURRENCE)
                latitude="19.1698",
                longitude="77.3198",
            )
            # An older (>30d) resolved ticket elsewhere shouldn't falsely inflate unrelated Ward 5
            _old = self._create_ticket(
                db,
                description="Old water issue 45 days ago",
                category="Water Supply & Drainage",
                authority_id="auth-water",
                ward="Ward 20",
                hours_ago=45 * 24.0,
                status="Resolved",
                resolved_hours=10.0,
                latitude="19.2500",
                longitude="77.4000",
            )
            db.commit()
            _ = (g_water_closed_1, g_water_closed_2, _old)

            district = self._load_user(db, self.district_id)
            water_admin = self._load_user(db, self.water_id)
            msedcl_admin = self._load_user(db, self.msedcl_id)

            # 1. Run live evaluation sweep -> creates alerts cleanly
            eval_1 = sla_routes.run_sla_evaluation(db=db, admin=district)
            self.assertEqual(eval_1["scanned_count"], 5)
            self.assertEqual(eval_1["breached_count"], 1)
            self.assertEqual(eval_1["high_risk_count"], 2)  # g_high + g_water_early (predicted overrun)
            self.assertEqual(eval_1["medium_risk_count"], 1)
            self.assertEqual(eval_1["low_risk_count"], 1)
            self.assertEqual(eval_1["recurring_count"], 1)
            # Alerts: g_high (SLA_PRE_BREACH), g_breached (SLA_PRE_BREACH), g_water_early (PREDICTED_OVERRUN + CHRONIC_RECURRENCE)
            self.assertGreaterEqual(eval_1["alerts_created"], 4)

            # 2. Second sweep must NOT duplicate unacknowledged alerts
            eval_2 = sla_routes.run_sla_evaluation(db=db, admin=district)
            self.assertEqual(eval_2["alerts_created"], 0)

            # 3. GET /api/sla/at-risk ranks BREACHED -> HIGH -> MEDIUM and excludes LOW by default
            at_risk = sla_routes.list_at_risk_grievances(
                response=Response(), include_low=False, limit=100, db=db, admin=district
            )
            self.assertEqual([r["risk_level"] for r in at_risk], ["BREACHED", "HIGH", "HIGH", "MEDIUM"])
            by_id = {r["grievance_db_id"]: r for r in at_risk}
            self.assertNotIn(g_low.id, by_id)
            self.assertTrue(by_id[g_water_early.id]["is_recurring"])
            self.assertEqual(by_id[g_water_early.id]["recurrence_count"], 3)
            self.assertGreater(by_id[g_water_early.id]["predicted_overrun_hours"], 0.0)
            self.assertIn("Ward 4", by_id[g_water_early.id]["recurrence_reason"])

            # Verify RootIncident endpoint also exposes recurrence metadata cleanly
            inc_detail = incident_routes.get_incident_detail(
                root_incident_id=by_id[g_water_early.id]["root_incident_id"],
                db=db,
                current_user=water_admin,
            )
            self.assertTrue(inc_detail["is_recurring"])
            self.assertEqual(inc_detail["recurrence_count"], 3)

            # 4. GET /api/sla/alerts filters by department and severity
            water_alerts = sla_routes.list_escalation_alerts(
                response=Response(),
                department="Water",
                severity=None,
                alert_type=None,
                include_acknowledged=False,
                limit=100,
                db=db,
                admin=district,
            )
            self.assertGreaterEqual(len(water_alerts), 2)
            self.assertTrue(all("Water" in a["department"] for a in water_alerts))

            # Cross-authority IDOR check: MSEDCL admin cannot acknowledge Water alert
            with self.assertRaises(HTTPException) as idor_err:
                sla_routes.acknowledge_alert(alert_id=water_alerts[0]["id"], db=db, admin=msedcl_admin)
            self.assertEqual(idor_err.exception.status_code, 404)

            # Water admin acknowledges their alert -> writes append-only GrievanceEvent & GrievanceAction
            ack = sla_routes.acknowledge_alert(alert_id=water_alerts[0]["id"], db=db, admin=water_admin)
            self.assertEqual(ack["acknowledged_by"], water_admin.email)
            self.assertIsNotNone(ack["acknowledged_at"])
            events = grievance_routes.get_grievance_events(
                grievance_id=g_water_early.id, db=db, current_user=water_admin
            )
            self.assertTrue(any(ev["event_type"] == "ESCALATION_ALERT_ACKNOWLEDGED" for ev in events))
            actions = grievance_routes.get_grievance_actions(
                grievance_id=g_water_early.id, db=db, current_user=water_admin
            )
            self.assertTrue(any(act.action == "ESCALATION_ALERT_ACKNOWLEDGED" for act in actions))

            # 5. GET /api/sla/bottlenecks returns KPIs, highest-breach pairs, chronic wards & Prophet surges
            bottlenecks = sla_routes.get_sla_bottlenecks(db=db, admin=district)
            self.assertGreaterEqual(len(bottlenecks["department_category_metrics"]), 4)
            self.assertEqual(bottlenecks["kpis"]["at_risk_count"], 4)
            self.assertTrue(any(w["ward"] == "Ward 4" and w["is_chronic"] for w in bottlenecks["top_recurring_wards"]))

    def test_http_api_sla_endpoints_and_rbac(self) -> None:
        with SessionLocal() as db:
            citizen = self._load_user(db, self.citizen_id)
            district = self._load_user(db, self.district_id)
            citizen_tok = auth_utils.create_access_token({"sub": citizen.email, "role": "user"})
            admin_tok = auth_utils.create_access_token({"sub": district.email, "role": "admin"})

        with TestClient(app) as client:
            # Citizen cannot access /api/sla/* (403)
            c_res = client.get("/api/sla/at-risk", headers={"Authorization": f"Bearer {citizen_tok}"})
            self.assertEqual(c_res.status_code, 403)

            # Admin endpoints succeed with 200 and security headers
            ev_res = client.post("/api/sla/evaluate", headers={"Authorization": f"Bearer {admin_tok}"})
            self.assertEqual(ev_res.status_code, 200, ev_res.text)
            self.assertIn("alerts_created", ev_res.json())

            risk_res = client.get("/api/sla/at-risk", headers={"Authorization": f"Bearer {admin_tok}"})
            self.assertEqual(risk_res.status_code, 200, risk_res.text)
            self.assertIsInstance(risk_res.json(), list)

            alerts_res = client.get("/api/sla/alerts", headers={"Authorization": f"Bearer {admin_tok}"})
            self.assertEqual(alerts_res.status_code, 200, alerts_res.text)

            bottle_res = client.get("/api/sla/bottlenecks", headers={"Authorization": f"Bearer {admin_tok}"})
            self.assertEqual(bottle_res.status_code, 200, bottle_res.text)
            self.assertIn("kpis", bottle_res.json())


if __name__ == "__main__":
    unittest.main(verbosity=2)
