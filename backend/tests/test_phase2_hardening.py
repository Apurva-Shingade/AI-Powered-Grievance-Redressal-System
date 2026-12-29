"""Phase 2 Speed & UX backend verification tests (#4 WebP, #5 N+1, #23 Indexes, #24 Pagination, #26 Monitoring)."""

from __future__ import annotations

import atexit
from fractions import Fraction
import io
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image, ImageDraw

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

_TEMP_DIR = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
_TEST_DB_PATH = Path(_TEMP_DIR.name) / "lokvani_phase2_test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ["CHROMA_PERSIST_PATH"] = (Path(_TEMP_DIR.name) / "chroma").as_posix()
os.environ["RATE_LIMIT_ENABLED"] = "false"
os.environ.setdefault("JWT_SECRET", "test-only-lokvani-phase2-secret-key-32b")

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import event, inspect  # noqa: E402

from app import config  # noqa: E402
from app.auth import utils as auth_utils  # noqa: E402
from app.core.monitoring import capture_backend_exception, scrub_pii_recursive  # noqa: E402
from app.db import models  # noqa: E402
from app.db.connection import SessionLocal, engine, initialize_database  # noqa: E402
from app.main import app  # noqa: E402
from app.services.authority_service import (  # noqa: E402
    seed_default_authorities,
    seed_demo_grievances_if_empty,
    seed_department_directory_if_empty,
)
from app.services.field_verification import analyze_citizen_before_photo  # noqa: E402
from app.services.sla_predictor import seed_mock_grievance_history_if_empty  # noqa: E402

atexit.register(engine.dispose)


def _sample_jpeg_with_gps_exif() -> bytes:
    img = Image.new("RGB", (640, 480), color=(225, 220, 210))
    draw = ImageDraw.Draw(img)
    draw.rectangle([80, 120, 560, 380], fill=(70, 95, 130))
    draw.line([(40, 40), (600, 440)], fill=(250, 180, 50), width=8)
    exif = Image.Exif()
    exif[36867] = "2026:12:20 10:15:30"
    exif[34853] = {
        1: "N",
        2: (Fraction(19, 1), Fraction(10, 1), Fraction(0, 1)),
        3: "E",
        4: (Fraction(77, 1), Fraction(19, 1), Fraction(0, 1)),
    }
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=92, exif=exif)
    return buf.getvalue()


