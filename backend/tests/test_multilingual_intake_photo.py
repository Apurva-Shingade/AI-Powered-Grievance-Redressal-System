"""Tests for multilingual Devanagari detection/triage and citizen before-photo multipart upload -> Field Verification."""

from __future__ import annotations

import io
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image, ImageDraw


BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

_TMP_DIR = tempfile.TemporaryDirectory()
os.environ["DATABASE_URL"] = f"sqlite:///{Path(_TMP_DIR.name) / 'lokvani_intake_photo_test.db'}"
os.environ["RATE_LIMIT_ENABLED"] = "false"

from app.auth import utils as auth_utils  # noqa: E402
from app.core.resilience import reset_all_rate_limiters  # noqa: E402
from app.db import models  # noqa: E402
from app.db.connection import SessionLocal, engine, initialize_database  # noqa: E402
from app.main import app  # noqa: E402
from app.services import field_verification  # noqa: E402
from app.services.authority_service import seed_default_authorities  # noqa: E402
from app.services.live_policy_manager import seed_policy_catalog_if_empty  # noqa: E402
from app.services.triage_service import classify_grievance, detect_language  # noqa: E402


def _make_sample_jpeg(seed: str = "before") -> bytes:
    img = Image.new("RGB", (320, 240), (72, 85, 99))
    draw = ImageDraw.Draw(img)
    if seed == "before":
        draw.ellipse((70, 90, 240, 190), fill=(120, 53, 15))
        draw.rectangle((16, 16, 304, 224), outline=(245, 158, 11), width=4)
    else:
        draw.rectangle((0, 0, 320, 240), fill=(30, 41, 59))
        for x in range(20, 290, 52):
            draw.rectangle((x, 112, x + 28, 124), fill=(248, 250, 252))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=90)
    return buf.getvalue()


