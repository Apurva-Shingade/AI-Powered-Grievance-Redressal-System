"""Comprehensive Phase 1 production hardening tests (#13, #14, #17, #18, #19, #20, #21, #22)."""

from __future__ import annotations

import atexit
from datetime import datetime, timedelta
import importlib
import logging
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

_TEMP_DIR = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
_TEST_DB_PATH = Path(_TEMP_DIR.name) / "lokvani_phase1_test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ["CHROMA_PERSIST_PATH"] = (Path(_TEMP_DIR.name) / "chroma").as_posix()
os.environ["RATE_LIMIT_ENABLED"] = "true"
os.environ.setdefault("JWT_SECRET", "test-only-lokvani-phase1-secret-key-32b")

from fastapi.testclient import TestClient  # noqa: E402
from pydantic import ValidationError  # noqa: E402

from app import config  # noqa: E402
from app.auth import utils as auth_utils  # noqa: E402
from app.core.resilience import reset_all_rate_limiters  # noqa: E402
from app.db import models, schemas  # noqa: E402
from app.db.connection import SessionLocal, _safe_sql_ident, engine, initialize_database  # noqa: E402
from app.main import _SensitiveDataLogFilter, app  # noqa: E402
from app.services.authority_service import (  # noqa: E402
    seed_default_authorities,
    seed_department_directory_if_empty,
)

atexit.register(engine.dispose)


