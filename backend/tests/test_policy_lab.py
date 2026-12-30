"""Tests for HackFusion 4.0 Live Policy Update Lab (V2..V4 CSV snapshots, invalid_V3, 24k cases, evidence & escalation)."""

from __future__ import annotations

import atexit
from datetime import datetime, timedelta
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
_TEST_DB_PATH = Path(_TEMP_DIR.name) / "lokvani_policy_lab_test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ.setdefault("JWT_SECRET", "test-only-lokvani-policy-lab-secret-32b")

from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402
import io  # noqa: E402

from app import config  # noqa: E402
from app.auth import utils as auth_utils  # noqa: E402
from app.core.resilience import reset_all_rate_limiters  # noqa: E402
from app.db import models  # noqa: E402
from app.db.connection import SessionLocal, engine, initialize_database  # noqa: E402
from app.main import app  # noqa: E402
from app.services import field_verification  # noqa: E402
from app.services.authority_service import seed_default_authorities  # noqa: E402
from app.services.live_policy_lab import advance_case_escalation, run_escalation_sweep  # noqa: E402
from app.services.live_policy_manager import seed_policy_catalog_if_empty  # noqa: E402
from scripts.verify_policy_cases import verify_invalid_v3_files, verify_snapshot_cases  # noqa: E402

atexit.register(engine.dispose)


def _sample_jpeg_bytes() -> bytes:
    img = Image.new("RGB", (200, 150), (42, 46, 54))
    draw = ImageDraw.Draw(img)
    draw.rectangle([15, 20, 185, 130], fill=(90, 95, 105), outline=(240, 240, 240), width=3)
    draw.line([0, 75, 200, 75], fill=(250, 200, 40), width=4)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=90)
    return buf.getvalue()


class LivePolicyLabTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        initialize_database()
        with SessionLocal() as db:
            seed_default_authorities(db)
            seed_policy_catalog_if_empty(db)
            # Seed 3 sentinel history rows ensuring Lab activations never delete/overwrite mock_grievance_history
            for i in range(1, 4):
                db.add(
                    models.MockGrievanceHistory(
                        grievance_id=f"HIST-SENTINEL-{i:03d}",
                        category_id="C001",
                        category="Roads and Infrastructure",
                        department_id="D001",
                        department="Public Works Department",
                        ward="Nanded",
                        sla_hours=120,
                        resolution_hours=48.0,
                        breached=False,
                    )
                )

            cls.citizen = models.User(
                name="Meena Shinde",
                email="meena.lab@example.test",
                password_hash=auth_utils.hash_password("CitizenLab#2026"),
                role=models.UserRole.user,
            )
            cls.district_admin = models.User(
                name="District Collector",
                email="collector.lab@nanded.gov.in",
                password_hash=auth_utils.hash_password("DistrictLab#2026"),
                role=models.UserRole.admin,
            )
            db.add_all([cls.citizen, cls.district_admin])
            db.flush()
            db.add(
                models.UserAuthority(
                    user_id=cls.district_admin.id,
                    authority_id="auth-district-collector",
                )
            )
            db.commit()
            for u in (cls.citizen, cls.district_admin):
                db.refresh(u)

            cls.citizen_token = auth_utils.create_access_token(
                {"sub": cls.citizen.email, "role": "user", "uid": cls.citizen.id}
            )
            cls.district_token = auth_utils.create_access_token(
                {"sub": cls.district_admin.email, "role": "admin", "uid": cls.district_admin.id}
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

    def test_01_v2_snapshot_activation_local_rules_and_c001_nanded(self) -> None:
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            # Create open C001 Nanded pothole case + open C001 Hadgaon case + closed C001 case under V1
            r_nanded = client.post(
                "/grievances",
                headers=self._headers(self.citizen_token),
                json={
                    "description": "Large pothole on Nanded main station road.",
                    "ward": "Nanded",
                    "taluka": "Nanded",
                    "category_id": "C001",
                    "latitude": 19.1628,
                    "longitude": 77.3112,
                    "language": "en",
                    "source": "Web Portal",
                },
            )
            self.assertEqual(r_nanded.status_code, 201, r_nanded.text)
            c001_nanded = r_nanded.json()
            self.assertEqual(c001_nanded["department_id"], "D001")
            self.assertIsNotNone(c001_nanded["work_order_id"])

            r_hadgaon = client.post(
                "/grievances",
                headers=self._headers(self.citizen_token),
                json={
                    "description": "Deep road pothole near Hadgaon bus stand.",
                    "ward": "Hadgaon",
                    "taluka": "Hadgaon",
                    "category_id": "C001",
                    "latitude": 19.4900,
                    "longitude": 77.6600,
                    "language": "en",
                    "source": "Web Portal",
                },
            )
            self.assertEqual(r_hadgaon.status_code, 201, r_hadgaon.text)
            c001_hadgaon = r_hadgaon.json()

            # Activate official V2 snapshot (4 CSVs)
            v2_res = client.post(
                "/api/policy/lab/activate/V2",
                headers=self._headers(self.district_token),
            )
            self.assertEqual(v2_res.status_code, 200, v2_res.text)
            v2_body = v2_res.json()
            self.assertEqual(v2_body["status"], "APPLIED")
            self.assertEqual(v2_body["version_tag"], "V2")
            self.assertEqual(v2_body["departments_count"], 28)
            self.assertEqual(v2_body["categories_count"], 40)
            self.assertEqual(v2_body["local_rules_count"], 160)
            self.assertEqual(v2_body["fields_count"], 4)

            # Verify C001 Nanded re-evaluated -> Road Inspection Cell (D021), 4d SLA, landmark missing, same WO
            n_now = client.get(f"/grievance/{c001_nanded['id']}", headers=self._headers(self.citizen_token)).json()
            self.assertEqual(n_now["grievance_id"], c001_nanded["grievance_id"])
            self.assertEqual(n_now["work_order_id"], c001_nanded["work_order_id"])
            self.assertEqual(n_now["department_id"], "D021")
            self.assertEqual(n_now["assigned_authority_id"], "auth-dept-d021")
            self.assertEqual(n_now["policy_version_applied"], 2)
            self.assertEqual(n_now["original_created_at"], c001_nanded["original_created_at"])
            self.assertNotEqual(n_now["sla_deadline"], c001_nanded["sla_deadline"])
            self.assertEqual(n_now["current_sla_deadline"], n_now["sla_deadline"])
            self.assertEqual([f["name"] for f in n_now["missing_fields_json"]], ["landmark"])

            # Verify C001 Hadgaon local rule -> D001, 3d SLA, require_review=True
            h_now = client.get(f"/grievance/{c001_hadgaon['id']}", headers=self._headers(self.citizen_token)).json()
            self.assertEqual(h_now["department_id"], "D001")
            self.assertEqual(h_now["assigned_authority_id"], "auth-pwd")
            self.assertTrue(h_now["human_review_required"])
            self.assertIn("Public Works Department - Duty Officer", h_now["assigned_officer_name"])

            self.state["nanded_c001_id"] = c001_nanded["id"]
            self.state["nanded_c001_wo"] = c001_nanded["work_order_id"]

    def test_02_invalid_v3_files_rejected_atomically_leaving_v2_active(self) -> None:
        v3_dir = config.POLICY_UPDATES_DIR / "V3"
        inv_dir = config.POLICY_UPDATES_DIR / "invalid_V3"
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            expected_errors = {
                "duplicate_id.csv": ("row 51", "Duplicate category_id"),
                "unknown_department.csv": ("row 8", "D999"),
                "unknown_field.csv": ("row 7", "floor_number"),
                "unsafe_closure.csv": ("row 17", "auto_resolution_allowed=True"),
            }
            for bad_name, (row_marker, cause_marker) in expected_errors.items():
                res = client.post(
                    "/api/policy/lab/upload",
                    headers=self._headers(self.district_token),
                    data={"version_tag": "V3"},
                    files={
                        "department_directory": ("department_directory.csv", (v3_dir / "department_directory.csv").read_bytes(), "text/csv"),
                        "grievance_category_master": ("grievance_category_master.csv", (inv_dir / bad_name).read_bytes(), "text/csv"),
                        "local_rules": ("local_rules.csv", (v3_dir / "local_rules.csv").read_bytes(), "text/csv"),
                        "fields": ("fields.csv", (v3_dir / "fields.csv").read_bytes(), "text/csv"),
                    },
                )
                self.assertEqual(res.status_code, 400, f"Expected 400 for {bad_name}, got {res.text}")
                detail = res.json()["detail"]
                self.assertIn(row_marker, detail)
                self.assertIn(cause_marker, detail)

            active_now = client.get("/api/policy/active").json()
            self.assertEqual(active_now["version_tag"], "V2")
            self.assertEqual(len(active_now["rules"]), 40)
            hist = client.get("/api/policy/history", headers=self._headers(self.district_token)).json()
            rejected = [row for row in hist if row["status"] == "REJECTED"]
            self.assertGreaterEqual(len(rejected), 4)

    def test_03_valid_v3_idempotent_reapply_and_evidence_mode_rules(self) -> None:
        vision_ok = {
            "available": True,
            "visual_change_summary": "Advisory: Repair visible.",
            "scene_consistent": True,
            "repair_visible": True,
            "image_unclear_or_obstructed": False,
            "clarity_note": "",
        }
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            patch.object(field_verification, "_compare_with_gemini_vision", return_value=vision_ok),
            TestClient(app) as client,
        ):
            v3_res = client.post("/api/policy/lab/activate/V3", headers=self._headers(self.district_token))
            self.assertEqual(v3_res.status_code, 200, v3_res.text)
            self.assertEqual(v3_res.json()["categories_count"], 50)
            self.assertEqual(v3_res.json()["local_rules_count"], 200)

            # Idempotent re-apply creates 0 duplicate work orders / cases
            nanded_id = int(self.state["nanded_c001_id"])  # type: ignore[arg-type]
            events_before = client.get(f"/grievance/{nanded_id}/events", headers=self._headers(self.citizen_token)).json()
            reapply = client.post("/api/policy/lab/activate/V3", headers=self._headers(self.district_token))
            self.assertEqual(reapply.status_code, 200)
            self.assertEqual(reapply.json()["status"], "ALREADY_APPLIED")
            self.assertTrue(reapply.json()["idempotent_skip"])
            events_after = client.get(f"/grievance/{nanded_id}/events", headers=self._headers(self.citizen_token)).json()
            self.assertEqual(len(events_after), len(events_before))

            # C001 has evidence_mode=before_after: uploading after_photo without before_photo -> NEEDS_MORE_EVIDENCE
            verify_no_before = client.post(
                f"/api/grievances/{nanded_id}/verify-repair",
                headers=self._headers(self.district_token),
                files={"after_photo": ("after.jpg", _sample_jpeg_bytes(), "image/jpeg")},
            )
            self.assertEqual(verify_no_before.status_code, 201, verify_no_before.text)
            self.assertEqual(verify_no_before.json()["verdict"], "NEEDS_MORE_EVIDENCE")
            self.assertTrue(
                any("before_after" in sig for sig in verify_no_before.json()["uncertain_signals_json"])
            )

            # C004 has evidence_mode=officer_note: closing without note fails with 400
            r_c004 = client.post(
                "/grievances",
                headers=self._headers(self.citizen_token),
                json={
                    "description": "Irregular morning water supply in Nanded lane 3.",
                    "ward": "Nanded",
                    "taluka": "Nanded",
                    "category_id": "C004",
                    "custom_fields": {"impact": "district", "affected_sites": 280},
                    "latitude": 19.1628,
                    "longitude": 77.3112,
                    "language": "en",
                    "source": "Web Portal",
                },
            )
            self.assertEqual(r_c004.status_code, 201, r_c004.text)
            c004_id = r_c004.json()["id"]
            self.state["c004_id"] = c004_id

            bad_close = client.put(
                f"/grievance/{c004_id}/status",
                headers=self._headers(self.district_token),
                json={"status": "Resolved"},
            )
            self.assertEqual(bad_close.status_code, 400)
            self.assertIn("officer_note", bad_close.json()["detail"])

            # Create C002 footpath ticket under V3 with affected_sites=280 (valid in 1..500, will exceed V4 1..100)
            r_c002 = client.post(
                "/grievances",
                headers=self._headers(self.citizen_token),
                json={
                    "description": "Damaged footpath slabs across Nanded commercial street.",
                    "ward": "Nanded",
                    "taluka": "Nanded",
                    "category_id": "C002",
                    "custom_fields": {"affected_sites": 280, "access_blocked": False},
                    "latitude": 19.1635,
                    "longitude": 77.3125,
                    "language": "en",
                    "source": "Web Portal",
                },
            )
            self.assertEqual(r_c002.status_code, 201, r_c002.text)
            self.state["c002_id"] = r_c002.json()["id"]

    def test_04_v4_narrowed_ranges_protected_masking_and_single_trigger_escalations(self) -> None:
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            v4_res = client.post("/api/policy/lab/activate/V4", headers=self._headers(self.district_token))
            self.assertEqual(v4_res.status_code, 200, v4_res.text)
            v4_body = v4_res.json()
            self.assertEqual(v4_body["categories_count"], 60)
            self.assertEqual(v4_body["local_rules_count"], 240)
            self.assertEqual(v4_body["fields_count"], 8)

            # Open C002 ticket had affected_sites=280 (valid in V3 1..500, out of V4 1..100 range!) -> flagged invalid without erasing data
            c002_id = int(self.state["c002_id"])  # type: ignore[arg-type]
            c002_now = client.get(f"/grievance/{c002_id}", headers=self._headers(self.citizen_token)).json()
            self.assertEqual(c002_now["custom_fields_json"]["affected_sites"], 280)
            self.assertEqual(c002_now["invalid_fields_json"][0]["name"], "affected_sites")

            # Submitting out-of-range integer on supplement fails cleanly; submitting 42 + days_seen clears both
            bad_supp = client.patch(
                f"/api/grievances/{c002_id}/supplement",
                headers=self._headers(self.citizen_token),
                json={"custom_fields": {"affected_sites": 150}},
            )
            self.assertEqual(bad_supp.status_code, 400)
            ok_supp = client.patch(
                f"/api/grievances/{c002_id}/supplement",
                headers=self._headers(self.citizen_token),
                json={"custom_fields": {"affected_sites": 42, "days_seen": 10}},
            )
            self.assertEqual(ok_supp.status_code, 200, ok_supp.text)
            self.assertEqual(ok_supp.json()["invalid_fields_json"], [])

            # Protected category C017 masks identity and forces human review
            r_prot = client.post(
                "/grievances",
                headers=self._headers(self.citizen_token),
                json={
                    "description": "Women safety harassment concern near Nanded bus depot.",
                    "ward": "Nanded",
                    "taluka": "Nanded",
                    "category_id": "C017",
                    "latitude": 19.1600,
                    "longitude": 77.3100,
                    "language": "en",
                    "source": "Web Portal",
                },
            )
            self.assertEqual(r_prot.status_code, 201, r_prot.text)
            prot = r_prot.json()
            self.assertTrue(prot["identity_protected"])
            self.assertTrue(prot["human_review_required"])
            actions = client.get(f"/grievance/{prot['id']}/actions", headers=self._headers(self.citizen_token)).json()
            submitted_act = next(a for a in actions if a["action"] == "GRIEVANCE_SUBMITTED")
            self.assertEqual(submitted_act["actor"], "PROTECTED_CITIZEN")
            self.assertTrue(all("meena.lab@example.test" not in str(a) for a in actions))

            traces = client.get("/api/observability/traces", params={"limit": 50}).json()["traces"]
            prot_trace = next(t for t in traces if t["grievance_id"] == prot["grievance_id"])
            self.assertNotIn("meena.lab@example.test", prot_trace["redacted_summary"])
            self.assertNotIn("Meena Shinde", prot_trace["redacted_summary"])

            # Single-trigger escalation progression: 0 -> 1 (12h) -> 2 (6h) -> overdue_flagged without resetting created_at
            nanded_id = int(self.state["nanded_c001_id"])  # type: ignore[arg-type]
            with SessionLocal() as db:
                row = db.query(models.Grievance).filter(models.Grievance.id == nanded_id).first()
                assert row is not None
                orig_created = row.created_at
                orig_sla = row.sla_deadline
                row.escalation_hours = "12|6"
                row.sla_deadline = datetime.utcnow() - timedelta(hours=2)
                db.commit()

                s1 = run_escalation_sweep(db)
                self.assertGreaterEqual(s1["advanced_count"], 1)
                db.refresh(row)
                self.assertEqual(row.policy_escalation_level, 1)
                self.assertEqual(row.created_at, orig_created)
                self.assertIsNotNone(row.escalation_timer_due_at)

                # Re-running before timer expires does not advance again
                s_noop = run_escalation_sweep(db)
                self.assertEqual(s_noop["advanced_count"], 0)

                # Expire Supervisor timer -> advance once to Senior Level 2
                row.escalation_timer_due_at = datetime.utcnow() - timedelta(minutes=5)
                db.commit()
                advance_case_escalation(db, row, reason="MISSED_DEADLINE", actor="SYSTEM")
                db.commit()
                db.refresh(row)
                self.assertEqual(row.policy_escalation_level, 2)

                # Expire Senior timer -> flags once for human intervention
                row.escalation_timer_due_at = datetime.utcnow() - timedelta(minutes=5)
                db.commit()
                out_flag = advance_case_escalation(db, row, reason="MISSED_DEADLINE", actor="SYSTEM")
                self.assertTrue(out_flag["overdue_flagged"])
                db.commit()
                db.refresh(row)
                self.assertTrue(row.overdue_flagged)
                self.assertTrue(row.human_review_required)
                self.assertEqual(row.created_at, orig_created)
                self.assertNotEqual(orig_sla, None)

                # Repeat trigger on Level 2 does not double-fire
                out_dup = advance_case_escalation(db, row, reason="MISSED_DEADLINE", actor="SYSTEM")
                self.assertFalse(out_dup["overdue_flagged"])

                # Sentinel history rows remained 100% intact
                self.assertEqual(db.query(models.MockGrievanceHistory).count(), 3)

    def test_05_c001_preview_endpoint_and_all_24000_policy_cases(self) -> None:
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            prev = client.get("/api/policy/lab/c001-preview", params={"taluka": "Nanded"})
            self.assertEqual(prev.status_code, 200, prev.text)
            body = prev.json()
            self.assertEqual(body["active_version_tag"], "V4")
            tags = [s["version_tag"] for s in body["snapshots"]]
            self.assertEqual(tags, ["V1", "V2", "V3", "V4"])
            by_tag = {s["version_tag"]: s for s in body["snapshots"]}
            self.assertEqual(by_tag["V2"]["department_id"], "D021")
            self.assertEqual(by_tag["V3"]["evidence_mode"], "before_after")
            self.assertEqual(by_tag["V4"]["escalation_hours"], "12|6")
            self.assertEqual(by_tag["V4"]["required_fields"], ["landmark", "access_blocked", "days_seen"])

        # Evaluate ALL 24,000 policy_cases rows across V2..V4 + invalid_V3 rejections
        v2_stats = verify_snapshot_cases("V2")
        v3_stats = verify_snapshot_cases("V3")
        v4_stats = verify_snapshot_cases("V4")
        self.assertEqual(v2_stats["total_evaluated"], 8000)
        self.assertEqual(v3_stats["total_evaluated"], 8000)
        self.assertEqual(v4_stats["total_evaluated"], 8000)
        self.assertEqual(len(verify_invalid_v3_files()), 4)

    def test_06_v1_baseline_reset_and_invalid_v3_button_endpoint(self) -> None:
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            # 1-click invalid_V3 endpoint returns exact row & keeps V4 active
            inv_res = client.post(
                "/api/policy/lab/test-invalid-v3",
                headers=self._headers(self.district_token),
                params={"fixture": "unsafe_closure.csv"},
            )
            self.assertEqual(inv_res.status_code, 400, inv_res.text)
            self.assertIn("row 17", inv_res.json()["detail"])
            self.assertEqual(client.get("/api/policy/active").json()["version_tag"], "V4")

            # V1 Baseline button restores V1 while keeping history & allowing clean V2 replay
            v1_res = client.post(
                "/api/policy/lab/activate/V1",
                headers=self._headers(self.district_token),
            )
            self.assertEqual(v1_res.status_code, 200, v1_res.text)
            self.assertEqual(v1_res.json()["status"], "APPLIED")
            self.assertEqual(v1_res.json()["version_tag"], "V1")
            self.assertEqual(client.get("/api/policy/active").json()["version_tag"], "V1")

            # Re-clicking V1 Baseline is idempotent
            v1_idem = client.post(
                "/api/policy/lab/activate/V1",
                headers=self._headers(self.district_token),
            )
            self.assertEqual(v1_idem.status_code, 200)
            self.assertTrue(v1_idem.json()["idempotent_skip"])

            # Re-activating V2 after returning to V1 works cleanly
            v2_again = client.post(
                "/api/policy/lab/activate/V2",
                headers=self._headers(self.district_token),
            )
            self.assertEqual(v2_again.status_code, 200, v2_again.text)
            self.assertEqual(v2_again.json()["status"], "APPLIED")
            self.assertEqual(v2_again.json()["version_tag"], "V2")

    def test_07_agent_auto_labels_complaints_v1_v2_v3_v4_from_csvs(self) -> None:
        from app.services.live_policy_lab import classify_complaint_policy_version

        # Reset active version to V1 to prove agent distinguishes V1/V2/V3/V4 from CSVs directly
        cases = [
            ("Large pothole on main road near bus stand", "V1", "C001"),
            ("Broken bridge railing near river crossing", "V2", "C031"),
            ("Missing manhole cover on crowded market lane", "V3", "C043"),
            ("Water meter leak flooding front yard in Nanded", "V4", "C052"),
            ("Pension interruption for senior citizen beneficiary", "V4", "C059"),
        ]
        for text, expected_label, expected_cid in cases:
            result = classify_complaint_policy_version(text, active_version=1)
            self.assertEqual(result["policy_version_label"], expected_label, (text, result))
            self.assertEqual(result["matched_category_id"], expected_cid, (text, result))

        # Schema field origin lifts label cleanly even on generic complaint text
        f_res = classify_complaint_policy_version(
            "Road pothole near station",
            custom_fields={"days_seen": 12},
            active_version=1,
        )
        self.assertEqual(f_res["policy_version_label"], "V4")
        self.assertEqual(f_res["policy_version_source"], "schema_field_match")

        # End-to-end submission persists POLICY_VERSION_LABELLED event and exposes label in response
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            client.post("/api/policy/lab/activate/V1", headers=self._headers(self.district_token))
            sub = client.post(
                "/grievances",
                headers=self._headers(self.citizen_token),
                json={
                    "description": "Missing manhole cover on crowded market lane in Nanded",
                    "ward": "Vazirabad",
                    "region": "Vazirabad",
                    "latitude": 19.1680,
                    "longitude": 77.3180,
                    "source": "Web Portal",
                    "language": "en",
                },
            )
            self.assertEqual(sub.status_code, 201, sub.text)
            ticket = sub.json()
            self.assertEqual(ticket["policy_version_label"], "V3")
            self.assertEqual(ticket["matched_policy_category_id"], "C043")
            self.assertIn("V3", ticket["policy_version_reason"])
            self.assertTrue(
                any(ev["event_type"] == "POLICY_VERSION_LABELLED" for ev in ticket["events"])
            )

    def test_08_v1_v2_v3_v4_intake_routing_and_v3_to_v4_correction(self) -> None:
        from app.services.live_policy_lab import classify_complaint_policy_version

        # Pure rule matrix check
        r_v1 = classify_complaint_policy_version("Large potholes on main road near market", active_version=1)
        self.assertEqual(r_v1["policy_version_label"], "V1")

        r_v2 = classify_complaint_policy_version(
            "Large potholes on main road near market",
            landmark="Near Gandhi Chowk water tank",
            active_version=1,
        )
        self.assertEqual(r_v2["policy_version_label"], "V2")
        self.assertEqual(r_v2["policy_version_subreason"], "LANDMARK_VERIFIED")

        r_v3_dup = classify_complaint_policy_version(
            "Large potholes on main road near market",
            is_duplicate=True,
            active_version=1,
        )
        self.assertEqual(r_v3_dup["policy_version_label"], "V3")
        self.assertEqual(r_v3_dup["policy_version_subreason"], "DUPLICATE")

        r_v3_mid = classify_complaint_policy_version(
            "Large potholes on main road near market",
            missing_id=True,
            active_version=1,
        )
        self.assertEqual(r_v3_mid["policy_version_label"], "V3")
        self.assertEqual(r_v3_mid["policy_version_subreason"], "MISSING_ID")

        r_v3_inv = classify_complaint_policy_version(
            "blah blah nonsense random text",
            is_invalid=True,
            active_version=1,
        )
        self.assertEqual(r_v3_inv["policy_version_label"], "V3")
        self.assertEqual(r_v3_inv["policy_version_subreason"], "INVALID_COMPLAINT")

        r_v4 = classify_complaint_policy_version(
            "Large potholes on main road near market",
            corrected_from_v3=True,
            sla_overdue=True,
            active_version=1,
        )
        self.assertEqual(r_v4["policy_version_label"], "V4")
        self.assertEqual(r_v4["policy_version_subreason"], "CORRECTED_AFTER_REJECTION_AND_SLA")

        # End-to-end invalid V3 -> corrected & transferred to V4 under same GRV ID
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            client.post("/api/policy/lab/activate/V1", headers=self._headers(self.district_token))
            bad = client.post(
                "/grievances",
                headers=self._headers(self.citizen_token),
                json={
                    "description": "blah blah nonsense random text with nothing useful",
                    "ward": "Nanded",
                    "region": "Nanded",
                    "latitude": 19.1605,
                    "longitude": 77.3105,
                    "source": "Web Portal",
                    "language": "en",
                },
            )
            self.assertEqual(bad.status_code, 201, bad.text)
            bad_ticket = bad.json()
            self.assertEqual(bad_ticket["policy_version_label"], "V3")
            self.assertEqual(bad_ticket["policy_version_subreason"], "INVALID_COMPLAINT")

            # Correcting still with gibberish is rejected (400)
            still_bad = client.patch(
                f"/api/grievances/{bad_ticket['id']}/correct-to-v4",
                headers=self._headers(self.citizen_token),
                json={"description": "asdf qwert 12345"},
            )
            self.assertEqual(still_bad.status_code, 400)

            # Correcting with real civic issue + landmark + C001 promotes same ID to V4!
            promoted = client.patch(
                f"/api/grievances/{bad_ticket['id']}/correct-to-v4",
                headers=self._headers(self.citizen_token),
                json={
                    "description": "Deep potholes on station road outside main gate causing bike falls",
                    "landmark": "Near Nanded Railway Station Gate",
                    "category_id": "C001",
                    "correction_note": "Resubmitted with exact landmark and pothole details",
                },
            )
            self.assertEqual(promoted.status_code, 200, promoted.text)
            v4_ticket = promoted.json()
            self.assertEqual(v4_ticket["id"], bad_ticket["id"])
            self.assertEqual(v4_ticket["policy_version_label"], "V4")
            self.assertEqual(v4_ticket["policy_version_applied"], 4)
            self.assertEqual(v4_ticket["category_id"], "C001")
            self.assertEqual(v4_ticket["status"], "ASSIGNED")
            self.assertTrue(
                any(ev["event_type"] == "CORRECTED_V3_TO_V4" for ev in v4_ticket["events"])
            )

    def test_09_invalid_v3_copy_harness_and_batch_comparator(self) -> None:
        from scripts.verify_policy_cases import build_cross_version_comparator

        downloads_dir = Path(r"C:\Users\apurv\Downloads\HackFusion_Policy_Updates")
        source_dir = downloads_dir if downloads_dir.is_dir() else config.POLICY_UPDATES_DIR

        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            # Reset cleanly to V1, activate V2, then run the full copy-swap harness (4 invalid -> V3 -> V4)
            self.assertEqual(
                client.post("/api/policy/lab/activate/V1", headers=self._headers(self.district_token)).status_code,
                200,
            )
            self.assertEqual(
                client.post("/api/policy/lab/activate/V2", headers=self._headers(self.district_token)).status_code,
                200,
            )
            harness_res = client.post(
                "/api/policy/lab/run-harness",
                params={"activate_valid_sequence": "true"},
                headers=self._headers(self.district_token),
            )
            self.assertEqual(harness_res.status_code, 200, harness_res.text)
            h_body = harness_res.json()
            self.assertEqual(h_body["active_version_before"], "V2")
            self.assertEqual(h_body["active_version_after_invalid_tests"], "V2")
            self.assertTrue(h_body["active_version_preserved"])
            self.assertTrue(h_body["all_invalid_rejected"])
            self.assertEqual(h_body["final_active_version"], "V4")
            self.assertTrue(h_body["supplied_folders_unmodified"])
            self.assertEqual(len(h_body["invalid_tests"]), 4)
            self.assertEqual(
                [t["row_number"] for t in h_body["invalid_tests"]],
                [51, 8, 7, 17],
            )
            self.assertTrue(all(t["active_version_after"] == "V2" for t in h_body["invalid_tests"]))
            self.assertEqual([s["version_tag"] for s in h_body["sequence_steps"]], ["V3", "V4"])

            # Verify live_open_case is surfaced in C001 preview
            preview = client.get("/api/policy/lab/c001-preview", params={"taluka": "Nanded"})
            self.assertEqual(preview.status_code, 200)
            p_body = preview.json()
            self.assertIsNotNone(p_body.get("live_open_case"))
            self.assertTrue(p_body["live_open_case"]["case_id"].startswith("GRV-"))
            self.assertIn("deadline", p_body["live_open_case"])
            self.assertIn("owner", p_body["live_open_case"])

        # Verify batch NEW vs OPEN breakdown and cross-version comparator directly against supplied directory
        v4_stats = verify_snapshot_cases("V4", base_dir=source_dir)
        self.assertIn("by_state", v4_stats)
        self.assertEqual(v4_stats["by_state"]["NEW"]["total"], 6660)
        self.assertEqual(v4_stats["by_state"]["OPEN"]["total"], 1340)

        comp = build_cross_version_comparator(
            category_id="C001",
            taluka="Nanded",
            base_dir=source_dir,
        )
        self.assertEqual([row["version_tag"] for row in comp["timeline"]], ["V1", "V2", "V3", "V4"])
        diff_map = {d["transition"]: d["changed_fields"] for d in comp["diffs"]}
        self.assertIn("department_id", diff_map["V1->V2"])
        self.assertIn("due_date", diff_map["V1->V2"])
        self.assertIn("evidence_mode", diff_map["V2->V3"])
        self.assertIn("escalation_hours", diff_map["V3->V4"])

    def test_10_batch_compare_and_surge_forecast_endpoints(self) -> None:
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            batch_res = client.get("/api/policy/lab/batch-compare", params={"demo_date": "2026-12-29"})
            self.assertEqual(batch_res.status_code, 200, batch_res.text)
            b_body = batch_res.json()
            self.assertEqual(b_body["demo_date"], "2026-12-29")
            self.assertEqual(b_body["llm_calls_made"], 0)
            self.assertEqual(b_body["db_writes_made"], 0)
            self.assertEqual(b_body["invalid_v3_rejected_count"], 4)
            self.assertEqual([v["version_tag"] for v in b_body["versions"]], ["V2", "V3", "V4"])
            for v in b_body["versions"]:
                self.assertEqual(v["total_evaluated"], 8000)
                self.assertIn("NEW", v["by_state"])
                self.assertIn("OPEN", v["by_state"])

            bad_date = client.get("/api/policy/lab/batch-compare", params={"demo_date": "not-a-date"})
            self.assertEqual(bad_date.status_code, 400)

            surge_res = client.get("/api/policy/lab/surge-forecast", params={"days_ahead": 7})
            self.assertEqual(surge_res.status_code, 200, surge_res.text)
            s_body = surge_res.json()
            self.assertIn(s_body["engine"], {"prophet", "seasonal_fallback"})
            self.assertEqual(len(s_body["daily_forecast"]), 7)
            self.assertIn("taluka_sla_risks", s_body)
            self.assertIn("department_sla_risks", s_body)
            # Ensure zero citizen PII leaked
            raw_json = str(s_body)
            self.assertNotIn("meena.lab@example.test", raw_json)
            self.assertNotIn("Meena Shinde", raw_json)

    def test_11_manual_landmark_v1_v2_and_lab_stage_transitions(self) -> None:
        from app.services.live_policy_lab import classify_complaint_policy_version

        # No manual landmark -> V1 baseline
        v1_info = classify_complaint_policy_version(
            "Large potholes on main road near market.",
            active_version=1,
            landmark=None,
        )
        self.assertEqual(v1_info["policy_version_label"], "V1")

        # Placeholder GPS string -> still V1 (never auto-landmark)
        v1_placeholder = classify_complaint_policy_version(
            "Large potholes on main road near market.",
            active_version=1,
            landmark="Pinned location (19.1600, 77.3100)",
        )
        self.assertEqual(v1_placeholder["policy_version_label"], "V1")

        # Real manual landmark -> V2
        v2_info = classify_complaint_policy_version(
            "Large potholes on main road near market.",
            active_version=1,
            landmark="Near Gandhi Chowk water tank",
        )
        self.assertEqual(v2_info["policy_version_label"], "V2")

        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            # Seed a clean V1 ticket inside the test DB directly
            with SessionLocal() as db:
                g = models.Grievance(
                    description="Test manual landmark stage lifecycle complaint",
                    category="Water Supply",
                    priority="Medium",
                    region="Nanded",
                    status="AI Auto-Dispatched",
                    user_id=self.citizen.id,
                    policy_version_applied=1,
                )
                db.add(g)
                db.flush()
                db.add(
                    models.GrievanceAction(
                        grievance_id=g.id,
                        actor="AI_SYSTEM",
                        action="POLICY_VERSION_LABELLED",
                        details={
                            "policy_version_label": "V1",
                            "policy_version_reason": "Valid baseline complaint without manual landmark.",
                        },
                    )
                )
                db.commit()
                gid = g.id

            # Lab queue lists V1 case
            q_res = client.get(
                "/api/policy/lab/cases",
                params={"stage": "V1"},
                headers=self._headers(self.district_token),
            )
            self.assertEqual(q_res.status_code, 200, q_res.text)
            q_body = q_res.json()
            self.assertGreaterEqual(q_body["counts_by_stage"]["V1"], 1)
            self.assertTrue(any(c["id"] == gid for c in q_body["cases"]))

            # Disallow jumping V1 -> V4 directly
            bad_jump = client.post(
                f"/api/policy/lab/cases/{gid}/transition",
                headers=self._headers(self.district_token),
                json={"target_stage": "V4", "reason": "Invalid direct skip"},
            )
            self.assertEqual(bad_jump.status_code, 409)

            # V1 -> V2 -> V3 -> INVALID_V3 -> V2 -> V3 -> V4
            for target in ("V2", "V3", "INVALID_V3", "V2", "V3", "V4"):
                tr = client.post(
                    f"/api/policy/lab/cases/{gid}/transition",
                    headers=self._headers(self.district_token),
                    json={"target_stage": target, "reason": f"Test transition to {target}"},
                )
                self.assertEqual(tr.status_code, 200, tr.text)
                self.assertEqual(tr.json()["new_stage"], target)

            # Observability traces expose policy_version_label ("V4")
            traces_res = client.get("/api/observability/traces", params={"limit": 100})
            self.assertEqual(traces_res.status_code, 200, traces_res.text)
            code = f"GRV-{gid:06d}"
            found = next(
                (t for t in traces_res.json()["traces"] if t["grievance_id"] == code),
                None,
            )
            self.assertIsNotNone(found)
            self.assertEqual(found["policy_version_label"], "V4")


if __name__ == "__main__":
    unittest.main()