class MultilingualAndCitizenPhotoTests(unittest.TestCase):
    citizen_token: str = ""
    admin_token: str = ""

    @classmethod
    def setUpClass(cls) -> None:
        initialize_database()
        with SessionLocal() as db:
            seed_default_authorities(db)
            seed_policy_catalog_if_empty(db)
            citizen = models.User(
                name="Asha Patil",
                email="asha.patil.intake@example.test",
                password_hash=auth_utils.hash_password("CitizenIntake#2026"),
                role=models.UserRole.user,
            )
            admin = models.User(
                name="Collector Reviewer",
                email="collector.intake@nanded.gov.in",
                password_hash=auth_utils.hash_password("AdminIntake#2026"),
                role=models.UserRole.admin,
            )
            db.add_all([citizen, admin])
            db.flush()
            db.add(models.UserAuthority(user_id=admin.id, authority_id="auth-district-collector"))
            db.commit()
            db.refresh(citizen)
            db.refresh(admin)
            cls.citizen_token = auth_utils.create_access_token(
                {"sub": citizen.email, "role": "user", "uid": citizen.id}
            )
            cls.admin_token = auth_utils.create_access_token(
                {"sub": admin.email, "role": "admin", "uid": admin.id}
            )
        reset_all_rate_limiters()

    @classmethod
    def tearDownClass(cls) -> None:
        engine.dispose()
        try:
            _TMP_DIR.cleanup()
        except Exception:
            pass

    def _headers(self, token: str) -> dict[str, str]:
        return {"Authorization": f"Bearer {token}"}

    def test_01_devanagari_detection_and_multilingual_ai_classify(self) -> None:
        hi_text = "सिविल अस्पताल रोड पर पिछले दो दिनों से कचरा और पानी की पाइपलाइन लीकेज की गंभीर समस्या है।"
        mr_text = "वजिराबाद चौकाजवळ पिण्याच्या पाण्याच्या पाइपलाइनमधून दुर्गंधीयुक्त पाणी गळती होत आहे."

        self.assertEqual(detect_language(hi_text, "en"), "hi")
        self.assertEqual(detect_language(mr_text, "en"), "mr")

        hi_triage = classify_grievance("सड़क पर बड़ा गड्ढा है और यातायात बाधित है।")
        self.assertEqual(hi_triage["tier"], "TYPE_2_AUTOMATED")
        self.assertEqual(hi_triage["category"], "Roads & Civil Patchwork")

        mr_triage = classify_grievance("माझ्या प्रभागात पथदिवे बंद आहेत आणि रात्री अंधार असतो.")
        self.assertEqual(mr_triage["tier"], "TYPE_2_AUTOMATED")
        self.assertEqual(mr_triage["category"], "Streetlights & Grid Maintenance")

        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            TestClient(app) as client,
        ):
            res_hi = client.post(
                "/ai/classify",
                json={"text": hi_text, "language": "en", "taluka": "Nanded"},
            )
            self.assertEqual(res_hi.status_code, 200, res_hi.text)
            body_hi = res_hi.json()
            self.assertEqual(body_hi["detected_language"], "hi")
            self.assertTrue(body_hi["localized_reasoning"])
            self.assertIsNotNone(body_hi.get("matched_policy_rule"))

            res_mr = client.post(
                "/ai/classify",
                json={"text": mr_text, "language": "mr", "taluka": "Nanded"},
            )
            self.assertEqual(res_mr.status_code, 200, res_mr.text)
            body_mr = res_mr.json()
            self.assertEqual(body_mr["detected_language"], "mr")
            self.assertTrue(body_mr["localized_action_plan"])

    def test_02_multipart_before_photo_attaches_and_enforces_antispook_reuse(self) -> None:
        before_bytes = _make_sample_jpeg("before")
        after_ok = _make_sample_jpeg("after")

        vision_stub = {
            "available": True,
            "visual_change_summary": "Advisory: Visual diff checked.",
            "scene_consistent": True,
            "repair_visible": True,
            "image_unclear_or_obstructed": False,
            "clarity_note": "",
        }

        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            patch.object(field_verification, "_compare_with_gemini_vision", return_value=vision_stub),
            TestClient(app) as client,
        ):
            bad_res = client.post(
                "/grievance/submit-with-photo",
                headers=self._headers(self.citizen_token),
                data={
                    "description": "वजिराबाद चौकाजवळ रस्ता खड्डा आहे.",
                    "ward": "Nanded",
                    "taluka": "Nanded",
                    "latitude": "19.1628",
                    "longitude": "77.3112",
                    "language": "mr",
                    "source": "Web Portal",
                },
                files={"evidence_photo": ("not-an-image.txt", b"hello world", "text/plain")},
            )
            self.assertEqual(bad_res.status_code, 400)

            submit_res = client.post(
                "/grievance/submit-with-photo",
                headers=self._headers(self.citizen_token),
                data={
                    "description": "Shivaji Nagar main road pothole near bus stop causing traffic hazard.",
                    "ward": "Nanded",
                    "taluka": "Nanded",
                    "latitude": "19.1628",
                    "longitude": "77.3112",
                    "language": "en",
                    "source": "Web Portal",
                },
                files={"evidence_photo": ("citizen_hole.jpg", before_bytes, "image/jpeg")},
            )
            self.assertEqual(submit_res.status_code, 201, submit_res.text)
            ticket = submit_res.json()
            self.assertTrue(ticket["before_photo_url"])
            self.assertEqual(ticket["before_photo_filename"], "citizen_hole.jpg")

            self.assertEqual(
                client.get(ticket["before_photo_url"], headers=self._headers(self.citizen_token)).status_code,
                200,
            )
            self.assertEqual(
                client.get(ticket["before_photo_url"], headers=self._headers(self.admin_token)).status_code,
                200,
            )
            self.assertEqual(client.get(ticket["before_photo_url"]).status_code, 401)

            spoof_res = client.post(
                f"/api/grievances/{ticket['grievance_id']}/verify-repair",
                headers=self._headers(self.admin_token),
                files={"after_photo": ("spoof.jpg", before_bytes, "image/jpeg")},
            )
            self.assertEqual(spoof_res.status_code, 201, spoof_res.text)
            spoof_body = spoof_res.json()
            self.assertEqual(spoof_body["verdict"], "SUSPICIOUS_HOLD")
            self.assertTrue(any("citizen's uploaded before photo" in s for s in spoof_body["suspicious_signals_json"]))

            valid_res = client.post(
                f"/api/grievances/{ticket['grievance_id']}/verify-repair",
                headers=self._headers(self.admin_token),
                files={"after_photo": ("after_fixed.jpg", after_ok, "image/jpeg")},
            )
            self.assertEqual(valid_res.status_code, 201, valid_res.text)
            valid_body = valid_res.json()
            self.assertTrue(valid_body["before_photo_url"])

    def test_03_colloquial_and_romanized_hindi_marathi_intake_and_location(self) -> None:
        from app.services.intake_service import draft_intake

        samples = [
            # (text, expected_lang, expected_tier, expected_category)
            ("माझ्या घरासमोर पाण्याची टाकी गळत आहे", "mr", "TYPE_2_AUTOMATED", "Water Supply & Drainage"),
            ("भावा रोड खराब झालाय लवकर दुरुस्त करा", "mr", "TYPE_2_AUTOMATED", "Roads & Civil Patchwork"),
            ("संध्याकाळपासून लाईट गेली आहे", "mr", "TYPE_2_AUTOMATED", "Streetlights & Grid Maintenance"),
            ("गल्लीत खूप घाण झाली आहे आणि दुर्गंधी येत आहे", "mr", "TYPE_2_AUTOMATED", "Sanitation & Solid Waste"),
            ("हमारे मोहल्ले में तीन दिन से लाइट नहीं आ रही", "hi", "TYPE_2_AUTOMATED", "Streetlights & Grid Maintenance"),
            ("मेरे घर के पास का ट्रांसफार्मर जल गया है", "hi", "TYPE_2_AUTOMATED", "Streetlights & Grid Maintenance"),
            ("Dp road vr pipeline futli", "mr", "TYPE_2_AUTOMATED", "Water Supply & Drainage"),
            ("rastyavr khadde aahet pani nahi", "mr", "TYPE_2_AUTOMATED", "Water Supply & Drainage"),
            ("hamare gali me sadak kharab hai jaldi thik karo", "hi", "TYPE_2_AUTOMATED", "Roads & Civil Patchwork"),
            ("रोड खराब है", "hi", "TYPE_2_AUTOMATED", "Roads & Civil Patchwork"),
            ("रुग्णालयात ऑक्सिजन नाही तातडीने मदत करा", "mr", "TYPE_1_SENSITIVE", "Hospital Negligence & Health"),
            ("माइक टेस्ट चाचणी", "mr", "TYPE_3_INVALID", "Needs Manual Review"),
            ("asdf qwerty testing", "en", "TYPE_3_INVALID", "Needs Manual Review"),
        ]
        for text, exp_lang, exp_tier, exp_cat in samples:
            self.assertEqual(detect_language(text, "en"), exp_lang, f"Language mismatch for: {text}")
            result = classify_grievance(text)
            self.assertEqual(result["tier"], exp_tier, f"Tier mismatch for {text}: {result}")
            self.assertEqual(result["category"], exp_cat, f"Category mismatch for {text}: {result}")

        # Ensure Marathi/Hindi postposition-after-noun location extraction marks draft ready_to_submit
        mr_draft = draft_intake(
            [{"role": "user", "content": "वजिराबाद चौकाजवळ रस्त्यावर खूप मोठे खड्डे झाले आहेत"}],
            "mr",
        )
        self.assertTrue(mr_draft["ready_to_submit"], f"Expected Marathi draft ready: {mr_draft}")
        self.assertEqual(mr_draft["missing_details"], [])

        hi_draft = draft_intake(
            [{"role": "user", "content": "वार्ड 4 में बिजली का खंभा टूट गया है"}],
            "hi",
        )
        self.assertTrue(hi_draft["ready_to_submit"], f"Expected Hindi draft ready: {hi_draft}")
        self.assertEqual(hi_draft["missing_details"], [])

    def test_04_hindi_and_marathi_translate_to_english_and_normalize_digits(self) -> None:
        from app.services.translation_service import translate_to_english

        with patch("app.services.translation_service.generate_intake_response", return_value=None):
            mr_res = translate_to_english(
                "वजिराबाद चौकाजवळ गेल्या ३ दिवसांपासून पाण्याची पाइपलाइन फुटली आहे आणि रस्त्यावर खड्डे आहेत.",
                "mr",
            )
            self.assertEqual(mr_res["detected_language"], "mr")
            self.assertTrue(mr_res["translation_applied"])
            self.assertEqual(mr_res["translation_method"], "offline_dictionary")
            mr_en = str(mr_res["english_text"])
            self.assertIn("3", mr_en)
            self.assertIn("water", mr_en.lower())
            self.assertIn("pipeline", mr_en.lower())
            self.assertIn("potholes", mr_en.lower())
            self.assertIn("Vazirabad", mr_en)

            hi_res = translate_to_english(
                "वार्ड ४ में सड़क पर बड़ा गड्ढा है और पिछले २ दिनों से बिजली नहीं है।",
                "hi",
            )
            self.assertEqual(hi_res["detected_language"], "hi")
            self.assertTrue(hi_res["translation_applied"])
            hi_en = str(hi_res["english_text"])
            self.assertIn("4", hi_en)
            self.assertIn("2", hi_en)
            self.assertIn("pothole", hi_en.lower())
            self.assertIn("electricity", hi_en.lower())

        # End-to-end: /ai/classify + POST /grievances dispatch English to authority & preserve original Marathi/Hindi
        with (
            patch("app.main.seed_mock_grievance_history_if_empty", return_value=0),
            patch("app.services.translation_service.generate_intake_response", return_value=None),
            TestClient(app) as client,
        ):
            raw_mr = "वजिराबाद चौकाजवळ ३ दिवसांपासून पाण्याची पाइपलाइन फुटली आहे"
            c_res = client.post(
                "/ai/classify",
                json={"text": raw_mr, "language": "mr", "taluka": "Nanded"},
            )
            self.assertEqual(c_res.status_code, 200, c_res.text)
            c_body = c_res.json()
            self.assertTrue(c_body["translation_applied"])
            self.assertEqual(c_body["original_text"], raw_mr)
            self.assertIn("water", c_body["english_text"].lower())
            self.assertIn("3", c_body["english_text"])

            s_res = client.post(
                "/grievances",
                headers=self._headers(self.citizen_token),
                json={
                    "description": raw_mr,
                    "ward": "Nanded",
                    "taluka": "Nanded",
                    "latitude": 19.1628,
                    "longitude": 77.3112,
                    "language": "mr",
                    "source": "Voice Dictation",
                },
            )
            self.assertEqual(s_res.status_code, 201, s_res.text)
            ticket = s_res.json()
            # Authority receives English text as primary description
            self.assertTrue(ticket["translation_applied"])
            self.assertIn("water", ticket["description"].lower())
            self.assertIn("pipeline", ticket["description"].lower())
            self.assertIn("3", ticket["description"])
            # Original Marathi verbatim transcript is preserved!
            self.assertEqual(ticket["original_description"], raw_mr)
            self.assertTrue(
                any(ev["event_type"] == "COMPLAINT_TRANSLATED" for ev in ticket["events"])
            )


if __name__ == "__main__":
    unittest.main()