class Phase1HardeningTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        initialize_database()
        with SessionLocal() as db:
            seed_default_authorities(db)
            seed_department_directory_if_empty(db)

            cls.citizen_a = models.User(
                name="Aarav Citizen",
                email="aarav.p1@example.test",
                password_hash=auth_utils.hash_password("CitizenPass#2026"),
                role=models.UserRole.user,
            )
            cls.citizen_b = models.User(
                name="Bhavna Citizen",
                email="bhavna.p1@example.test",
                password_hash=auth_utils.hash_password("CitizenPass#2026"),
                role=models.UserRole.user,
            )
            cls.district_admin = models.User(
                name="Collector Admin",
                email="collector.p1@nanded.gov.in",
                password_hash=auth_utils.hash_password("DistrictPass#2026"),
                role=models.UserRole.admin,
            )
            cls.water_admin = models.User(
                name="Water Engineer",
                email="water.p1@nanded.gov.in",
                password_hash=auth_utils.hash_password("WaterPass#2026"),
                role=models.UserRole.admin,
            )
            db.add_all([cls.citizen_a, cls.citizen_b, cls.district_admin, cls.water_admin])
            db.commit()
            db.refresh(cls.citizen_a)
            db.refresh(cls.citizen_b)
            db.refresh(cls.district_admin)
            db.refresh(cls.water_admin)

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
                ]
            )
            db.commit()

            cls.token_a = auth_utils.create_access_token(
                {"sub": cls.citizen_a.email, "role": "user"}
            )
            cls.token_b = auth_utils.create_access_token(
                {"sub": cls.citizen_b.email, "role": "user"}
            )
            cls.district_token = auth_utils.create_access_token(
                {"sub": cls.district_admin.email, "role": "admin"}
            )
            cls.water_token = auth_utils.create_access_token(
                {"sub": cls.water_admin.email, "role": "admin"}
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

    def test_01_secrets_config_fail_fast_and_log_redaction(self) -> None:
        commands_txt = (REPO_ROOT / "commands.txt").read_text(encoding="utf-8")
        self.assertNotIn("ADMIN_PASSWORD=admin123", commands_txt)

        # Production startup must fail fast if JWT_SECRET is missing or weak
        env = dict(os.environ)
        env["APP_ENV"] = "production"
        env["JWT_SECRET"] = "short-dev-key"
        proc = subprocess.run(
            [sys.executable, "-c", "from app import config"],
            cwd=str(BACKEND_ROOT),
            env=env,
            capture_output=True,
            text=True,
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("JWT_SECRET must be configured", proc.stderr)

        # Log filter scrubs JWTs, DB URL passwords, Gemini/Langfuse keys, and JSON passwords
        log_filter = _SensitiveDataLogFilter()
        rec = logging.LogRecord(
            name="lokvani.api",
            level=logging.INFO,
            pathname=__file__,
            lineno=1,
            msg=(
                "Bearer aaa.bbb.ccc postgresql://u:s3cr3t@db.neon.tech/n "
                "AIzaSyDummyGeminiKeyValue1234567 sk-lf-secret123456789 "
                '{"password": "MySecretPassword"}'
            ),
            args=(),
            exc_info=None,
        )
        self.assertTrue(log_filter.filter(rec))
        self.assertNotIn("aaa.bbb.ccc", rec.msg)
        self.assertNotIn("s3cr3t", rec.msg)
        self.assertNotIn("AIzaSyDummyGeminiKeyValue1234567", rec.msg)
        self.assertNotIn("sk-lf-secret123456789", rec.msg)
        self.assertNotIn("MySecretPassword", rec.msg)

    def test_02_password_hashing_and_input_sql_validation(self) -> None:
        hashed = auth_utils.hash_password("StrongPass#2026")
        self.assertTrue(hashed.startswith("$2"))
        self.assertNotEqual(hashed, "StrongPass#2026")
        self.assertTrue(auth_utils.verify_password("StrongPass#2026", hashed))

        # SQL identifier safety guard
        self.assertEqual(_safe_sql_ident("grievances"), "grievances")
        with self.assertRaises(ValueError):
            _safe_sql_ident("grievances; DROP TABLE users--")

        # Filename traversal sanitized + nested/forbidden custom_fields rejected
        valid_payload = schemas.GrievanceCreate(
            description="Water pipeline leak near Ward 4",
            before_photo_filename="../../etc/passwd.png",
            custom_fields={"pole_number": "P-14", "count": 2},
        )
        self.assertEqual(valid_payload.before_photo_filename, "passwd.png")

        with self.assertRaises(ValidationError):
            schemas.GrievanceCreate(
                description="Test bad custom fields",
                custom_fields={"__proto__": "polluted"},
            )
        with self.assertRaises(ValidationError):
            schemas.GrievanceCreate(
                description="Test nested object",
                custom_fields={"nested": {"deep": True}},
            )
        with self.assertRaises(ValidationError):
            schemas.SupplementFieldsRequest(custom_fields={"constructor": "bad"})

    def test_03_httponly_cookie_auth_csrf_and_logout(self) -> None:
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            login_res = client.post(
                "/auth/login",
                json={"email": self.citizen_a.email, "password": "CitizenPass#2026"},
            )
            self.assertEqual(login_res.status_code, 200, login_res.text)
            set_cookie = login_res.headers.get("set-cookie", "")
            self.assertIn(config.AUTH_COOKIE_NAME, set_cookie)
            self.assertIn("HttpOnly", set_cookie)
            self.assertIn("SameSite=", set_cookie)
            self.assertNotIn("CitizenPass#2026", login_res.text)
            self.assertNotIn("password_hash", login_res.text)

            # Authenticate strictly via HttpOnly cookie without Bearer header
            me_res = client.get("/auth/me")
            self.assertEqual(me_res.status_code, 200)
            self.assertEqual(me_res.json()["email"], self.citizen_a.email)

            # Untrusted cross-origin POST with cookie must be blocked by CSRF check
            csrf_blocked = client.post(
                "/grievances",
                headers={"Origin": "https://evil-attacker.example"},
                json={
                    "description": "Burst pipe near Station Road in Ward 5",
                    "ward": "Ward 5",
                    "latitude": 19.16,
                    "longitude": 77.31,
                },
            )
            self.assertEqual(csrf_blocked.status_code, 403)

            # Trusted origin POST with cookie succeeds
            ok_submit = client.post(
                "/grievances",
                headers={"Origin": "http://localhost:3000"},
                json={
                    "description": "Burst pipe near Station Road in Ward 5 since morning",
                    "ward": "Ward 5",
                    "latitude": 19.16,
                    "longitude": 77.31,
                },
            )
            self.assertEqual(ok_submit.status_code, 201, ok_submit.text)

            # HTTPS forwarded header marks Secure + SameSite=None when configured
            with patch.object(config, "AUTH_COOKIE_SAMESITE", "none"):
                https_login = client.post(
                    "/auth/login",
                    headers={"X-Forwarded-Proto": "https"},
                    json={"email": self.citizen_a.email, "password": "CitizenPass#2026"},
                )
                https_cookie = https_login.headers.get("set-cookie", "")
                self.assertIn("Secure", https_cookie)
                self.assertIn("SameSite=none", https_cookie.replace("None", "none"))

            # Logout clears the cookie and subsequent request fails with 401
            out = client.post("/auth/logout", headers={"Origin": "http://localhost:3000"})
            self.assertEqual(out.status_code, 200)
            after_logout = client.get("/auth/me")
            self.assertEqual(after_logout.status_code, 401)

    def test_04_idor_and_hotspot_scope_and_identity_masking(self) -> None:
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            # Citizen A submits grievance
            res_a = client.post(
                "/grievances",
                headers={"Authorization": f"Bearer {self.token_a}"},
                json={
                    "description": "Overflowing garbage dump and broken road near Degloor Naka",
                    "ward": "Degloor Naka",
                    "latitude": 19.158,
                    "longitude": 77.315,
                },
            )
            self.assertEqual(res_a.status_code, 201, res_a.text)
            gid = res_a.json()["id"]

            # Citizen B cannot inspect A's grievance, actions, events, or tasks
            for ep in (
                f"/grievance/{gid}",
                f"/grievance/{gid}/actions",
                f"/grievance/{gid}/events",
                f"/api/grievances/{gid}/tasks",
            ):
                resp = client.get(ep, headers={"Authorization": f"Bearer {self.token_b}"})
                self.assertEqual(resp.status_code, 404, f"{ep} should deny other citizen")

            # Hotspot seed-demo restricted strictly to District Admin
            non_district_seed = client.post(
                "/api/hotspots/seed-demo",
                headers={"Authorization": f"Bearer {self.water_token}"},
            )
            self.assertEqual(non_district_seed.status_code, 403)

            district_seed = client.post(
                "/api/hotspots/seed-demo",
                headers={"Authorization": f"Bearer {self.district_token}"},
            )
            self.assertEqual(district_seed.status_code, 200, district_seed.text)

            # Water admin sees water hotspots but NOT Road/Streetlight-only hotspots
            with SessionLocal() as db:
                for offset, status_val in ((40, "Resolved"), (5, "Pending")):
                    created = datetime.utcnow() - timedelta(days=offset)
                    g = models.Grievance(
                        user_id=self.citizen_a.id,
                        description="Broken streetlight pole causing complete blackout in Ward 11",
                        category="Streetlights & Electricity",
                        department_id="D005",
                        priority="Medium",
                        region="Ward 11 Lights",
                        latitude=19.19,
                        longitude=77.34,
                        status=status_val,
                        created_at=created,
                    )
                    db.add(g)
                    db.flush()
                    db.add(
                        models.GrievanceTriage(
                            grievance_id=g.id,
                            assigned_authority_id="auth-msedcl",
                            tier="TYPE_2_AUTOMATED",
                            tier_label="Type 2 · Automated",
                            title="Streetlight outage in Ward 11",
                            confidence=0.9,
                            ai_reasoning="Automated electricity desk assignment.",
                            action_plan="Dispatch line technician for streetlight repair.",
                            ward="Ward 11 Lights",
                            resolved_at=created + timedelta(days=2) if status_val == "Resolved" else None,
                        )
                    )
                db.commit()

            # Subordinate admin viewing identity_protected case sees masked citizen PII
            with SessionLocal() as db:
                prot = models.Grievance(
                    user_id=self.citizen_a.id,
                    description="Bribe demand reported by aarav.p1@example.test call +91 9876543210 near water tank",
                    category="Water Supply & Drainage",
                    department_id="D002",
                    priority="Critical",
                    region="Ward 3",
                    status="Pending",
                    identity_protected=True,
                    human_review_required=True,
                    client_request_id="req-secret-123",
                )
                db.add(prot)
                db.flush()
                db.add(
                    models.GrievanceTriage(
                        grievance_id=prot.id,
                        assigned_authority_id="auth-water",
                        tier="TYPE_1_SENSITIVE",
                        tier_label="Type 1 · Protected",
                        title="Protected corruption report near water tank",
                        confidence=0.95,
                        ai_reasoning="Identity protection active per policy rule.",
                        action_plan="Route via protected officer channel.",
                        ward="Ward 3",
                    )
                )
                db.commit()
                prot_id = prot.id

            water_view = client.get(
                f"/grievance/{prot_id}",
                headers={"Authorization": f"Bearer {self.water_token}"},
            ).json()
            self.assertNotIn("aarav.p1@example.test", water_view["description"])
            self.assertNotIn("9876543210", water_view["description"])
            self.assertIsNone(water_view["client_request_id"])

            district_view = client.get(
                f"/grievance/{prot_id}",
                headers={"Authorization": f"Bearer {self.district_token}"},
            ).json()
            self.assertIn("aarav.p1@example.test", district_view["description"])

            district_hs = client.get(
                "/api/hotspots/analysis?include_history=false",
                headers={"Authorization": f"Bearer {self.district_token}"},
            ).json()
            water_hs = client.get(
                "/api/hotspots/analysis?include_history=false",
                headers={"Authorization": f"Bearer {self.water_token}"},
            ).json()
            elec_ids = [
                h["hotspot_id"]
                for h in district_hs["recurring_hotspots"]
                if any("Electricity" in c or "Streetlight" in c for c in h["categories_involved"])
            ]
            water_ids = {h["hotspot_id"] for h in water_hs["recurring_hotspots"]}
            for eid in elec_ids:
                self.assertNotIn(eid, water_ids)
                deny_rev = client.post(
                    f"/api/hotspots/{eid}/review",
                    headers={"Authorization": f"Bearer {self.water_token}"},
                    json={"decision": "INSPECTION_APPROVED"},
                )
                self.assertEqual(deny_rev.status_code, 403)

    def test_05_rate_limiting_message_and_turnstile_gate(self) -> None:
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            # Trigger login rate limit (10/min) and confirm exact user-facing 429 message
            last_res = None
            for idx in range(11):
                last_res = client.post(
                    "/auth/login",
                    json={"email": "bruteforce@example.test", "password": f"Wrong#{idx}"},
                )
            self.assertIsNotNone(last_res)
            self.assertEqual(last_res.status_code, 429)
            self.assertIn("Too many requests — please try again later.", last_res.json()["detail"])

            reset_all_rate_limiters()

            # Turnstile enforcement when enabled via server env
            with (
                patch.object(config, "TURNSTILE_SECRET_KEY", "1x0000000000000000000000000000000AA"),
                patch.object(config, "REQUIRE_TURNSTILE", True),
            ):
                missing_tok = client.post(
                    "/auth/login",
                    json={"email": self.citizen_a.email, "password": "CitizenPass#2026"},
                )
                self.assertEqual(missing_tok.status_code, 403)

                class _OkResp:
                    def raise_for_status(self) -> None:
                        return None

                    def json(self) -> dict:
                        return {"success": True}

                with patch("app.core.turnstile.httpx.post", return_value=_OkResp()) as mock_verify:
                    passed_tok = client.post(
                        "/auth/login",
                        json={
                            "email": self.citizen_a.email,
                            "password": "CitizenPass#2026",
                            "turnstile_token": "valid-cf-token-xyz",
                        },
                    )
                    self.assertEqual(passed_tok.status_code, 200, passed_tok.text)
                    self.assertEqual(mock_verify.call_count, 1)

    def test_06_backup_verify_script_checks_schema_and_history_rows(self) -> None:
        from scripts.backup_verify import verify_backup_integrity
        from app.services.sla_predictor import seed_mock_grievance_history_if_empty

        with SessionLocal() as db:
            seed_mock_grievance_history_if_empty(db)
        summary = verify_backup_integrity()
        self.assertEqual(summary["status"], "ok")
        self.assertGreaterEqual(summary["mock_grievance_history"], 800)
        self.assertEqual(summary["orphaned_triage"], 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