class Phase2HardeningTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        initialize_database()
        with SessionLocal() as db:
            seed_default_authorities(db)
            seed_department_directory_if_empty(db)
            seed_mock_grievance_history_if_empty(db)
            cls.citizen = models.User(
                name="Priya Phase2",
                email="priya.p2@example.test",
                password_hash=auth_utils.hash_password("CitizenPass#2026"),
                role=models.UserRole.user,
            )
            cls.admin = models.User(
                name="District Phase2",
                email="collector.p2@nanded.gov.in",
                password_hash=auth_utils.hash_password("DistrictPass#2026"),
                role=models.UserRole.admin,
            )
            db.add_all([cls.citizen, cls.admin])
            db.commit()
            db.refresh(cls.citizen)
            db.refresh(cls.admin)
            db.add(models.UserAuthority(user_id=cls.admin.id, authority_id="auth-district-collector"))
            db.commit()
            seed_demo_grievances_if_empty(db)
            cls.citizen_token = auth_utils.create_access_token({"sub": cls.citizen.email, "role": "user"})
            cls.admin_token = auth_utils.create_access_token({"sub": cls.admin.email, "role": "admin"})

    @classmethod
    def tearDownClass(cls) -> None:
        engine.dispose()
        try:
            _TEMP_DIR.cleanup()
        except OSError:
            pass

    def test_01_webp_compression_preserves_exif_gps_and_timestamp(self) -> None:
        raw_jpeg = _sample_jpeg_with_gps_exif()
        meta = analyze_citizen_before_photo(raw_jpeg, filename="pothole_before.jpg")
        self.assertEqual(meta["preview_mime"], "image/webp")
        self.assertIsNotNone(meta["exif_timestamp"])
        self.assertIsNotNone(meta["exif_lat"])
        self.assertIsNotNone(meta["exif_lng"])
        with Image.open(io.BytesIO(meta["preview_bytes"])) as decoded:
            self.assertEqual(decoded.format, "WEBP")

    def test_02_database_indexes_present_on_hot_columns(self) -> None:
        inspector = inspect(engine)
        g_idx = {idx["name"] for idx in inspector.get_indexes("grievances")}
        t_idx = {idx["name"] for idx in inspector.get_indexes("grievance_triage")}
        task_idx = {idx["name"] for idx in inspector.get_indexes("grievance_tasks")}
        alert_idx = {idx["name"] for idx in inspector.get_indexes("escalation_alerts")}

        self.assertIn("ix_grievances_user_created", g_idx)
        self.assertIn("ix_grievances_dept_status_created", g_idx)
        self.assertIn("ix_grievance_triage_auth_resolved", t_idx)
        self.assertIn("ix_grievance_tasks_dept_status", task_idx)
        self.assertIn("ix_escalation_alerts_auth_ack_created", alert_idx)

    def test_03_nplus1_elimination_bounds_sql_queries(self) -> None:
        sql_count = 0

        def _counter(*_args, **_kwargs) -> None:
            nonlocal sql_count
            sql_count += 1

        event.listen(engine, "before_cursor_execute", _counter)
        try:
            with (
                patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
                TestClient(app) as client,
            ):
                headers = {"Authorization": f"Bearer {self.admin_token}"}
                sql_count = 0
                res_b = client.get("/api/sla/bottlenecks", headers=headers)
                self.assertEqual(res_b.status_code, 200)
                self.assertLessEqual(sql_count, 16)

                sql_count = 0
                res_all = client.get("/grievance/all", headers=headers)
                self.assertEqual(res_all.status_code, 200)
                self.assertLessEqual(sql_count, 5)
        finally:
            event.remove(engine, "before_cursor_execute", _counter)

    def test_04_pagination_server_max_bounds(self) -> None:
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            cit_h = {"Authorization": f"Bearer {self.citizen_token}"}
            adm_h = {"Authorization": f"Bearer {self.admin_token}"}

            for path, headers in (
                ("/grievance/my-grievances?limit=51", cit_h),
                ("/grievance/all?limit=51", adm_h),
                ("/incidents?limit=51", adm_h),
                ("/api/actions/logs?limit=51", adm_h),
            ):
                resp = client.get(path, headers=headers)
                self.assertEqual(resp.status_code, 422, f"{path} should reject limit > 50")

            ok_resp = client.get("/grievance/all?limit=20&offset=0", headers=adm_h)
            self.assertEqual(ok_resp.status_code, 200)
            self.assertIn("x-total-count", ok_resp.headers)

    def test_05_error_monitoring_scrubs_pii_and_respects_dsn(self) -> None:
        dirty = {
            "password": "PlaintextPassword!123",
            "email": "citizen.secret@example.test",
            "description": "Call +91 9876543210 or mail priya@example.test immediately",
            "headers": {"Authorization": "Bearer aaa.bbb.ccc", "cookie": "lokvani_session=xyz"},
        }
        cleaned = scrub_pii_recursive(dirty)
        self.assertEqual(cleaned["password"], "[REDACTED]")
        self.assertEqual(cleaned["email"], "[REDACTED]")
        self.assertEqual(cleaned["description"], "[REDACTED]")
        self.assertEqual(cleaned["headers"]["Authorization"], "[REDACTED]")
        self.assertEqual(cleaned["headers"]["cookie"], "[REDACTED]")

        # When SENTRY_DSN is set, capture_backend_exception scrubs and posts without throwing
        with (
            patch.object(config, "SENTRY_DSN", "https://publickey@o123.ingest.sentry.io/456"),
            patch("app.core.monitoring.httpx.post") as mock_post,
        ):
            payload = capture_backend_exception(
                RuntimeError("Failure for priya@example.test +91 9876543210 AIzaSyDummyGeminiKeyValue12345")
            )
            self.assertIsNotNone(payload)
            msg = payload["exception"]["values"][0]["value"]
            self.assertNotIn("priya@example.test", msg)
            self.assertNotIn("9876543210", msg)
            self.assertNotIn("AIzaSyDummyGeminiKeyValue12345", msg)


if __name__ == "__main__":
    unittest.main(verbosity=2)
