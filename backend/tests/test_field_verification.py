"""Tests for Field Verification & Anti-Spoofing (EXIF, SHA-256/pHash crop detection, Vision advisory, human review)."""

from __future__ import annotations

import atexit
from datetime import datetime, timedelta
from fractions import Fraction
import io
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
_TEST_DB_PATH = Path(_TEMP_DIR.name) / "lokvani_field_verification_test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ.setdefault("JWT_SECRET", "test-only-lokvani-field-verify-secret-32b")

from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

from app.auth import utils as auth_utils  # noqa: E402
from app.core.resilience import reset_all_rate_limiters  # noqa: E402
from app.db import models  # noqa: E402
from app.db.connection import SessionLocal, engine, initialize_database  # noqa: E402
from app.main import app  # noqa: E402
from app.services import field_verification, observability_service  # noqa: E402
from app.services.authority_service import seed_default_authorities  # noqa: E402

atexit.register(engine.dispose)


def _dd_to_dms_rational(decimal_deg: float):
    val = abs(decimal_deg)
    deg = int(val)
    rem = (val - deg) * 60.0
    minutes = int(rem)
    seconds = round((rem - minutes) * 60.0 * 100.0)
    return (Fraction(deg), Fraction(minutes), Fraction(seconds, 100))


def _build_exif_bytes(
    *,
    captured_at: Optional[datetime] = None,
    lat: Optional[float] = None,
    lng: Optional[float] = None,
) -> Optional[bytes]:
    if captured_at is None and lat is None and lng is None:
        return None
    exif = Image.Exif()
    if captured_at is not None:
        exif[306] = captured_at.strftime("%Y:%m:%d %H:%M:%S")
        exif[36867] = captured_at.strftime("%Y:%m:%d %H:%M:%S")
    if lat is not None and lng is not None:
        exif[34853] = {
            1: "N" if lat >= 0 else "S",
            2: _dd_to_dms_rational(lat),
            3: "E" if lng >= 0 else "W",
            4: _dd_to_dms_rational(lng),
        }
    return exif.tobytes()


def _make_patterned_image(
    variant: str,
    *,
    fmt: str = "JPEG",
    size: tuple[int, int] = (320, 240),
    captured_at: Optional[datetime] = None,
    lat: Optional[float] = None,
    lng: Optional[float] = None,
    crop_center: bool = False,
) -> bytes:
    img = Image.new("RGB", size, (48, 56, 68))
    draw = ImageDraw.Draw(img)

    if variant == "before_pothole":
        draw.rectangle([0, 0, 320, 90], fill=(135, 165, 195))
        draw.ellipse([70, 110, 250, 215], fill=(92, 52, 28), outline=(220, 160, 40), width=4)
        for idx in range(0, 320, 32):
            draw.line([idx, 90, idx + 18, 240], fill=(35, 35, 35), width=3)
    elif variant == "after_repaved":
        draw.rectangle([0, 0, 320, 75], fill=(160, 195, 225))
        draw.rectangle([0, 75, 320, 240], fill=(38, 42, 48))
        for x in range(18, 300, 48):
            draw.rectangle([x, 148, x + 28, 162], fill=(245, 245, 245))
        draw.polygon([(20, 230), (140, 185), (300, 230)], fill=(20, 120, 75))
    elif variant == "after_other_site":
        draw.rectangle([0, 0, 320, 240], fill=(215, 200, 170))
        for y in range(20, 220, 36):
            draw.rectangle([24, y, 296, y + 14], fill=(160, 45, 45))
        draw.ellipse([190, 40, 290, 140], fill=(30, 80, 150))
    elif variant == "dark_one":
        draw.rectangle([0, 0, 320, 240], fill=(10, 11, 14))
        draw.rectangle([40, 40, 200, 180], fill=(16, 17, 20))
    else:
        draw.rectangle([0, 0, 320, 240], fill=(12, 12, 15))
        draw.ellipse([60, 50, 260, 210], fill=(18, 18, 22))

    if crop_center:
        w, h = img.size
        img = img.crop((int(w * 0.15), int(h * 0.15), int(w * 0.85), int(h * 0.85))).resize((280, 210))

    buf = io.BytesIO()
    exif_bytes = _build_exif_bytes(captured_at=captured_at, lat=lat, lng=lng)
    if fmt.upper() == "JPEG" and exif_bytes:
        img.save(buf, format="JPEG", quality=92, exif=exif_bytes)
    else:
        img.save(buf, format=fmt)
    return buf.getvalue()


