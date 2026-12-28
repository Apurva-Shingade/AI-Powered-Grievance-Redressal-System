"""Verification tests for Public Observability API, PII redaction, Langfuse public trace hooks, and KPI stats."""

from __future__ import annotations

import atexit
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
_TEST_DB_PATH = Path(_TEMP_DIR.name) / "lokvani_observability_test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ.setdefault("JWT_SECRET", "test-only-lokvani-observability-secret-key-32b")

from fastapi.testclient import TestClient  # noqa: E402

from app.auth import utils as auth_utils  # noqa: E402
from app.core.resilience import reset_all_rate_limiters  # noqa: E402
from app.db import models  # noqa: E402
from app.db.connection import SessionLocal, engine, initialize_database  # noqa: E402
from app.main import app  # noqa: E402
from app.services import agent_tools, case_memory_service, observability_service  # noqa: E402
from app.services.authority_service import seed_default_authorities  # noqa: E402

atexit.register(engine.dispose)


class _FakeObservation:
    def __init__(self, calls: list[str]) -> None:
        self._calls = calls

    def __enter__(self):
        self._calls.append("enter")
        return self

    def __exit__(self, *_args):
        self._calls.append("exit")
        return False


class _FakeLangfuseClientWithPublic:
    def __init__(self) -> None:
        self.calls: list[str] = []

    def start_as_current_observation(self, **_kwargs):
        self.calls.append("start")
        return _FakeObservation(self.calls)

    def set_current_trace_as_public(self) -> None:
        self.calls.append("set_current_trace_as_public")

    def get_trace_url(self, *, trace_id: str) -> str:
        return f"https://cloud.langfuse.com/project/demo/traces/{trace_id}"


class _FakeLangfuseLegacyClient:
    def __init__(self) -> None:
        self.calls: list[str] = []

    def start_as_current_observation(self, **_kwargs):
        self.calls.append("start")
        return _FakeObservation(self.calls)

    def get_trace_url(self, *, trace_id: str) -> str:
        return f"https://cloud.langfuse.com/project/demo/traces/{trace_id}"


class PublicObservabilityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        initialize_database()
        with SessionLocal() as db:
            seed_default_authorities(db)
            agent_tools.seed_department_assignees_if_empty(db)
            cls.citizen = models.User(
                name="Priya Deshmukh",
                email="priya.obs@example.test",
                password_hash=auth_utils.hash_password("CitizenObs#2026"),
                role=models.UserRole.user,
            )
            db.add(cls.citizen)
            db.commit()
            db.refresh(cls.citizen)
            cls.citizen_id = cls.citizen.id
            cls.citizen_email = cls.citizen.email
            cls.citizen_token = auth_utils.create_access_token(
                {"sub": cls.citizen_email, "role": "user", "uid": cls.citizen_id}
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

    def test_01_empty_public_endpoints_no_auth_and_guards_preserved(self) -> None:
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            res_traces = client.get("/api/observability/traces")
            self.assertEqual(res_traces.status_code, 200)
            self.assertIn("no-store", res_traces.headers.get("cache-control", ""))
            payload = res_traces.json()
            self.assertEqual(payload["traces"], [])
            self.assertEqual(payload["total"], 0)

            res_stats = client.get("/api/observability/stats")
            self.assertEqual(res_stats.status_code, 200)
            stats = res_stats.json()
            self.assertEqual(stats["total_traces"], 0)
            self.assertEqual(stats["avg_latency_ms"], 0.0)
            self.assertEqual(stats["success_rate_pct"], 0.0)
            self.assertEqual(
                stats["by_policy_tier"],
                {
                    "TIER_1_SENSITIVE": 0,
                    "TIER_2_ROUTINE": 0,
                    "TIER_3_CLARIFICATION": 0,
                },
            )

            # Protected endpoints must remain auth-gated.
            self.assertEqual(client.get("/grievance/all").status_code, 401)
            self.assertEqual(client.get("/api/actions/logs").status_code, 401)
            self.assertEqual(client.get("/api/sla/at-risk").status_code, 401)

    def test_02_langfuse_public_trace_marking_and_legacy_fallback(self) -> None:
        fake_client = _FakeLangfuseClientWithPublic()
        with (
            patch.dict(os.environ, {"LANGFUSE_MAKE_TRACES_PUBLIC": "true"}),
            patch.object(observability_service, "_get_client", return_value=fake_client),
        ):
            with observability_service.observe_policy(
                operation="grievance.policy_gate",
                seed="public-trace-seed-1",
                category="Water Supply",
                tier="TYPE_2_AUTOMATED",
            ) as meta:
                self.assertIsNotNone(meta["trace_id"])
                self.assertTrue(meta["is_public"])
                self.assertIn(meta["trace_id"], meta["trace_url"])
        self.assertIn("set_current_trace_as_public", fake_client.calls)

        legacy_client = _FakeLangfuseLegacyClient()
        with (
            patch.dict(os.environ, {"LANGFUSE_MAKE_TRACES_PUBLIC": "true"}),
            patch.object(observability_service, "_get_client", return_value=legacy_client),
        ):
            with observability_service.observe_policy(
                operation="grievance.policy_gate",
                seed="legacy-trace-seed-2",
            ) as legacy_meta:
                self.assertIsNotNone(legacy_meta["trace_id"])
                self.assertFalse(legacy_meta["is_public"])
                self.assertIn(legacy_meta["trace_id"], legacy_meta["trace_url"])

    def test_03_pipeline_trace_capture_pii_redaction_filters_and_stats(self) -> None:
        fake_client = _FakeLangfuseClientWithPublic()
        citizen_headers = {"Authorization": f"Bearer {self.citizen_token}"}

        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
            patch.dict(
                os.environ,
                {
                    "LANGFUSE_PUBLIC_KEY": "pk-lf-test",
                    "LANGFUSE_SECRET_KEY": "sk-lf-test",
                    "LANGFUSE_MAKE_TRACES_PUBLIC": "true",
                },
            ),
            patch.object(observability_service, "_get_client", return_value=fake_client),
        ):
            # 1. Tier 2 routine complaint containing PII in raw description (must never leak)
            r_t2 = client.post(
                "/grievance/submit",
                headers=citizen_headers,
                json={
                    "description": (
                        "Major drinking water pipeline leakage near Vazirabad Main Chowk reported by "
                        "Priya Deshmukh (priya.obs@example.test, +91-98765-43210)."
                    ),
                    "normalized_description": "Major drinking water pipeline leakage near Vazirabad Main Chowk in Ward 4.",
                    "ward": "Ward 4",
                    "region": "Ward 4, Vazirabad",
                    "latitude": 19.1610,
                    "longitude": 77.3110,
                },
            )
            self.assertEqual(r_t2.status_code, 201, r_t2.text)

            # 2. Duplicate Tier 2 complaint within 72h & 1.0km -> DUPLICATE_LINKED
            r_dup = client.post(
                "/grievance/submit",
                headers=citizen_headers,
                json={
                    "description": "Major drinking water pipeline leakage near Vazirabad Main Chowk in Ward 4 today.",
                    "normalized_description": "Major drinking water pipeline leakage near Vazirabad Main Chowk in Ward 4.",
                    "ward": "Ward 4",
                    "region": "Ward 4, Vazirabad",
                    "latitude": 19.1612,
                    "longitude": 77.3111,
                },
            )
            self.assertEqual(r_dup.status_code, 201, r_dup.text)

            # 3. Tier 1 sensitive escalation -> HUMAN_REVIEW
            r_t1 = client.post(
                "/grievance/submit",
                headers=citizen_headers,
                json={
                    "description": "Hospital ICU oxygen supply failure and live sparking wire reported at Civil Hospital.",
                    "ward": "Ward 2",
                    "region": "Civil Hospital",
                    "latitude": 19.1450,
                    "longitude": 77.3200,
                },
            )
            self.assertEqual(r_t1.status_code, 201, r_t1.text)

            # 4. Tier 3 ambiguous/noise -> CLARIFICATION_NEEDED
            r_t3 = client.post(
                "/grievance/submit",
                headers=citizen_headers,
                json={
                    "description": "testing mic check pocket press",
                    "ward": "Ward 1",
                },
            )
            self.assertEqual(r_t3.status_code, 201, r_t3.text)

            # Fetch unauthenticated public traces
            pub_res = client.get("/api/observability/traces")
            self.assertEqual(pub_res.status_code, 200)
            raw_json = pub_res.text
            for secret_or_pii in (
                "priya.obs@example.test",
                "98765-43210",
                "Priya Deshmukh",
                "Rahul Deshmukh",
                "sk-lf-test",
            ):
                self.assertNotIn(secret_or_pii, raw_json)

            data = pub_res.json()
            self.assertEqual(data["total"], 4)
            self.assertTrue(data["langfuse_configured"])
            self.assertTrue(data["public_traces_enabled"])

            traces = data["traces"]
            decisions = {t["decision"] for t in traces}
            self.assertIn("HUMAN_REVIEW", decisions)
            self.assertIn("CLARIFICATION_NEEDED", decisions)
            self.assertIn("DUPLICATE_LINKED", decisions)
            self.assertTrue(any(d.startswith("WO-") for d in decisions))

            for trace in traces:
                self.assertEqual(
                    trace["node_path"],
                    [
                        "extract_intent",
                        "chroma_rag_lookup",
                        "geo_temporal_clustering",
                        "3_tier_policy_gate",
                        "tool_dispatch",
                    ],
                )
                self.assertEqual(len(trace["node_spans"]), 5)
                self.assertGreater(trace["total_latency_ms"], 0.0)
                self.assertTrue(trace["langfuse_url"].startswith("https://cloud.langfuse.com/"))
                self.assertTrue(trace["is_public_trace"])
                self.assertIn(trace["actor"], {"AI_SYSTEM", "HUMAN_OFFICER"})
                self.assertNotIn("9460%", trace["node_spans"][0]["summary"])
                self.assertNotIn("9740%", trace["node_spans"][0]["summary"])

            self.assertEqual(observability_service.format_confidence_pct(94.6), "94.6%")
            self.assertEqual(observability_service.format_confidence_pct(0.946), "94.6%")
            self.assertEqual(observability_service.format_confidence_pct(0.92), "92%")
            self.assertEqual(observability_service.format_confidence_pct(70.0), "70%")
            self.assertIn("94.6% conf", raw_json)

            # Check filters
            t1_filtered = client.get("/api/observability/traces?policy_tier=TIER_1_SENSITIVE").json()
            self.assertEqual(t1_filtered["total"], 1)
            self.assertEqual(t1_filtered["traces"][0]["decision"], "HUMAN_REVIEW")

            wo_filtered = client.get("/api/observability/traces?decision=WO-XXXX").json()
            self.assertEqual(wo_filtered["total"], 1)
            self.assertTrue(wo_filtered["traces"][0]["decision"].startswith("WO-"))

            dup_filtered = client.get("/api/observability/traces?decision=DUPLICATE_LINKED").json()
            self.assertEqual(dup_filtered["total"], 1)

            # Check stats endpoint
            stats = client.get("/api/observability/stats").json()
            self.assertEqual(stats["total_traces"], 4)
            self.assertGreater(stats["avg_latency_ms"], 0.0)
            self.assertEqual(stats["success_rate_pct"], 100.0)
            self.assertEqual(stats["by_policy_tier"]["TIER_1_SENSITIVE"], 1)
            self.assertEqual(stats["by_policy_tier"]["TIER_2_ROUTINE"], 2)
            self.assertEqual(stats["by_policy_tier"]["TIER_3_CLARIFICATION"], 1)

    def test_find_precedents_uses_mock_history_chroma_and_sql_fallback(self) -> None:
        class _FakeHistoryCollection:
            def count(self) -> int:
                return 800

            def query(self, **_kwargs):
                return {
                    "ids": [["mock-history-42"]],
                    "documents": [["Main drinking water pipeline burst near Shivaji Nagar lane 3."]],
                    "metadatas": [[
                        {
                            "grievance_id": "GRV-00042",
                            "category": "Water Supply",
                            "category_id": "C001",
                            "department_id": "D001",
                            "broad_location_locality": "Shivaji Nagar",
                            "broad_location_taluka": "Nanded",
                            "submission_date": "2025-07-10",
                            "resolution_date": "2025-07-12",
                            "resolution_text": "Isolated sluice valve and replaced damaged pipeline sleeve.",
                            "status": "Resolved",
                        }
                    ]],
                    "distances": [[0.18]],
                }

        with SessionLocal() as db:
            with patch.object(case_memory_service, "_get_history_collection", return_value=_FakeHistoryCollection()), patch.object(
                case_memory_service, "_get_collection", return_value=None
            ):
                chroma_hits = case_memory_service.find_precedents(
                    db,
                    "Water pipeline burst flooding Shivaji Nagar lane 3",
                    limit=3,
                )
            self.assertTrue(any(item.get("ticket_id") == "GRV-00042" for item in chroma_hits))
            hist_item = next(item for item in chroma_hits if item.get("ticket_id") == "GRV-00042")
            self.assertEqual(hist_item["source"], "mock_grievance_history_chroma")
            self.assertGreater(hist_item["similarity"], 0.75)

            # Verify SQL MockGrievanceHistory fallback works cleanly when Chroma is unavailable
            db.add(
                models.MockGrievanceHistory(
                    grievance_id="GRV-99777",
                    complaint_text="Overhead drinking water pipeline leak flooding Shivaji Nagar lane 3",
                    category_id="C001",
                    category="Water Supply",
                    department_id="D001",
                    broad_location_taluka="Nanded",
                    broad_location_locality="Shivaji Nagar",
                    department="Water Supply",
                    ward="Shivaji Nagar",
                    sla_hours=24,
                    resolution_hours=6.0,
                    status="Resolved",
                    resolution_text="Dispatched water crew and sealed ruptured joint.",
                )
            )
            db.commit()

            with patch.object(case_memory_service, "_get_history_collection", return_value=None), patch.object(
                case_memory_service, "_get_collection", return_value=None
            ):
                sql_hits = case_memory_service.find_precedents(
                    db,
                    "Drinking water pipeline leak flooding Shivaji Nagar lane 3",
                    limit=3,
                )
            self.assertTrue(any(item.get("ticket_id") == "GRV-99777" for item in sql_hits))
            sql_item = next(item for item in sql_hits if item.get("ticket_id") == "GRV-99777")
            self.assertEqual(sql_item["source"], "mock_grievance_history_sql")

    def test_batch_csv_intake_pipeline_and_observability_traces(self) -> None:
        client = TestClient(app)
        citizen_headers = {"Authorization": f"Bearer {self.citizen_token}"}
        fake_langfuse = _FakeLangfuseClientWithPublic()

        # Seed a resolved MockGrievanceHistory row so batch run surfaces a real historical precedent match
        with SessionLocal() as db:
            exists = db.query(models.MockGrievanceHistory).filter(models.MockGrievanceHistory.grievance_id == "GRV-99888").first()
            if not exists:
                db.add(
                    models.MockGrievanceHistory(
                        grievance_id="GRV-99888",
                        complaint_text="Main drinking water pipe burst flooding lane 3 Shivaji Nagar",
                        category_id="C001",
                        category="Water Supply",
                        department_id="D001",
                        broad_location_taluka="Nanded",
                        broad_location_locality="Shivaji Nagar",
                        department="Water Supply",
                        ward="Shivaji Nagar",
                        sla_hours=24,
                        resolution_hours=5.5,
                        status="Resolved",
                        resolution_text="Valve closed and pipe flange replaced.",
                    )
                )
                db.commit()

        # Unauthenticated upload must fail cleanly
        unauth = client.post(
            "/grievance/batch-csv",
            files={"file": ("judge.csv", b"complaint_text\nTest complaint in Ward 4", "text/csv")},
        )
        self.assertEqual(unauth.status_code, 401)

        # Missing required description/complaint_text header must return 400
        bad_header = client.post(
            "/grievance/batch-csv",
            headers=citizen_headers,
            files={"file": ("bad.csv", b"ward,priority\nWard 4,High", "text/csv")},
        )
        self.assertEqual(bad_header.status_code, 400)

        csv_body = (
            "complaint_text,ward,latitude,longitude,category,language\n"
            '"Main drinking water pipe burst flooding lane 3 in Shivaji Nagar",Ward 4,19.1628,77.3112,Water Supply,en\n'
            '"Main drinking water pipe burst flooding lane 3 in Shivaji Nagar today",Ward 4,19.1631,77.3115,Water Supply,en\n'
            '"Anonymous bribery threat and extortion demand at municipal office — reporter 98765-43210 priya.obs@example.test",Ward 2,19.1601,77.3140,,en\n'
            '"help test please",Ward 1,,, ,en\n'
        ).encode("utf-8")

        with patch.object(observability_service, "_get_client", return_value=fake_langfuse), patch.dict(
            os.environ,
            {
                "LANGFUSE_PUBLIC_KEY": "pk-lf-test",
                "LANGFUSE_SECRET_KEY": "sk-lf-test",
                "LANGFUSE_MAKE_TRACES_PUBLIC": "true",
            },
            clear=False,
        ):
            res = client.post(
                "/grievance/batch-csv",
                headers=citizen_headers,
                files={"file": ("hackfusion_judges.csv", csv_body, "text/csv")},
            )

        self.assertEqual(res.status_code, 200, res.text)
        payload = res.json()
        self.assertEqual(payload["total_rows"], 4)
        self.assertEqual(payload["processed_count"], 4)
        self.assertEqual(payload["failed_count"], 0)
        self.assertEqual(payload["duplicate_grouped_count"], 1)
        self.assertGreaterEqual(payload["tier_counts"]["TIER_1_SENSITIVE"], 1)
        self.assertGreaterEqual(payload["tier_counts"]["TIER_2_ROUTINE"], 2)
        self.assertGreaterEqual(payload["tier_counts"]["TIER_3_CLARIFICATION"], 1)

        rows = payload["results"]
        self.assertEqual(len(rows), 4)
        self.assertFalse(rows[0]["is_grouped"])
        self.assertTrue(rows[1]["is_grouped"])
        self.assertEqual(rows[0]["root_incident_id"], rows[1]["root_incident_id"])
        self.assertEqual(rows[1]["decision"], "DUPLICATE_LINKED")
        self.assertEqual(rows[2]["policy_tier"], "TIER_1_SENSITIVE")
        self.assertEqual(rows[2]["decision"], "HUMAN_REVIEW")
        self.assertEqual(rows[3]["policy_tier"], "TIER_3_CLARIFICATION")
        self.assertEqual(rows[3]["decision"], "CLARIFICATION_NEEDED")
        self.assertGreaterEqual(rows[0]["precedent_count"], 1)
        self.assertTrue(rows[0]["langfuse_url"].startswith("https://cloud.langfuse.com/"))

        # Confirm observability trace feed exposes the batch traces + RAG span with zero PII
        traces_res = client.get("/api/observability/traces?limit=20")
        self.assertEqual(traces_res.status_code, 200)
        self.assertNotIn("98765-43210", traces_res.text)
        self.assertNotIn("priya.obs@example.test", traces_res.text)
        batch_gids = {r["grievance_id"] for r in rows}
        matching_traces = [t for t in traces_res.json()["traces"] if t["grievance_id"] in batch_gids]
        self.assertEqual(len(matching_traces), 4)
        row0_trace = next(t for t in matching_traces if t["grievance_id"] == rows[0]["grievance_id"])
        rag_span = next(s for s in row0_trace["node_spans"] if s["node"] == "chroma_rag_lookup")
        self.assertIn("RAG precedent", rag_span["summary"])

    def test_mock_grievance_history_rows_surface_in_observability_with_tier_breakdown_and_search(self) -> None:
        from datetime import date

        with SessionLocal() as db:
            db.add_all(
                [
                    models.MockGrievanceHistory(
                        grievance_id="GRV-09001",
                        complaint_text="Confidential child safety alert reported near Bahadarpura by 99887-76655",
                        category_id="C018",
                        category="Women and Child Welfare",
                        department_id="D018",
                        broad_location_taluka="Kandhar",
                        broad_location_locality="Bahadarpura",
                        submission_date=date(2026, 5, 9),
                        department="District Child Protection Unit",
                        ward="Bahadarpura",
                        sla_hours=24,
                        resolution_hours=12.0,
                        status="In Progress",
                        priority="CRITICAL",
                        sensitive=True,
                        identity_hiding=True,
                        resolution_actor="HUMAN_OFFICER",
                        ai_auto_closed=False,
                    ),
                    models.MockGrievanceHistory(
                        grievance_id="GRV-09002",
                        complaint_text="Pipeline leakage near Shivaji Nagar water tank",
                        category_id="C003",
                        category="Water Supply",
                        department_id="D002",
                        broad_location_taluka="Nanded",
                        broad_location_locality="Shivaji Nagar",
                        submission_date=date(2026, 6, 15),
                        resolution_date=date(2026, 6, 16),
                        department="Water Supply Department",
                        ward="Shivaji Nagar",
                        sla_hours=72,
                        resolution_hours=24.0,
                        status="Resolved",
                        resolution_text="Leakage sealed by Water Supply duty crew.",
                        priority="HIGH",
                        sensitive=False,
                        identity_hiding=False,
                        resolution_actor="AI_SYSTEM_DEMO",
                        ai_auto_closed=True,
                    ),
                    models.MockGrievanceHistory(
                        grievance_id="GRV-09003",
                        complaint_text="Bus shelter seating issue near Bhokar stand",
                        category_id="C021",
                        category="Transport",
                        department_id="D012",
                        broad_location_taluka="Bhokar",
                        broad_location_locality="Bhokar Town",
                        submission_date=date(2026, 7, 17),
                        department="Transport Department",
                        ward="Bhokar Town",
                        sla_hours=120,
                        resolution_hours=60.0,
                        status="Submitted",
                        priority="MEDIUM",
                        sensitive=False,
                        identity_hiding=False,
                        resolution_actor="NOT_RESOLVED",
                        ai_auto_closed=False,
                    ),
                ]
            )
            db.commit()

        with TestClient(app) as client:
            res = client.get("/api/observability/traces?limit=1000")
            self.assertEqual(res.status_code, 200)
            by_id = {t["grievance_id"]: t for t in res.json()["traces"]}
            self.assertIn("GRV-09001", by_id)
            self.assertEqual(by_id["GRV-09001"]["policy_tier"], "TIER_1_SENSITIVE")
            self.assertEqual(by_id["GRV-09001"]["decision"], "HUMAN_REVIEW")
            self.assertIn("GRV-09002", by_id)
            self.assertEqual(by_id["GRV-09002"]["policy_tier"], "TIER_2_ROUTINE")
            self.assertTrue(by_id["GRV-09002"]["decision"].startswith("WO-"))
            self.assertIn("GRV-09003", by_id)
            self.assertEqual(by_id["GRV-09003"]["policy_tier"], "TIER_3_CLARIFICATION")
            self.assertEqual(by_id["GRV-09003"]["decision"], "CLARIFICATION_NEEDED")
            self.assertNotIn("99887-76655", res.text)

            # Verify query filter `q` isolates exact ticket and ward records cleanly
            id_search_res = client.get("/api/observability/traces?q=GRV-09001")
            self.assertEqual(id_search_res.status_code, 200)
            self.assertEqual(id_search_res.json()["total"], 1)
            self.assertEqual(id_search_res.json()["traces"][0]["grievance_id"], "GRV-09001")

            ward_search_res = client.get("/api/observability/traces?q=Bahadarpura")
            self.assertEqual(ward_search_res.status_code, 200)
            self.assertGreaterEqual(ward_search_res.json()["total"], 1)

            # Verify aggregate stats reflect all seeded HackFusion dataset rows (>= 800) across all 3 tiers
            stats = client.get("/api/observability/stats").json()
            self.assertGreaterEqual(stats["total_traces"], 800)
            self.assertGreaterEqual(stats["by_policy_tier"]["TIER_1_SENSITIVE"], 100)
            self.assertGreaterEqual(stats["by_policy_tier"]["TIER_2_ROUTINE"], 500)
            self.assertGreaterEqual(stats["by_policy_tier"]["TIER_3_CLARIFICATION"], 50)


if __name__ == "__main__":
    unittest.main(verbosity=2)
