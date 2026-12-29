"""Focused Extension 06 smoke tests: spatiotemporal deduplication, recurrence cycles, cross-category links, reviews & idempotency."""

from __future__ import annotations

import atexit
from datetime import datetime, timedelta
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

_TMP_DIR = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
_TEST_DB_PATH = Path(_TMP_DIR.name) / "lokvani_ext06_smoke.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ["CHROMA_PERSIST_PATH"] = (Path(_TMP_DIR.name) / "chroma").as_posix()
os.environ.setdefault("JWT_SECRET", "test-only-lokvani-ext06-secret-key-32b")

from app.auth import utils as auth_utils  # noqa: E402
from app.core.resilience import reset_all_rate_limiters  # noqa: E402
from app.db import models  # noqa: E402
from app.db.connection import SessionLocal, engine, initialize_database  # noqa: E402
from app.main import app  # noqa: E402
from app.services.authority_service import seed_default_authorities  # noqa: E402
from app.services.hotspot_analyzer import get_hotspots_analysis  # noqa: E402

atexit.register(engine.dispose)


class Extension06HotspotSmokeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        initialize_database()
        with SessionLocal() as db:
            seed_default_authorities(db)
            cls.citizen = models.User(
                name="Priya More",
                email="priya.more@example.test",
                password_hash=auth_utils.hash_password("CitizenPass#2026"),
                role=models.UserRole.user,
            )
            cls.officer = models.User(
                name="District Reviewer",
                email="officer.ext06@nanded.gov.in",
                password_hash=auth_utils.hash_password("OfficerPass#2026"),
                role=models.UserRole.admin,
            )
            db.add_all([cls.citizen, cls.officer])
            db.commit()
            db.refresh(cls.citizen)
            db.refresh(cls.officer)

            db.add(
                models.UserAuthority(
                    user_id=cls.officer.id,
                    authority_id="auth-district-collector",
                )
            )
            db.commit()
            cls.citizen_id = int(cls.citizen.id)
            cls.officer_id = int(cls.officer.id)

            cls.admin_token = auth_utils.create_access_token(
                {"sub": cls.officer.email, "user_id": cls.officer_id, "role": "admin"}
            )

    @classmethod
    def tearDownClass(cls) -> None:
        engine.dispose()
        try:
            _TMP_DIR.cleanup()
        except OSError:
            pass

    def setUp(self) -> None:
        reset_all_rate_limiters()

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.admin_token}"}

    def _create_case(
        self,
        db,
        *,
        desc: str,
        category: str,
        locality: str,
        lat: float,
        lng: float,
        created_at: datetime,
        resolved_at: datetime | None = None,
    ) -> models.Grievance:
        g = models.Grievance(
            description=desc,
            category=category,
            priority="High",
            region=locality,
            latitude=str(lat),
            longitude=str(lng),
            status="Resolved" if resolved_at else "In Progress",
            created_at=created_at,
            user_id=self.citizen_id,
        )
        db.add(g)
        db.flush()
        db.add(
            models.GrievanceTriage(
                grievance_id=g.id,
                tier="TYPE_2_AUTOMATED",
                tier_label="Type 2 · Routine Civic Action",
                title=desc[:70],
                assigned_authority_id="auth-water" if "water" in category.lower() else "auth-pwd",
                confidence=0.93,
                ai_reasoning="Seeded case for hotspot test.",
                action_plan="Inspect site.",
                ward=locality,
                resolved_at=resolved_at,
            )
        )
        return g

    def test_01_four_reports_within_48h_collapse_to_one_single_incident_cluster(self) -> None:
        now = datetime.utcnow()
        with SessionLocal() as db:
            for idx in range(4):
                self._create_case(
                    db,
                    desc=f"Valve leak burst report #{idx+1} in Vazirabad Lane 7",
                    category="Water Supply",
                    locality="Vazirabad Lane 7 Burst",
                    lat=19.1695,
                    lng=77.3201,
                    created_at=now - timedelta(hours=40 - idx * 8),
                    resolved_at=None,
                )
            db.commit()

            analysis = get_hotspots_analysis(db, include_history=False, min_gap_days=14)
            self.assertEqual(
                [h for h in analysis["recurring_hotspots"] if h["locality"] == "Vazirabad Lane 7 Burst"],
                [],
            )
            cluster = next(
                (h for h in analysis["single_incident_clusters"] if h["locality"] == "Vazirabad Lane 7 Burst"),
                None,
            )
            self.assertIsNotNone(cluster)
            self.assertEqual(cluster["pattern_type"], "SINGLE_INCIDENT_CLUSTER")
            self.assertEqual(cluster["distinct_incidents_count"], 1)
            self.assertEqual(cluster["total_reports_count"], 4)

    def test_02_three_post_repair_incidents_trigger_recurring_hotspot_and_review_decisions(self) -> None:
        now = datetime.utcnow()
        with SessionLocal() as db:
            created_ids: list[str] = []
            for idx, (sub_d, res_d) in enumerate([(120, 115), (70, 65), (20, None)]):
                g = self._create_case(
                    db,
                    desc=f"Water supply line fault cycle #{idx+1} in Ganesh Nagar",
                    category="Water Supply & Drainage",
                    locality="Ganesh Nagar Tank",
                    lat=19.1742,
                    lng=77.3291,
                    created_at=now - timedelta(days=sub_d),
                    resolved_at=(now - timedelta(days=res_d)) if res_d is not None else None,
                )
                created_ids.append(f"GRV-{g.id:06d}")
            db.commit()

        inspector = inspect(engine)
        self.assertIn("hotspot_reviews", inspector.get_table_names())

        with TestClient(app) as client:
            res = client.get(
                "/api/hotspots/analysis?include_history=false&min_gap_days=14&min_incidents=2&radius_km=1.0",
                headers=self._headers(),
            )
            self.assertEqual(res.status_code, 200, res.text)
            body = res.json()
            self.assertIn("methodology_note", body)
            target = next(
                (h for h in body["recurring_hotspots"] if h["locality"] == "Ganesh Nagar Tank"),
                None,
            )
            self.assertIsNotNone(target)
            self.assertEqual(target["distinct_incidents_count"], 3)
            self.assertTrue(bool(target["uncertainty_note"].strip()))
            self.assertEqual([c["grievance_id"] for c in target["cited_cases"]], created_ids)
            self.assertIsNotNone(target["cited_cases"][1]["gap_since_last_fix_days"])
            self.assertGreaterEqual(target["cited_cases"][1]["gap_since_last_fix_days"], 14)

            # Dismiss as false positive and verify include_dismissed behavior
            dismiss_res = client.post(
                f"/api/hotspots/{target['hotspot_id']}/review",
                json={
                    "decision": "DISMISSED_FALSE_POSITIVE",
                    "officer_note": "Confirmed separate tanker schedule notices.",
                },
                headers=self._headers(),
            )
            self.assertEqual(dismiss_res.status_code, 200, dismiss_res.text)
            self.assertEqual(dismiss_res.json()["decision"], "DISMISSED_FALSE_POSITIVE")
            self.assertEqual(dismiss_res.json()["event_type"], "HOTSPOT_DISMISSED")

            hidden_res = client.get(
                "/api/hotspots/analysis?include_history=false&include_dismissed=false",
                headers=self._headers(),
            ).json()
            self.assertFalse(
                any(h["hotspot_id"] == target["hotspot_id"] for h in hidden_res["recurring_hotspots"])
            )

            shown_res = client.get(
                "/api/hotspots/analysis?include_history=false&include_dismissed=true",
                headers=self._headers(),
            ).json()
            dismissed_item = next(
                (h for h in shown_res["recurring_hotspots"] if h["hotspot_id"] == target["hotspot_id"]),
                None,
            )
            self.assertIsNotNone(dismissed_item)
            self.assertEqual(dismissed_item["review_status"], "DISMISSED_FALSE_POSITIVE")

    def test_03_cross_category_water_and_road_group_into_one_recurring_hotspot(self) -> None:
        now = datetime.utcnow()
        with SessionLocal() as db:
            self._create_case(
                db,
                desc="Underground water supply leak at Peer Burhan Corner",
                category="Water Supply",
                locality="Peer Burhan Corner",
                lat=19.1588,
                lng=77.3162,
                created_at=now - timedelta(days=140),
                resolved_at=now - timedelta(days=136),
            )
            self._create_case(
                db,
                desc="Pothole sinkage and road surface washout at Peer Burhan Corner",
                category="Roads",
                locality="Peer Burhan Corner",
                lat=19.1588,
                lng=77.3162,
                created_at=now - timedelta(days=80),
                resolved_at=now - timedelta(days=75),
            )
            self._create_case(
                db,
                desc="Follow-up pipeline leak along sunken tarmac at Peer Burhan Corner",
                category="Water Supply",
                locality="Peer Burhan Corner",
                lat=19.1588,
                lng=77.3162,
                created_at=now - timedelta(days=25),
                resolved_at=None,
            )
            db.commit()

            analysis = get_hotspots_analysis(db, include_history=False, min_gap_days=14)
            target = next(
                (h for h in analysis["recurring_hotspots"] if h["locality"] == "Peer Burhan Corner"),
                None,
            )
            self.assertIsNotNone(target)
            self.assertEqual(target["distinct_incidents_count"], 3)
            self.assertIn("Water Supply", target["categories_involved"])
            self.assertIn("Roads", target["categories_involved"])
            self.assertTrue(bool(target["possible_root_cause"].strip()))
            self.assertEqual(target["confidence_level"], "HIGH")

    def test_04_seed_demo_twice_creates_zero_duplicates(self) -> None:
        with TestClient(app) as client:
            with SessionLocal() as db:
                before_count = db.query(models.Grievance).count()

            r1 = client.post(
                "/api/hotspots/seed-demo",
                json={"client_request_id": "judge-seed-req-001"},
                headers=self._headers(),
            )
            self.assertEqual(r1.status_code, 200, r1.text)
            first = r1.json()
            self.assertTrue(first["seeded_pattern_a"])
            self.assertTrue(first["seeded_pattern_b"])
            self.assertEqual(len(first["created_grievance_ids"]), 7)

            with SessionLocal() as db:
                after_first = db.query(models.Grievance).count()
                self.assertEqual(after_first, before_count + 7)

            r2 = client.post(
                "/api/hotspots/seed-demo",
                json={"client_request_id": "judge-seed-req-002"},
                headers=self._headers(),
            )
            self.assertEqual(r2.status_code, 200, r2.text)
            second = r2.json()
            self.assertFalse(second["seeded_pattern_a"])
            self.assertFalse(second["seeded_pattern_b"])
            self.assertEqual(second["created_grievance_ids"], [])

            with SessionLocal() as db:
                after_second = db.query(models.Grievance).count()
                self.assertEqual(after_second, after_first)


if __name__ == "__main__":
    unittest.main()