from typing import Optional  # noqa: E402


class _FakeObsSpan:
    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False


class _FakeLangfuse:
    def __init__(self) -> None:
        self.generations: list[dict] = []

    def start_as_current_observation(self, **kwargs):
        self.generations.append(kwargs)
        return _FakeObsSpan()

    def set_current_trace_as_public(self) -> None:
        return None

    def get_trace_url(self, *, trace_id: str) -> str:
        return f"https://cloud.langfuse.com/project/demo/traces/{trace_id}"


class FieldVerificationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        initialize_database()
        with SessionLocal() as db:
            seed_default_authorities(db)
            cls.citizen = models.User(
                name="Smita Patil",
                email="smita.ver@example.test",
                password_hash=auth_utils.hash_password("CitizenVer#2026"),
                role=models.UserRole.user,
            )
            cls.district_admin = models.User(
                name="District Reviewer",
                email="reviewer.ver@nanded.gov.in",
                password_hash=auth_utils.hash_password("DistrictVer#2026"),
                role=models.UserRole.admin,
            )
            cls.pwd_admin = models.User(
                name="PWD Officer",
                email="pwd.ver@nanded.gov.in",
                password_hash=auth_utils.hash_password("PwdVer#2026"),
                role=models.UserRole.admin,
            )
            cls.health_admin = models.User(
                name="Health Officer",
                email="health.ver@nanded.gov.in",
                password_hash=auth_utils.hash_password("HealthVer#2026"),
                role=models.UserRole.admin,
            )
            db.add_all([cls.citizen, cls.district_admin, cls.pwd_admin, cls.health_admin])
            db.flush()
            db.add_all([
                models.UserAuthority(user_id=cls.district_admin.id, authority_id="auth-district-collector"),
                models.UserAuthority(user_id=cls.pwd_admin.id, authority_id="auth-pwd"),
                models.UserAuthority(user_id=cls.health_admin.id, authority_id="auth-health"),
            ])
            db.commit()
            for u in (cls.citizen, cls.district_admin, cls.pwd_admin, cls.health_admin):
                db.refresh(u)

            cls.citizen_token = auth_utils.create_access_token(
                {"sub": cls.citizen.email, "role": "user", "uid": cls.citizen.id}
            )
            cls.district_token = auth_utils.create_access_token(
                {"sub": cls.district_admin.email, "role": "admin", "uid": cls.district_admin.id}
            )
            cls.pwd_token = auth_utils.create_access_token(
                {"sub": cls.pwd_admin.email, "role": "admin", "uid": cls.pwd_admin.id}
            )
            cls.health_token = auth_utils.create_access_token(
                {"sub": cls.health_admin.email, "role": "admin", "uid": cls.health_admin.id}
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

    def _create_pothole_ticket(self, client: TestClient, desc: str) -> dict:
        res = client.post(
            "/grievances",
            headers=self._headers(self.citizen_token),
            json={
                "description": desc,
                "ward": "Shivaji Nagar",
                "latitude": 19.1628,
                "longitude": 77.3112,
                "language": "en",
                "source": "Web Portal",
            },
        )
        self.assertEqual(res.status_code, 201, res.text)
        return res.json()

    def test_01_exif_match_plausible_review_requires_human_and_logs_langfuse(self) -> None:
        fake_lf = _FakeLangfuse()
        vision_ok = {
            "available": True,
            "visual_change_summary": "Advisory: Pothole crater filled with compacted asphalt matching surrounding lane.",
            "scene_consistent": True,
            "repair_visible": True,
            "image_unclear_or_obstructed": False,
            "clarity_note": "",
        }
        with (
            patch.dict(os.environ, {"LANGFUSE_PUBLIC_KEY": "pk-lf-test", "LANGFUSE_SECRET_KEY": "sk-lf-test"}),
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            patch.object(field_verification, "_compare_with_gemini_vision", return_value=vision_ok),
            patch.object(observability_service, "_get_client", return_value=fake_lf),
            TestClient(app) as client,
        ):
            ticket = self._create_pothole_ticket(
                client,
                "Large pothole on Shivaji Nagar road damaged near bus shelter.",
            )
            before_bytes = _make_patterned_image("before_pothole")
            after_bytes = _make_patterned_image(
                "after_repaved",
                captured_at=datetime.utcnow() + timedelta(minutes=15),
                lat=19.1630,
                lng=77.3114,
            )

            res = client.post(
                f"/api/grievances/{ticket['grievance_id']}/verify-repair",
                headers=self._headers(self.pwd_token),
                files={
                    "before_photo": ("before.jpg", before_bytes, "image/jpeg"),
                    "after_photo": ("after.jpg", after_bytes, "image/jpeg"),
                },
            )
            self.assertEqual(res.status_code, 201, res.text)
            body = res.json()
            self.assertEqual(body["verdict"], "PLAUSIBLE_FOR_REVIEW")
            self.assertEqual(body["human_decision"], "PENDING")
            self.assertEqual(body["grievance_status"], "HUMAN_VERIFICATION_REQUIRED")
            self.assertEqual(body["suspicious_signals_json"], [])
            self.assertEqual(body["uncertain_signals_json"], [])
            self.assertLess(body["distance_from_complaint_meters"], 150.0)
            self.assertTrue(body["advisory_only"])
            self.assertTrue(any(g.get("name") == "gemini-vision.compare" for g in fake_lf.generations))
            self.assertIsNotNone(body["langfuse_trace_url"])

            # Grievance must NOT auto-close even on PLAUSIBLE_FOR_REVIEW
            ticket_now = client.get(
                f"/grievance/{ticket['id']}",
                headers=self._headers(self.pwd_token),
            ).json()
            self.assertEqual(ticket_now["status"], "HUMAN_VERIFICATION_REQUIRED")
            self.assertTrue(any(ev["event_type"] == "FIELD_VERIFICATION_RUN" for ev in ticket_now["events"]))

            # Photo media endpoints work for authorized user and block out-of-scope authority
            self.assertEqual(
                client.get(body["after_photo_url"], headers=self._headers(self.pwd_token)).status_code,
                200,
            )
            self.assertEqual(
                client.get(body["before_photo_url"], headers=self._headers(self.pwd_token)).status_code,
                200,
            )
            self.assertEqual(client.get(body["after_photo_url"]).status_code, 401)
            self.assertEqual(
                client.get(body["after_photo_url"], headers=self._headers(self.health_token)).status_code,
                404,
            )

            self.state["t1_id"] = ticket["id"]
            self.state["t1_code"] = ticket["grievance_id"]
            self.state["v1_id"] = body["verification_id"]
            self.state["after_clean_bytes"] = after_bytes

    def test_02_exact_reuse_and_cropped_copy_flagged_suspicious(self) -> None:
        vision_neutral = {
            "available": True,
            "visual_change_summary": "Advisory: Visual review suggests potential overlap with prior imagery.",
            "scene_consistent": True,
            "repair_visible": True,
            "image_unclear_or_obstructed": False,
            "clarity_note": "",
        }
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            patch.object(field_verification, "_compare_with_gemini_vision", return_value=vision_neutral),
            TestClient(app) as client,
        ):
            t2 = self._create_pothole_ticket(
                client,
                "Deep pothole on Vazirabad main road near petrol pump causing traffic slowdown.",
            )
            same_photo = _make_patterned_image(
                "before_pothole",
                captured_at=datetime.utcnow() + timedelta(minutes=10),
                lat=19.1628,
                lng=77.3112,
            )
            res_same = client.post(
                f"/api/grievances/{t2['id']}/verify-repair",
                headers=self._headers(self.pwd_token),
                files={
                    "before_photo": ("before.jpg", same_photo, "image/jpeg"),
                    "after_photo": ("after_spoof.jpg", same_photo, "image/jpeg"),
                },
            )
            self.assertEqual(res_same.status_code, 201, res_same.text)
            self.assertEqual(res_same.json()["verdict"], "SUSPICIOUS_HOLD")
            self.assertTrue(
                any("exact duplicate" in s.lower() for s in res_same.json()["suspicious_signals_json"])
            )

            # Cropped copy of test 1's clean after_repaved photo uploaded as new repair proof
            cropped_copy = _make_patterned_image(
                "after_repaved",
                crop_center=True,
                captured_at=datetime.utcnow() + timedelta(minutes=25),
                lat=19.1629,
                lng=77.3113,
            )
            res_crop = client.post(
                f"/api/grievances/{t2['id']}/verify-repair",
                headers=self._headers(self.pwd_token),
                files={"after_photo": ("after_cropped.jpg", cropped_copy, "image/jpeg")},
            )
            self.assertEqual(res_crop.status_code, 201, res_crop.text)
            crop_body = res_crop.json()
            self.assertEqual(crop_body["verdict"], "SUSPICIOUS_HOLD")
            self.assertTrue(
                any("cropped" in s.lower() or "perceptual" in s.lower() for s in crop_body["suspicious_signals_json"])
            )

    def test_03_far_gps_and_predating_timestamp_trigger_suspicious_hold(self) -> None:
        vision_ok = {
            "available": True,
            "visual_change_summary": "Advisory: Fresh road surface shown.",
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
            t3 = self._create_pothole_ticket(
                client,
                "Broken footpath slab and road crack at Taroda market corner.",
            )
            old_far_img = _make_patterned_image(
                "after_other_site",
                captured_at=datetime.utcnow() - timedelta(days=2),
                lat=19.2500,
                lng=77.3900,
            )
            res = client.post(
                f"/api/grievances/{t3['id']}/verify-repair",
                headers=self._headers(self.pwd_token),
                files={"after_photo": ("far_old.jpg", old_far_img, "image/jpeg")},
            )
            self.assertEqual(res.status_code, 201, res.text)
            body = res.json()
            self.assertEqual(body["verdict"], "SUSPICIOUS_HOLD")
            self.assertGreater(body["distance_from_complaint_meters"], 500.0)
            joined = " | ".join(body["suspicious_signals_json"]).lower()
            self.assertIn("km", joined)
            self.assertIn("predates", joined)

    def test_04_missing_metadata_and_dark_png_no_false_accusation(self) -> None:
        vision_blur = {
            "available": True,
            "visual_change_summary": "Advisory: Photo is dark and lacks clear road detail.",
            "scene_consistent": None,
            "repair_visible": None,
            "image_unclear_or_obstructed": True,
            "clarity_note": "Low lighting obscures pavement edge",
        }
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            patch.object(field_verification, "_compare_with_gemini_vision", return_value=vision_blur),
            TestClient(app) as client,
        ):
            t4 = self._create_pothole_ticket(
                client,
                "Damaged bridge parapet wall near Godavari ghat entrance.",
            )
            dark_png_1 = _make_patterned_image("dark_one", fmt="PNG")
            dark_png_2 = _make_patterned_image("dark_two", fmt="PNG")

            res1 = client.post(
                f"/api/grievances/{t4['id']}/verify-repair",
                headers=self._headers(self.pwd_token),
                files={"after_photo": ("dark1.png", dark_png_1, "image/png")},
            )
            self.assertEqual(res1.status_code, 201, res1.text)
            b1 = res1.json()
            self.assertEqual(b1["verdict"], "NEEDS_MORE_EVIDENCE")
            self.assertEqual(b1["suspicious_signals_json"], [])
            uncertain_text = " ".join(b1["uncertain_signals_json"]).lower()
            self.assertIn("does not prove misconduct", uncertain_text)

            # Second distinct dark image must ALSO not falsely trigger perceptual reuse
            res2 = client.post(
                f"/api/grievances/{t4['id']}/verify-repair",
                headers=self._headers(self.pwd_token),
                files={"after_photo": ("dark2.png", dark_png_2, "image/png")},
            )
            self.assertEqual(res2.status_code, 201, res2.text)
            b2 = res2.json()
            self.assertEqual(b2["verdict"], "NEEDS_MORE_EVIDENCE")
            self.assertEqual(b2["suspicious_signals_json"], [])

            self.state["t4_id"] = t4["id"]
            self.state["v4_id"] = b2["verification_id"]

    def test_05_human_reviewer_gate_and_invalid_upload_rejection(self) -> None:
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            t1_id = int(self.state["t1_id"])  # type: ignore[arg-type]
            v1_id = str(self.state["v1_id"])
            v4_id = str(self.state["v4_id"])

            # Invalid non-image file is rejected cleanly with 400
            bad_upload = client.post(
                f"/api/grievances/{t1_id}/verify-repair",
                headers=self._headers(self.pwd_token),
                files={"after_photo": ("bad.txt", b"not a valid jpeg or png", "text/plain")},
            )
            self.assertEqual(bad_upload.status_code, 400)

            # Citizen & out-of-scope admin cannot review
            self.assertEqual(
                client.patch(
                    f"/api/verifications/{v1_id}/review",
                    headers=self._headers(self.citizen_token),
                    json={"human_decision": "APPROVED"},
                ).status_code,
                403,
            )
            self.assertEqual(
                client.patch(
                    f"/api/verifications/{v1_id}/review",
                    headers=self._headers(self.health_token),
                    json={"human_decision": "APPROVED"},
                ).status_code,
                404,
            )

            # Local body (non-District) cannot APPROVE verification even on its own ticket (403)
            local_approve_res = client.patch(
                f"/api/verifications/{v1_id}/review",
                headers=self._headers(self.pwd_token),
                json={"human_decision": "APPROVED"},
            )
            self.assertEqual(local_approve_res.status_code, 403, local_approve_res.text)

            # Request clearer evidence on dark photo verification
            rej_res = client.patch(
                f"/api/verifications/{v4_id}/review",
                headers=self._headers(self.district_token),
                json={
                    "human_decision": "REJECTED_REQUEST_REUPLOAD",
                    "reviewer_note": "Please retake photo in daylight.",
                },
            )
            self.assertEqual(rej_res.status_code, 200, rej_res.text)
            self.assertEqual(rej_res.json()["human_decision"], "REJECTED_REQUEST_REUPLOAD")
            self.assertEqual(rej_res.json()["grievance_status"], "In Progress")

            # Human reviewer approves v1_id -> sole path marking CLOSED
            app_res = client.patch(
                f"/api/verifications/{v1_id}/review",
                headers=self._headers(self.district_token),
                json={
                    "human_decision": "APPROVED",
                    "reviewer_note": "Verified on-site asphalt repair.",
                },
            )
            self.assertEqual(app_res.status_code, 200, app_res.text)
            app_body = app_res.json()
            self.assertEqual(app_body["human_decision"], "APPROVED")
            self.assertEqual(app_body["grievance_status"], "CLOSED")
            self.assertEqual(app_body["reviewed_by"], self.district_admin.email)

            # Listing verification history returns all entries cleanly
            hist = client.get(
                f"/api/grievances/{t1_id}/verifications",
                headers=self._headers(self.pwd_token),
            )
            self.assertEqual(hist.status_code, 200)
            self.assertGreaterEqual(len(hist.json()), 1)

            # Lower body (non-District) CANNOT resolve/close via PUT /grievance/{id}/status (403)
            lower_close = client.put(
                f"/grievance/{int(self.state['t4_id'])}/status",
                headers=self._headers(self.pwd_token),
                json={"status": "Resolved", "resolution_note": "Trying to self-resolve"},
            )
            self.assertEqual(lower_close.status_code, 403, lower_close.text)

            # Citizen replying on CLOSED ticket reopens & overwrites same ticket ID
            with SessionLocal() as db:
                district_notifs = (
                    db.query(models.NotificationLog)
                    .filter(
                        models.NotificationLog.grievance_id == t1_id,
                        models.NotificationLog.recipient_role == "DISTRICT_AUTHORITY",
                    )
                    .all()
                )
                citizen_notifs = (
                    db.query(models.NotificationLog)
                    .filter(
                        models.NotificationLog.grievance_id == t1_id,
                        models.NotificationLog.recipient_role == "CITIZEN",
                    )
                    .all()
                )
                self.assertGreaterEqual(len(district_notifs), 1)
                self.assertGreaterEqual(len(citizen_notifs), 1)

            reply_res = client.post(
                f"/api/grievances/{t1_id}/citizen-reply",
                headers=self._headers(self.citizen_token),
                json={
                    "message": "The road cracked again right next to the patched spot.",
                    "input_mode": "TEXT",
                    "language": "en",
                },
            )
            self.assertEqual(reply_res.status_code, 200, reply_res.text)
            reply_body = reply_res.json()
            self.assertTrue(reply_body["reopened"])
            self.assertNotIn(reply_body["status"], {"Resolved", "RESOLVED", "CLOSED"})
            self.assertEqual(reply_body["grievance_db_id"], t1_id)

            reopened_ticket = client.get(
                f"/grievance/{t1_id}",
                headers=self._headers(self.district_token),
            ).json()
            self.assertGreaterEqual(reopened_ticket["reopen_count"], 1)
            self.assertIsNone(reopened_ticket["resolved_at"])


if __name__ == "__main__":
    unittest.main()
