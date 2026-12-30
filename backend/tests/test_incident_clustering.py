"""End-to-end verification tests for 3-factor incident clustering, APIs, and status fan-out."""

from __future__ import annotations

import atexit
from datetime import datetime, timedelta
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

_TEMP_DIR = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
_TEST_DB_PATH = Path(_TEMP_DIR.name) / "lokvani_clustering_test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ.setdefault("JWT_SECRET", "test-only-lokvani-clustering-secret-key-at-least-32b")

from fastapi import BackgroundTasks, HTTPException  # noqa: E402
from sqlalchemy.orm import joinedload  # noqa: E402

from app.auth import utils as auth_utils  # noqa: E402
from app.core.resilience import reset_all_rate_limiters  # noqa: E402
from app.db import models, schemas as db_schemas  # noqa: E402
from app.db.connection import SessionLocal, engine, initialize_database  # noqa: E402
from app.routes import grievance as grievance_routes, incidents as incident_routes  # noqa: E402
from app.services import case_memory_service, incident_service  # noqa: E402
from app.services.authority_service import seed_default_authorities  # noqa: E402

atexit.register(engine.dispose)


class IncidentClusteringAndFanoutTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        initialize_database()
        with SessionLocal() as db:
            seed_default_authorities(db)
            cls.citizen_1 = models.User(
                name="Asha Patil",
                email="asha.cluster@example.test",
                password_hash=auth_utils.hash_password("CitizenPass#2026"),
                role=models.UserRole.user,
            )
            cls.citizen_2 = models.User(
                name="Ravi Kulkarni",
                email="ravi.cluster@example.test",
                password_hash=auth_utils.hash_password("CitizenPass#2026"),
                role=models.UserRole.user,
            )
            cls.citizen_outsider = models.User(
                name="Meera Joshi",
                email="meera.outsider@example.test",
                password_hash=auth_utils.hash_password("CitizenPass#2026"),
                role=models.UserRole.user,
            )
            cls.district_admin = models.User(
                name="Collector Officer",
                email="collector.cluster@nanded.gov.in",
                password_hash=auth_utils.hash_password("DistrictPass#2026"),
                role=models.UserRole.admin,
            )
            cls.water_admin = models.User(
                name="Water Engineer",
                email="water.cluster@nanded.gov.in",
                password_hash=auth_utils.hash_password("WaterPass#2026"),
                role=models.UserRole.admin,
            )
            db.add_all([cls.citizen_1, cls.citizen_2, cls.citizen_outsider, cls.district_admin, cls.water_admin])
            db.commit()
            for obj in (cls.citizen_1, cls.citizen_2, cls.citizen_outsider, cls.district_admin, cls.water_admin):
                db.refresh(obj)
            db.add_all(
                [
                    models.UserAuthority(user_id=cls.district_admin.id, authority_id="auth-district-collector"),
                    models.UserAuthority(user_id=cls.water_admin.id, authority_id="auth-water"),
                ]
            )
            db.commit()
            cls.c1_id = cls.citizen_1.id
            cls.c2_id = cls.citizen_2.id
            cls.c3_id = cls.citizen_outsider.id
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

    def test_haversine_distance_accuracy(self) -> None:
        self.assertAlmostEqual(
            incident_service.haversine_distance(19.1692, 77.3197, 19.1692, 77.3197),
            0.0,
            places=6,
        )
        # ~0.002 deg latitude is ~0.222 km (< 1.0 km)
        near_km = incident_service.haversine_distance(19.1692, 77.3197, 19.1712, 77.3197)
        self.assertGreater(near_km, 0.2)
        self.assertLess(near_km, 0.25)
        # ~0.02 deg latitude is ~2.22 km (> 1.0 km)
        far_km = incident_service.haversine_distance(19.1692, 77.3197, 19.1892, 77.3197)
        self.assertGreater(far_km, 2.0)

    def test_chromadb_incident_similarity_query_helper(self) -> None:
        mock_collection = MagicMock()
        mock_collection.count.return_value = 2
        mock_collection.query.return_value = {
            "ids": [["incident-7"]],
            "metadatas": [[{"root_incident_id": 7}]],
            "distances": [[0.11]],
        }
        with patch.object(case_memory_service, "_get_incident_collection", return_value=mock_collection):
            indexed = case_memory_service.index_incident(
                root_incident_id=7,
                incident_code="INC-0007",
                description="Drinking water pipeline burst near Vazirabad Chowk",
                category="Water Supply",
                region="Vazirabad",
                ward="Ward 5",
                status="OPEN",
            )
            self.assertTrue(indexed)
            scores = case_memory_service.query_incident_similarities(
                "Water pipeline burst near Vazirabad Chowk",
                [7],
            )
        self.assertAlmostEqual(scores[7], 0.89, places=4)
        mock_collection.query.assert_called_once()
        self.assertEqual(mock_collection.query.call_args.kwargs["where"], {"root_incident_id": {"$in": [7]}})

    def test_three_factor_clustering_boundaries_and_fanout(self) -> None:
        base_lat, base_lon = 19.1692, 77.3197
        with SessionLocal() as db:
            c1 = self._load_user(db, self.c1_id)
            c2 = self._load_user(db, self.c2_id)
            c3 = self._load_user(db, self.c3_id)
            water_admin = self._load_user(db, self.water_id)

            # 1. Citizen 1 submits initial report -> creates new RootIncident (is_grouped=False)
            first = grievance_routes.submit_grievance(
                payload=db_schemas.GrievanceCreate(
                    description="Drinking water pipeline burst near Vazirabad Chowk causing road flooding",
                    ward="Ward 5",
                    region="Vazirabad",
                    latitude=base_lat,
                    longitude=base_lon,
                    source="Web Portal",
                    language="en",
                ),
                background_tasks=BackgroundTasks(),
                db=db,
                current_user=c1,
            )
            self.assertEqual(first["grievance_id"], f"GRV-{first['id']:06d}")
            self.assertTrue(first["root_incident_id"].startswith("INC-"))
            self.assertFalse(first["is_grouped"])
            self.assertEqual(first["linked_reports_count"], 1)
            self.assertIsNone(first["match_metadata"])
            incident_id = first["root_incident_id"]
            work_order_id = first["incident_work_order_id"] or first["work_order_id"]
            self.assertIsNotNone(work_order_id)

            # 2. Citizen 2 submits similar report ~0.22km away within 72h -> grouped into same INC-XXXX!
            second = grievance_routes.submit_grievance(
                payload=db_schemas.GrievanceCreate(
                    description="Water pipeline burst near Vazirabad Chowk flooding street",
                    ward="Ward 5",
                    region="Vazirabad",
                    latitude=base_lat + 0.002,
                    longitude=base_lon,
                    source="Web Portal",
                    language="en",
                ),
                background_tasks=BackgroundTasks(),
                db=db,
                current_user=c2,
            )
            self.assertNotEqual(second["id"], first["id"])
            self.assertNotEqual(second["grievance_id"], first["grievance_id"])
            self.assertEqual(second["root_incident_id"], incident_id)
            self.assertTrue(second["is_grouped"])
            self.assertEqual(second["linked_reports_count"], 2)
            self.assertIsNotNone(second["match_metadata"])
            self.assertGreaterEqual(second["match_metadata"]["semantic_score"], 0.80)
            self.assertIsNotNone(second["match_metadata"]["distance_km"])
            self.assertLessEqual(second["match_metadata"]["distance_km"], 1.0)
            self.assertLess(second["match_metadata"]["hours_apart"], 1.0)

            # 3. Spatial gate boundary: identical text > 1.0km away (~2.22km) must spawn NEW incident
            far_report = grievance_routes.submit_grievance(
                payload=db_schemas.GrievanceCreate(
                    description="Drinking water pipeline burst near Vazirabad Chowk causing road flooding",
                    ward="Ward 5",
                    region="Vazirabad",
                    latitude=base_lat + 0.02,
                    longitude=base_lon,
                    source="Web Portal",
                    language="en",
                ),
                background_tasks=BackgroundTasks(),
                db=db,
                current_user=c2,
            )
            self.assertNotEqual(far_report["root_incident_id"], incident_id)
            self.assertFalse(far_report["is_grouped"])
            self.assertEqual(far_report["linked_reports_count"], 1)

            # 4. Semantic gate boundary: same GPS coordinate, unrelated issue (< 0.80) must NOT cluster
            unrelated = grievance_routes.submit_grievance(
                payload=db_schemas.GrievanceCreate(
                    description="Streetlights dark along railway flyover ramp causing traffic danger",
                    ward="Ward 5",
                    region="Vazirabad",
                    latitude=base_lat,
                    longitude=base_lon,
                    source="Web Portal",
                    language="en",
                ),
                background_tasks=BackgroundTasks(),
                db=db,
                current_user=c2,
            )
            self.assertNotEqual(unrelated["root_incident_id"], incident_id)
            self.assertFalse(unrelated["is_grouped"])

            # 5. GET /incidents/{root_incident_id}: Admin sees both tickets; non-member citizen blocked (404)
            detail = incident_routes.get_incident_detail(
                root_incident_id=incident_id,
                db=db,
                current_user=water_admin,
            )
            self.assertEqual(detail["root_incident_id"], incident_id)
            self.assertEqual(detail["linked_reports_count"], 2)
            self.assertEqual(detail["work_order"]["work_order_id"], work_order_id)
            self.assertEqual(
                [item["grievance_id"] for item in detail["linked_grievances"]],
                [first["grievance_id"], second["grievance_id"]],
            )
            # Numeric ID resolution works identically
            detail_by_num = incident_routes.get_incident_detail(
                root_incident_id=str(detail["numeric_id"]),
                db=db,
                current_user=water_admin,
            )
            self.assertEqual(detail_by_num["root_incident_id"], incident_id)

            # Non-member outsider citizen cannot access private incident reports (IDOR check)
            with self.assertRaises(HTTPException) as outsider_err:
                incident_routes.get_incident_detail(
                    root_incident_id=incident_id,
                    db=db,
                    current_user=c3,
                )
            self.assertEqual(outsider_err.exception.status_code, 404)

            # Member citizen sees own report text without leaking other citizen's description
            c1_incident_view = incident_routes.get_incident_detail(
                root_incident_id=incident_id,
                db=db,
                current_user=c1,
            )
            c2_row_for_c1 = next(
                row for row in c1_incident_view["linked_grievances"] if row["id"] == second["id"]
            )
            self.assertNotIn("Vazirabad Chowk flooding street", c2_row_for_c1["description"])

            # 6. Fan-out status update via RootIncident (OPEN -> IN_PROGRESS) and Work Order (-> RESOLVED)
            in_prog = incident_routes.update_incident_status(
                root_incident_id=incident_id,
                payload=db_schemas.IncidentStatusUpdate(
                    status="IN_PROGRESS",
                    resolution_note="Crew dispatched to clamp main valve",
                ),
                background_tasks=BackgroundTasks(),
                db=db,
                admin=water_admin,
            )
            self.assertEqual(in_prog["status"], "IN_PROGRESS")
            self.assertTrue(all(item["status"] == "In Progress" for item in in_prog["linked_grievances"]))

            district_admin = self._load_user(db, self.district_id)

            # Lower body (Water Supply) CANNOT resolve/close an incident cluster
            with self.assertRaises(HTTPException) as ctx:
                incident_routes.update_work_order_status(
                    work_order_id=work_order_id,
                    payload=db_schemas.IncidentStatusUpdate(
                        status="RESOLVED",
                        resolution_note="Lower body attempted self-resolution",
                    ),
                    background_tasks=BackgroundTasks(),
                    db=db,
                    admin=water_admin,
                )
            self.assertEqual(ctx.exception.status_code, 403)

            # Only District Authority may resolve/close the incident cluster
            resolved = incident_routes.update_work_order_status(
                work_order_id=work_order_id,
                payload=db_schemas.IncidentStatusUpdate(
                    status="RESOLVED",
                    resolution_note="Main drinking water pipe replaced and pressure restored",
                ),
                background_tasks=BackgroundTasks(),
                db=db,
                admin=district_admin,
            )
            self.assertEqual(resolved["status"], "RESOLVED")
            self.assertTrue(all(item["status"] == "Resolved" for item in resolved["linked_grievances"]))

            # Verify every linked grievance received individual notification/event history rows
            ev_1 = grievance_routes.get_grievance_events(grievance_id=first["id"], db=db, current_user=c1)
            ev_2 = grievance_routes.get_grievance_events(grievance_id=second["id"], db=db, current_user=c2)
            self.assertEqual([e["event_type"] for e in ev_1], [
                "INCIDENT_SPAWNED",
                "POLICY_VERSION_LABELLED",
                "INCIDENT_STATUS_PROPAGATED",
                "INCIDENT_STATUS_PROPAGATED",
            ])
            self.assertEqual([e["event_type"] for e in ev_2], [
                "DUPLICATE_LINKED",
                "POLICY_VERSION_LABELLED",
                "INCIDENT_STATUS_PROPAGATED",
                "INCIDENT_STATUS_PROPAGATED",
            ])
            self.assertEqual(ev_2[-1]["new_status"], "Resolved")

    def test_temporal_72h_gate_and_missing_gps_ward_fallback(self) -> None:
        now = datetime.utcnow()
        with SessionLocal() as db:
            # Test 1: Expired > 72h RootIncident must be rejected by temporal filter
            expired_g = models.Grievance(
                user_id=self.c1_id,
                description="Overflowing open stormwater drain near Taroda Naka bridge",
                category="Sanitation",
                priority="Medium",
                region="Ward 11",
                latitude="19.1700",
                longitude="77.3200",
                status="Pending",
                created_at=now - timedelta(hours=80),
            )
            db.add(expired_g)
            db.flush()
            expired_root = models.RootIncident(
                incident_code="INC-9001",
                root_grievance_id=expired_g.id,
                status="OPEN",
                linked_count=1,
                ward="Ward 11",
                latitude=19.1700,
                longitude=77.3200,
                created_at=now - timedelta(hours=80),
                updated_at=now - timedelta(hours=80),
            )
            db.add(expired_root)
            db.flush()
            expired_g.root_incident_id = expired_root.id
            db.add(models.IncidentMembership(
                root_incident_id=expired_root.id,
                grievance_id=expired_g.id,
                similarity_score=1.0,
                matched_factors=["root_report"],
            ))

            # Test 2: Missing GPS root incident in Ward 19 (within 72h) triggers ward fallback match
            ward_g = models.Grievance(
                user_id=self.c1_id,
                description="Blocked drainage line overflowing onto Cidco Colony road",
                category="Sanitation",
                priority="Medium",
                region="Ward 19",
                latitude=None,
                longitude=None,
                status="Pending",
                created_at=now - timedelta(hours=5),
            )
            db.add(ward_g)
            db.flush()
            db.add(
                models.GrievanceTriage(
                    grievance_id=ward_g.id,
                    tier="TYPE_2_AUTOMATED",
                    tier_label="Type 2 · Routine Civic Action",
                    title="Blocked drainage line overflowing",
                    assigned_authority_id="auth-sanitation",
                    confidence=0.9,
                    ai_reasoning="Sanitation route",
                    action_plan="Clean blocked drain",
                    ward="Ward 19",
                )
            )
            ward_root = models.RootIncident(
                incident_code="INC-9002",
                root_grievance_id=ward_g.id,
                status="OPEN",
                linked_count=1,
                ward="Ward 19",
                latitude=None,
                longitude=None,
                created_at=now - timedelta(hours=5),
                updated_at=now - timedelta(hours=5),
            )
            db.add(ward_root)
            db.flush()
            ward_g.root_incident_id = ward_root.id
            db.add(models.IncidentMembership(
                root_incident_id=ward_root.id,
                grievance_id=ward_g.id,
                similarity_score=1.0,
                matched_factors=["root_report"],
            ))
            db.commit()

            # Old (>72h) incident rejected even for identical text & GPS
            old_match = incident_service.find_duplicate_candidate(
                db,
                description="Overflowing open stormwater drain near Taroda Naka bridge",
                ward="Ward 11",
                latitude=19.1700,
                longitude=77.3200,
                now=now,
            )
            self.assertIsNone(old_match)

            # Missing GPS + same ward -> matches via ward_fallback with distance_km=None
            ward_match = incident_service.find_duplicate_candidate(
                db,
                description="Blocked drainage line overflowing onto Cidco Colony road",
                ward="Ward 19",
                latitude=None,
                longitude=None,
                now=now,
            )
            self.assertIsNotNone(ward_match)
            self.assertEqual(ward_match["root_incident"].id, ward_root.id)
            self.assertEqual(ward_match["geo_match_mode"], "ward_fallback")
            self.assertIsNone(ward_match["distance_km"])

            # Missing GPS + different ward -> rejected!
            other_ward_match = incident_service.find_duplicate_candidate(
                db,
                description="Blocked drainage line overflowing onto Cidco Colony road",
                ward="Ward 22",
                latitude=None,
                longitude=None,
                now=now,
            )
            self.assertIsNone(other_ward_match)

    def test_legacy_schema_auto_migration_on_initialize_database(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            legacy_db = Path(td) / "legacy.db"
            con = sqlite3.connect(legacy_db)
            con.execute("CREATE TABLE grievances (id INTEGER PRIMARY KEY, description TEXT NOT NULL, status VARCHAR(50) NOT NULL)")
            con.execute("CREATE TABLE root_incidents (id INTEGER PRIMARY KEY, root_grievance_id INTEGER NOT NULL UNIQUE, status VARCHAR(20) NOT NULL)")
            con.execute("CREATE TABLE incident_memberships (id INTEGER PRIMARY KEY, root_incident_id INTEGER NOT NULL, grievance_id INTEGER NOT NULL)")
            con.commit()
            con.close()

            from sqlalchemy import create_engine, inspect

            legacy_engine = create_engine(f"sqlite:///{legacy_db.as_posix()}")
            with patch("app.db.connection.engine", legacy_engine):
                initialize_database()
            insp = inspect(legacy_engine)
            self.assertIn("grievance_events", insp.get_table_names())
            self.assertIn("root_incident_id", {c["name"] for c in insp.get_columns("grievances")})
            self.assertIn("incident_code", {c["name"] for c in insp.get_columns("root_incidents")})
            self.assertIn("distance_km", {c["name"] for c in insp.get_columns("incident_memberships")})
            legacy_engine.dispose()

    def test_cross_script_marathi_and_coarse_ip_gps_grouping(self) -> None:
        now = datetime.utcnow()
        with SessionLocal() as db:
            c1 = self._load_user(db, self.c1_id)
            root_g = models.Grievance(
                user_id=c1.id,
                description="Dp road vr pipeline futli",
                category="Water Supply",
                priority="Medium",
                region="Nanded",
                latitude="20.7276",
                longitude="76.5660",
                status="AI Auto-Dispatched",
                created_at=now - timedelta(minutes=10),
            )
            db.add(root_g)
            db.flush()
            db.add(
                models.GrievanceTriage(
                    grievance_id=root_g.id,
                    tier="TYPE_2_AUTOMATED",
                    tier_label="Type 2 · Routine Civic Action",
                    title="DP road pipeline burst",
                    confidence=0.92,
                    ai_reasoning="Routine water pipeline leak.",
                    action_plan="Dispatch water crew.",
                    ward="Nanded",
                    assigned_authority_id="auth-water",
                )
            )
            root_inc = models.RootIncident(
                root_grievance_id=root_g.id,
                incident_code="INC-9099",
                status="IN_PROGRESS",
                category="Water Supply",
                ward="Nanded",
                latitude=20.7276,
                longitude=76.5660,
                linked_count=1,
                created_at=now - timedelta(minutes=10),
                updated_at=now - timedelta(minutes=10),
            )
            db.add(root_inc)
            db.commit()

            # Positive match: Devanagari Marathi report in Nanded matches Romanized report with coarse IP GPS
            matched = incident_service.find_duplicate_candidate(
                db,
                description="डीपी रोडवरील पाईपलाईन फुटली.",
                category="Water Supply",
                region="Nanded",
                ward="Nanded",
                latitude=19.1117,
                longitude=77.2950,
                now=now,
            )
            self.assertIsNotNone(matched)
            self.assertEqual(matched["root_incident"].incident_code, "INC-9099")
            self.assertEqual(matched["geo_match_mode"], "out_of_district_gps_fallback")
            self.assertIn("cross_script_phonetic_similarity", matched["factors"])
            self.assertGreaterEqual(matched["semantic_score"], 0.80)

            # Negative control: different street/issue with coarse IP GPS must NOT merge
            unrelated = incident_service.find_duplicate_candidate(
                db,
                description="स्टेशन रोडवर कचरा साचला आहे.",
                category="Water Supply",
                region="Nanded",
                ward="Nanded",
                latitude=19.1117,
                longitude=77.2950,
                now=now,
            )
            self.assertIsNone(unrelated)


if __name__ == "__main__":
    unittest.main(verbosity=2)
