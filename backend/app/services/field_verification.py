"""Field Verification & Anti-Spoofing Service (EXIF, SHA-256/pHash reuse, Gemini 2.5 Flash Vision, Human Review Gate)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import io
import json
import logging
import math
import os
import re
import secrets
import time
from typing import Any, Optional

from fastapi import HTTPException
from google.genai import types
import imagehash
import numpy as np
from PIL import ExifTags, Image, ImageOps, UnidentifiedImageError
from sqlalchemy.orm import Session, joinedload

from app import config
from app.core.resilience import BulkheadFullError, CircuitOpenError, external_ai_bulkhead
from app.db import models
from app.services.gemini_service import _gemini_breaker, _get_genai_client
from app.services.incident_service import (
    _float_or_none,
    _naive_utc,
    format_incident_code,
    format_ticket_code,
    haversine_distance,
    propagate_incident_status,
)
from app.services import observability_service
from app.services.observability_service import observe_policy, redact_pii
from app.services.task_orchestrator import assert_parent_can_close


logger = logging.getLogger("lokvani.field_verification")

MAX_PHOTO_BYTES = 8 * 1024 * 1024  # 8 MB per officer verification upload
MAX_CITIZEN_PHOTO_BYTES = 5 * 1024 * 1024  # 5 MB per citizen evidence upload
_PREVIEW_MAX_SIDE = 960
_PHASH_GLOBAL_THRESHOLD = 10
_PHASH_CROP_THRESHOLD = 8
_EXIF_DATETIME_FORMATS = (
    "%Y:%m:%d %H:%M:%S",
    "%Y-%m-%d %H:%M:%S",
    "%Y:%m:%d %H:%M:%S%z",
    "%Y-%m-%dT%H:%M:%S",
    "%Y-%m-%dT%H:%M:%S%z",
)


@dataclass
class _ImageAnalysis:
    sha256: str
    phash_packed: str
    global_phash: str
    center_phash: str
    dhash: str
    has_structure: bool
    is_low_clarity: bool
    clarity_reason: Optional[str]
    exif_timestamp: Optional[datetime]
    exif_lat: Optional[float]
    exif_lng: Optional[float]
    preview_bytes: bytes
    preview_mime: str = "image/webp"


def format_verification_code(numeric_id: int) -> str:
    return f"VER-{int(numeric_id):04d}"


def _gps_tuple_to_decimal(coords: Any, ref: Any) -> Optional[float]:
    try:
        if isinstance(coords, (int, float)):
            dec = float(coords)
        else:
            parts = list(coords)
            if len(parts) < 3:
                return None

            def _to_float(val: Any) -> float:
                if isinstance(val, (tuple, list)) and len(val) == 2:
                    denom = float(val[1])
                    return float(val[0]) / denom if denom != 0 else 0.0
                return float(val)

            deg = _to_float(parts[0])
            minutes = _to_float(parts[1])
            seconds = _to_float(parts[2])
            dec = deg + (minutes / 60.0) + (seconds / 3600.0)

        ref_str = str(ref or "").strip().upper()
        if ref_str in {"S", "W"}:
            dec = -abs(dec)
        elif ref_str in {"N", "E"}:
            dec = abs(dec)
        return dec if math.isfinite(dec) else None
    except Exception:
        return None


def _parse_datetime_string(raw: Any) -> Optional[datetime]:
    if raw is None:
        return None
    if isinstance(raw, datetime):
        return _naive_utc(raw)
    text = str(raw).strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed_iso = datetime.fromisoformat(text)
        return _naive_utc(parsed_iso)
    except ValueError:
        pass
    for fmt in _EXIF_DATETIME_FORMATS:
        try:
            return _naive_utc(datetime.strptime(text, fmt))
        except ValueError:
            continue
    return None


def _extract_exif_metadata(img: Image.Image) -> tuple[Optional[datetime], Optional[float], Optional[float]]:
    """Safely extract DateTimeOriginal and GPS lat/lng from EXIF without ever crashing."""
    timestamp: Optional[datetime] = None
    lat: Optional[float] = None
    lng: Optional[float] = None

    try:
        exif = img.getexif()
        if not exif:
            return None, None, None

        exif_ifd = {}
        try:
            exif_ifd = exif.get_ifd(ExifTags.IFD.Exif) or {}
        except Exception:
            exif_ifd = {}

        for candidate in (
            exif_ifd.get(36867),  # DateTimeOriginal
            exif_ifd.get(36868),  # DateTimeDigitized
            exif.get(36867),
            exif.get(306),        # DateTime
        ):
            parsed = _parse_datetime_string(candidate)
            if parsed is not None:
                timestamp = parsed
                break

        gps_ifd = {}
        try:
            gps_ifd = exif.get_ifd(ExifTags.IFD.GPSInfo) or {}
        except Exception:
            gps_ifd = {}
        if not gps_ifd and isinstance(exif.get(34853), dict):
            gps_ifd = exif.get(34853) or {}

        if gps_ifd:
            parsed_lat = _gps_tuple_to_decimal(gps_ifd.get(2), gps_ifd.get(1))
            parsed_lng = _gps_tuple_to_decimal(gps_ifd.get(4), gps_ifd.get(3))
            if (
                parsed_lat is not None
                and parsed_lng is not None
                and -90.0 <= parsed_lat <= 90.0
                and -180.0 <= parsed_lng <= 180.0
            ):
                lat = round(parsed_lat, 7)
                lng = round(parsed_lng, 7)
    except Exception:
        return None, None, None

    return timestamp, lat, lng


def _analyze_image_bytes(
    raw_bytes: bytes,
    *,
    label: str,
    max_bytes: int = MAX_PHOTO_BYTES,
) -> _ImageAnalysis:
    if not raw_bytes:
        raise HTTPException(status_code=400, detail=f"Uploaded {label} photo is empty.")
    if len(raw_bytes) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"{label.capitalize()} photo exceeds maximum allowed size ({max_bytes // (1024 * 1024)} MB).",
        )

    sha256_hex = hashlib.sha256(raw_bytes).hexdigest()
    try:
        with Image.open(io.BytesIO(raw_bytes)) as opened:
            opened.verify()
        with Image.open(io.BytesIO(raw_bytes)) as src:
            exif_ts, exif_lat, exif_lng = _extract_exif_metadata(src)
            rgb = ImageOps.exif_transpose(src).convert("RGB")
            rgb.load()
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Uploaded {label} file could not be decoded as a supported image (JPEG, PNG, or WEBP).",
        ) from exc

    # Perceptual fingerprints (global pHash + center 70% crop pHash + global dHash)
    global_phash = str(imagehash.phash(rgb, hash_size=8))
    w, h = rgb.size
    if w >= 20 and h >= 20:
        crop_box = (int(w * 0.15), int(h * 0.15), int(w * 0.85), int(h * 0.85))
        center_img = rgb.crop(crop_box)
        center_phash = str(imagehash.phash(center_img, hash_size=8))
    else:
        center_phash = global_phash
    global_dhash = str(imagehash.dhash(rgb, hash_size=8))
    packed_hash = f"{global_phash}:{center_phash}:{global_dhash}"[:64]

    # Clarity & structural entropy diagnostics
    gray = rgb.convert("L").resize((160, 160), Image.Resampling.BILINEAR)
    arr = np.asarray(gray, dtype=np.float32)
    mean_luma = float(np.mean(arr))
    luma_std = float(np.std(arr))
    dx = np.abs(np.diff(arr, axis=1))
    dy = np.abs(np.diff(arr, axis=0))
    sharpness = float((np.mean(dx) + np.mean(dy)) / 2.0)
    sharp_p95 = float(max(np.percentile(dx, 95), np.percentile(dy, 95)))

    has_structure = luma_std >= 6.0 and sharpness >= 1.5
    clarity_reason: Optional[str] = None
    if mean_luma < 32.0:
        clarity_reason = "Image is too dark/underexposed to verify physical details reliably"
    elif mean_luma > 246.0:
        clarity_reason = "Image is severely overexposed/washed out to verify physical details reliably"
    elif (sharp_p95 < 5.0 and sharpness < 1.5) or luma_std < 6.0:
        clarity_reason = "Image appears too blurry or lacks visible surface detail for clear verification"

    # Store resized, compressed WebP bytes cleanly after EXIF metadata & fingerprints are extracted
    preview_img = rgb.copy()
    preview_img.thumbnail((_PREVIEW_MAX_SIDE, _PREVIEW_MAX_SIDE), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    preview_img.save(buf, format="WEBP", quality=82, method=4)
    preview_bytes = buf.getvalue()

    return _ImageAnalysis(
        sha256=sha256_hex,
        phash_packed=packed_hash,
        global_phash=global_phash,
        center_phash=center_phash,
        dhash=global_dhash,
        has_structure=has_structure,
        is_low_clarity=clarity_reason is not None,
        clarity_reason=clarity_reason,
        exif_timestamp=exif_ts,
        exif_lat=exif_lat,
        exif_lng=exif_lng,
        preview_bytes=preview_bytes,
        preview_mime="image/webp",
    )


def analyze_citizen_before_photo(raw_bytes: bytes, filename: Optional[str] = None) -> dict[str, Any]:
    """Validate and fingerprint a citizen-uploaded evidence photo as baseline before_photo."""
    info = _analyze_image_bytes(
        raw_bytes,
        label="before evidence",
        max_bytes=MAX_CITIZEN_PHOTO_BYTES,
    )
    safe_name = os.path.basename((filename or "").strip())[:220] or "citizen_before.jpg"
    return {
        "sha256": info.sha256,
        "phash_packed": info.phash_packed,
        "preview_bytes": info.preview_bytes,
        "preview_mime": info.preview_mime,
        "filename": safe_name,
        "exif_timestamp": info.exif_timestamp,
        "exif_lat": info.exif_lat,
        "exif_lng": info.exif_lng,
    }


def _unpack_phash(packed: Optional[str]) -> tuple[Optional[str], Optional[str], Optional[str]]:
    if not packed:
        return None, None, None
    parts = [p.strip() for p in str(packed).split(":") if p.strip()]
    g = parts[0] if len(parts) >= 1 else None
    c = parts[1] if len(parts) >= 2 else None
    d = parts[2] if len(parts) >= 3 else None
    return g, c, d


def _hex_hamming(h1: Optional[str], h2: Optional[str]) -> Optional[int]:
    if not h1 or not h2 or len(h1) != len(h2):
        return None
    try:
        return int(imagehash.hex_to_hash(h1) - imagehash.hex_to_hash(h2))
    except Exception:
        return None


def _is_nontrivial_hash(hex_hash: Optional[str]) -> bool:
    if not hex_hash:
        return False
    try:
        val = int(hex_hash, 16)
    except ValueError:
        return False
    bits = val.bit_count()
    total_bits = len(hex_hash) * 4
    return 4 <= bits <= (total_bits - 4)


def _perceptual_match_reason(incoming: _ImageAnalysis, existing_packed: Optional[str]) -> Optional[str]:
    if not incoming.has_structure or not existing_packed:
        return None
    ex_global, ex_center, ex_dhash = _unpack_phash(existing_packed)
    if not _is_nontrivial_hash(incoming.global_phash) and not _is_nontrivial_hash(incoming.dhash):
        return None

    if _is_nontrivial_hash(ex_global):
        dist_g = _hex_hamming(incoming.global_phash, ex_global)
        if dist_g is not None and dist_g <= _PHASH_GLOBAL_THRESHOLD:
            return f"perceptual hash match (distance {dist_g}/64)"
        dist_crop_in = _hex_hamming(incoming.center_phash, ex_global)
        if dist_crop_in is not None and dist_crop_in <= _PHASH_CROP_THRESHOLD:
            return f"zoomed/padded perceptual match (crop distance {dist_crop_in}/64)"

    if _is_nontrivial_hash(ex_center):
        dist_crop_ex = _hex_hamming(incoming.global_phash, ex_center)
        if dist_crop_ex is not None and dist_crop_ex <= _PHASH_CROP_THRESHOLD:
            return f"cropped copy match against earlier center region (distance {dist_crop_ex}/64)"

    if _is_nontrivial_hash(ex_dhash) and _is_nontrivial_hash(incoming.dhash):
        dist_d = _hex_hamming(incoming.dhash, ex_dhash)
        if dist_d is not None and dist_d <= 8:
            return f"structural gradient hash match (dHash distance {dist_d}/64)"

    return None


def _compare_with_gemini_vision(
    *,
    grievance: models.Grievance,
    before_bytes: Optional[bytes],
    after_bytes: bytes,
) -> dict[str, Any]:
    """Call Gemini 2.5 Flash Vision (advisory only) to summarize physical visual change."""
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return {
            "available": False,
            "visual_change_summary": (
                "Advisory automated vision comparison was skipped because GEMINI_API_KEY is not configured; "
                "all cryptographic, perceptual hash, EXIF, and geospatial checks completed — human inspection required."
            ),
            "scene_consistent": None,
            "repair_visible": None,
            "image_unclear_or_obstructed": False,
            "clarity_note": "",
        }

    prompt_text = (
        "You are an ADVISORY civic repair verification assistant helping a human government reviewer.\n"
        "Strict policy: You must NEVER auto-approve, verify as genuine, or close a grievance. Do not accuse any officer of fraud.\n"
        "Inspect the submitted photo(s) alongside the original complaint and return ONLY a compact JSON object with keys:\n"
        '  "visual_change_summary": string (1-3 plain-English sentences describing what physically changed or appears in the after photo),\n'
        '  "scene_consistent": boolean or null (whether background/environment appears consistent with before photo/complaint; null if only one photo or unclear),\n'
        '  "repair_visible": boolean or null (whether completed repair work matching the complaint is visible),\n'
        '  "image_unclear_or_obstructed": boolean (true if blurry, dark, blocked, or hard to inspect),\n'
        '  "clarity_note": string (short neutral note if image_unclear_or_obstructed is true, else "").\n\n'
        f"Complaint Category: {grievance.category or 'Civic Maintenance'}\n"
        f"Ward / Region: {(grievance.triage.ward if grievance.triage else None) or grievance.region or 'Nanded'}\n"
        f"Complaint Description: {(grievance.description or '')[:600]}\n"
        f"Photos attached: {'BEFORE + AFTER' if before_bytes else 'AFTER ONLY'}\n"
    )

    contents: list[Any] = [prompt_text]
    if before_bytes:
        contents.append("BEFORE (Original Complaint Photo):")
        contents.append(types.Part.from_bytes(data=before_bytes, mime_type="image/jpeg"))
    contents.append("AFTER (Officer Repair Proof Photo):")
    contents.append(types.Part.from_bytes(data=after_bytes, mime_type="image/jpeg"))

    model_name = config.GEMINI_MODEL

    def _invoke() -> str:
        client = _get_genai_client(api_key)
        last_exc: Exception | None = None
        for attempt in range(2):
            try:
                response = client.models.generate_content(
                    model=model_name,
                    contents=contents,
                    config=types.GenerateContentConfig(
                        temperature=0.1,
                        response_mime_type="application/json",
                    ),
                )
                return (getattr(response, "text", None) or "").strip()
            except Exception as exc:
                last_exc = exc
                if attempt == 0:
                    time.sleep(0.25)
        if last_exc is not None:
            raise last_exc
        return ""

    try:
        raw_text = external_ai_bulkhead.run(
            lambda: _gemini_breaker.call(_invoke),
            timeout_seconds=12.0,
        )
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_text.strip(), flags=re.IGNORECASE)
        parsed = json.loads(cleaned)
        if not isinstance(parsed, dict):
            raise ValueError("Non-object vision response")
        summary = str(parsed.get("visual_change_summary") or "").strip()[:800]
        return {
            "available": True,
            "visual_change_summary": summary
            or "Advisory visual review completed; inspect photos side-by-side before final approval.",
            "scene_consistent": (
                bool(parsed["scene_consistent"])
                if isinstance(parsed.get("scene_consistent"), bool)
                else None
            ),
            "repair_visible": (
                bool(parsed["repair_visible"])
                if isinstance(parsed.get("repair_visible"), bool)
                else None
            ),
            "image_unclear_or_obstructed": bool(parsed.get("image_unclear_or_obstructed", False)),
            "clarity_note": str(parsed.get("clarity_note") or "").strip()[:300],
        }
    except (CircuitOpenError, BulkheadFullError, Exception) as exc:
        logger.warning("gemini_vision_compare_fallback err=%s", type(exc).__name__)
        return {
            "available": False,
            "visual_change_summary": (
                "Advisory automated vision comparison could not complete cleanly; "
                "physical hash, EXIF, and GPS checks ran normally — human side-by-side inspection required."
            ),
            "scene_consistent": None,
            "repair_visible": None,
            "image_unclear_or_obstructed": False,
            "clarity_note": "",
        }


def verification_to_payload(row: models.RepairVerification) -> dict[str, Any]:
    grievance = row.grievance
    return {
        "id": row.id,
        "verification_id": row.verification_id,
        "grievance_id": row.grievance_id,
        "ticket_id": format_ticket_code(row.grievance_id),
        "grievance_status": grievance.status if grievance else "HUMAN_VERIFICATION_REQUIRED",
        "before_photo_url": row.before_photo_url,
        "after_photo_url": row.after_photo_url,
        "before_sha256": row.before_sha256,
        "after_sha256": row.after_sha256,
        "before_phash": row.before_phash,
        "after_phash": row.after_phash,
        "exif_timestamp": row.exif_timestamp,
        "exif_lat": row.exif_lat,
        "exif_lng": row.exif_lng,
        "distance_from_complaint_meters": row.distance_from_complaint_meters,
        "verdict": row.verdict,
        "matched_signals_json": list(row.matched_signals_json or []),
        "suspicious_signals_json": list(row.suspicious_signals_json or []),
        "uncertain_signals_json": list(row.uncertain_signals_json or []),
        "visual_change_summary": row.visual_change_summary,
        "scene_consistent": row.scene_consistent,
        "human_decision": row.human_decision,
        "advisory_only": True,
        "advisory_note": "Advisory Only — AI assessment alone cannot prove a repair happened",
        "reviewer_note": row.reviewer_note,
        "reviewed_by": row.reviewed_by,
        "reviewed_at": row.reviewed_at,
        "submitted_by": row.submitted_by,
        "langfuse_trace_id": row.langfuse_trace_id,
        "langfuse_trace_url": row.langfuse_trace_url,
        "created_at": row.created_at,
    }


def run_repair_verification(
    db: Session,
    *,
    grievance: models.Grievance,
    after_photo_bytes: bytes,
    before_photo_bytes: Optional[bytes] = None,
    fallback_lat: Optional[float] = None,
    fallback_lng: Optional[float] = None,
    fallback_captured_at: Optional[str] = None,
    actor_email: str,
    actor_user_id: Optional[int] = None,
) -> models.RepairVerification:
    """Execute EXIF, hash reuse, geospatial, and advisory Vision checks without ever auto-closing."""
    after_info = _analyze_image_bytes(after_photo_bytes, label="after")
    before_info = (
        _analyze_image_bytes(before_photo_bytes, label="before")
        if before_photo_bytes is not None
        else None
    )

    matched_signals: list[str] = []
    suspicious_signals: list[str] = []
    uncertain_signals: list[str] = []

    # Resolve previous baseline before-photo from existing verifications if omitted on re-upload
    prior_rows = (
        db.query(models.RepairVerification)
        .order_by(models.RepairVerification.created_at.desc(), models.RepairVerification.id.desc())
        .all()
    )
    same_case_prior_before = next(
        (
            r
            for r in prior_rows
            if r.grievance_id == grievance.id and r.before_photo_bytes is not None
        ),
        None,
    )
    citizen_before_bytes = getattr(grievance, "before_photo_bytes", None)
    citizen_before_sha256 = getattr(grievance, "before_photo_sha256", None)
    citizen_before_phash = getattr(grievance, "before_photo_phash", None)
    citizen_before_mime = getattr(grievance, "before_photo_mime", None)

    # 1. Reuse & Cropped-Copy Anti-Spoofing Checks
    reuse_found = False
    if before_info is not None:
        if after_info.sha256 == before_info.sha256:
            suspicious_signals.append(
                "After photo is an exact duplicate of the uploaded before photo (SHA-256 match)."
            )
            reuse_found = True
        else:
            crop_msg = _perceptual_match_reason(after_info, before_info.phash_packed)
            if crop_msg:
                suspicious_signals.append(
                    f"After photo appears reused or cropped from the before photo ({crop_msg})."
                )
                reuse_found = True
    elif same_case_prior_before is not None:
        if after_info.sha256 == same_case_prior_before.before_sha256:
            suspicious_signals.append(
                f"After photo is an exact duplicate of the baseline before photo ({same_case_prior_before.verification_id})."
            )
            reuse_found = True
        else:
            crop_msg = _perceptual_match_reason(after_info, same_case_prior_before.before_phash)
            if crop_msg:
                suspicious_signals.append(
                    f"After photo appears reused or cropped from the baseline before photo ({crop_msg})."
                )
                reuse_found = True
    elif citizen_before_bytes is not None:
        if citizen_before_sha256 and after_info.sha256 == citizen_before_sha256:
            suspicious_signals.append(
                "After photo is an exact duplicate of the citizen's uploaded before photo (SHA-256 match)."
            )
            reuse_found = True
        else:
            crop_msg = _perceptual_match_reason(after_info, citizen_before_phash)
            if crop_msg:
                suspicious_signals.append(
                    f"After photo appears reused or cropped from the citizen's uploaded before photo ({crop_msg})."
                )
                reuse_found = True

    if not reuse_found:
        for prev in prior_rows:
            prev_ticket = format_ticket_code(prev.grievance_id)
            if after_info.sha256 == prev.after_sha256 or (prev.before_sha256 and after_info.sha256 == prev.before_sha256):
                suspicious_signals.append(
                    f"Reused photo detected: exact SHA-256 match with {prev.verification_id} on {prev_ticket}."
                )
                reuse_found = True
                break
            match_after = _perceptual_match_reason(after_info, prev.after_phash)
            match_before = _perceptual_match_reason(after_info, prev.before_phash) if not match_after else None
            matched_reason = match_after or match_before
            if matched_reason:
                suspicious_signals.append(
                    f"Potential cropped or resized reuse detected: {matched_reason} against {prev.verification_id} ({prev_ticket})."
                )
                reuse_found = True
                break

    if not reuse_found:
        matched_signals.append("No duplicate or cropped photo reuse detected across historical verifications.")

    # 1b. Enforce V3+ paired-photo `evidence_mode=before_after` rule cleanly
    if (
        (getattr(grievance, "evidence_mode", None) or "").lower() == "before_after"
        and before_info is None
        and same_case_prior_before is None
        and citizen_before_bytes is None
    ):
        uncertain_signals.append(
            "Policy evidence_mode=before_after requires paired before and after photos — upload the before photo alongside after proof; this does not prove misconduct."
        )

    # 2. Image Clarity Check (strictly uncertain_signals, never false accusation)
    if after_info.is_low_clarity and after_info.clarity_reason:
        uncertain_signals.append(
            f"{after_info.clarity_reason} — request more evidence; does not prove misconduct or cheating."
        )

    # 3. Geospatial Location Check (EXIF first, optional fallback coords; complaint GPS or citizen photo EXIF GPS)
    complaint_lat = _float_or_none(grievance.latitude)
    if complaint_lat is None:
        complaint_lat = _float_or_none(getattr(grievance, "before_photo_lat", None))
    complaint_lng = _float_or_none(grievance.longitude)
    if complaint_lng is None:
        complaint_lng = _float_or_none(getattr(grievance, "before_photo_lng", None))
    effective_lat = after_info.exif_lat
    effective_lng = after_info.exif_lng
    used_fallback_coords = False
    if effective_lat is None or effective_lng is None:
        if (
            fallback_lat is not None
            and fallback_lng is not None
            and -90.0 <= fallback_lat <= 90.0
            and -180.0 <= fallback_lng <= 180.0
        ):
            effective_lat = round(float(fallback_lat), 7)
            effective_lng = round(float(fallback_lng), 7)
            used_fallback_coords = True

    distance_meters: Optional[float] = None
    if effective_lat is not None and effective_lng is not None and complaint_lat is not None and complaint_lng is not None:
        distance_km = haversine_distance(complaint_lat, complaint_lng, effective_lat, effective_lng)
        distance_meters = round(distance_km * 1000.0, 1)
        if distance_meters <= 150.0:
            if used_fallback_coords:
                matched_signals.append(
                    f"Device fallback coordinates within 150m of complaint ({distance_meters:.0f}m away)."
                )
                uncertain_signals.append(
                    "EXIF GPS metadata missing in image file (evaluated optional fallback coordinates) — request more evidence; does not prove misconduct or cheating."
                )
            else:
                matched_signals.append(
                    f"EXIF GPS verified within 150m of complaint location ({distance_meters:.0f}m away)."
                )
        elif distance_meters > 500.0:
            suspicious_signals.append(
                f"Photo taken {distance_km:.2f} km ({distance_meters:.0f}m) away from complaint location."
            )
        else:
            uncertain_signals.append(
                f"Photo taken {distance_meters:.0f}m from complaint coordinates (150m–500m margin) — request more evidence; does not prove misconduct or cheating."
            )
    else:
        if complaint_lat is None or complaint_lng is None:
            uncertain_signals.append(
                "Original complaint lacks GPS coordinates — distance check skipped; request more evidence; does not prove misconduct or cheating."
            )
        else:
            uncertain_signals.append(
                "Missing GPS metadata — request more evidence; does not prove misconduct or cheating."
            )

    # 4. Timestamp Check (EXIF DateTimeOriginal first, optional fallback captured_at)
    effective_ts = after_info.exif_timestamp
    used_fallback_ts = False
    if effective_ts is None and fallback_captured_at:
        parsed_fb_ts = _parse_datetime_string(fallback_captured_at)
        if parsed_fb_ts is not None:
            effective_ts = parsed_fb_ts
            used_fallback_ts = True

    complaint_created = _naive_utc(grievance.created_at) or datetime.utcnow()
    if effective_ts is not None:
        if effective_ts < complaint_created:
            suspicious_signals.append(
                f"Captured timestamp ({effective_ts.isoformat(timespec='minutes')}Z) predates complaint filing ({complaint_created.isoformat(timespec='minutes')}Z)."
            )
        else:
            if used_fallback_ts:
                matched_signals.append(
                    f"Fallback capture timestamp ({effective_ts.isoformat(timespec='minutes')}Z) occurs after complaint filing."
                )
                uncertain_signals.append(
                    "EXIF timestamp metadata missing — request more evidence; does not prove misconduct or cheating."
                )
            else:
                matched_signals.append(
                    f"EXIF timestamp verified after complaint filing ({effective_ts.isoformat(timespec='minutes')}Z)."
                )
    else:
        uncertain_signals.append(
            "Missing timestamp metadata — request more evidence; does not prove misconduct or cheating."
        )

    # 5. Gemini 2.5 Flash Vision Comparison (Advisory Only) + Langfuse Observability Trace
    compare_before_bytes = (
        before_info.preview_bytes
        if before_info is not None
        else (
            same_case_prior_before.before_photo_bytes
            if same_case_prior_before
            else citizen_before_bytes
        )
    )
    triage_tier = grievance.triage.tier if grievance.triage else "TYPE_2_AUTOMATED"
    trace_seed = f"ver-{grievance.id}-{after_info.sha256[:12]}-{secrets.token_hex(8)}"

    with observe_policy(
        operation="field_verification.verify_repair",
        seed=trace_seed,
        category=grievance.category,
        tier=triage_tier,
    ) as telemetry:
        vision_res = _compare_with_gemini_vision(
            grievance=grievance,
            before_bytes=compare_before_bytes,
            after_bytes=after_info.preview_bytes,
        )

        visual_summary = vision_res["visual_change_summary"]
        scene_consistent = vision_res.get("scene_consistent")
        if vision_res.get("image_unclear_or_obstructed"):
            note = vision_res.get("clarity_note") or "Submitted repair image is blurry, obstructed, or unclear"
            uncertain_signals.append(
                f"{note} — request more evidence; does not prove misconduct or cheating."
            )
        elif scene_consistent is False and compare_before_bytes is not None:
            suspicious_signals.append(
                "Gemini Vision advisory flagged background/scene inconsistency between before and after photos — requires human check."
            )
        elif scene_consistent is True:
            matched_signals.append(
                "Visual comparison indicates scene background consistency with repair progress (Advisory only)."
            )
        elif not vision_res.get("available"):
            uncertain_signals.append(
                "Automated Vision model comparison unavailable — human side-by-side comparison required; request more evidence; does not prove misconduct or cheating."
            )

        # 6. Deterministic Verdict (AI never auto-closes!)
        if suspicious_signals:
            verdict = "SUSPICIOUS_HOLD"
        elif uncertain_signals:
            verdict = "NEEDS_MORE_EVIDENCE"
        else:
            verdict = "PLAUSIBLE_FOR_REVIEW"

        # Log PII-redacted Vision & Verdict span to Langfuse if active
        lf_client = observability_service._get_client()
        trace_id = telemetry.get("trace_id")
        if lf_client is not None and trace_id:
            try:
                safe_summary = redact_pii(visual_summary)
                with lf_client.start_as_current_observation(
                    as_type="generation",
                    name="gemini-vision.compare",
                    model=config.GEMINI_MODEL,
                    input={
                        "ticket_id": format_ticket_code(grievance.id),
                        "category": grievance.category,
                        "has_before_photo": compare_before_bytes is not None,
                        "has_exif_gps": after_info.exif_lat is not None,
                        "has_exif_timestamp": after_info.exif_timestamp is not None,
                    },
                    output={
                        "verdict": verdict,
                        "advisory_only": True,
                        "scene_consistent": scene_consistent,
                        "matched_count": len(matched_signals),
                        "suspicious_count": len(suspicious_signals),
                        "uncertain_count": len(uncertain_signals),
                        "visual_change_summary": safe_summary,
                    },
                    metadata={"human_review_required": True},
                    trace_context={"trace_id": trace_id},
                ):
                    pass
            except Exception:
                pass

    # Persist row with temporary code, flush to obtain integer ID -> canonical VER-XXXX
    temp_code = f"VER-TMP-{secrets.token_hex(6).upper()}"
    row = models.RepairVerification(
        verification_id=temp_code,
        grievance_id=grievance.id,
        before_photo_url=None,
        after_photo_url="/api/verifications/pending/photo/after",
        before_sha256=(
            before_info.sha256
            if before_info is not None
            else (
                same_case_prior_before.before_sha256
                if same_case_prior_before
                else citizen_before_sha256
            )
        ),
        after_sha256=after_info.sha256,
        before_phash=(
            before_info.phash_packed
            if before_info is not None
            else (
                same_case_prior_before.before_phash
                if same_case_prior_before
                else citizen_before_phash
            )
        ),
        after_phash=after_info.phash_packed,
        before_photo_bytes=(
            before_info.preview_bytes
            if before_info is not None
            else (
                same_case_prior_before.before_photo_bytes
                if same_case_prior_before
                else citizen_before_bytes
            )
        ),
        after_photo_bytes=after_info.preview_bytes,
        before_mime_type=(
            before_info.preview_mime
            if before_info is not None
            else (
                same_case_prior_before.before_mime_type
                if same_case_prior_before
                else citizen_before_mime
            )
        ),
        after_mime_type=after_info.preview_mime,
        exif_timestamp=effective_ts,
        exif_lat=effective_lat,
        exif_lng=effective_lng,
        distance_from_complaint_meters=distance_meters,
        verdict=verdict,
        matched_signals_json=matched_signals,
        suspicious_signals_json=suspicious_signals,
        uncertain_signals_json=uncertain_signals,
        visual_change_summary=visual_summary,
        scene_consistent=scene_consistent,
        human_decision="PENDING",
        submitted_by=actor_email,
        langfuse_trace_id=telemetry.get("trace_id"),
        langfuse_trace_url=telemetry.get("trace_url"),
    )
    db.add(row)
    db.flush()

    canonical_code = format_verification_code(row.id)
    row.verification_id = canonical_code
    row.after_photo_url = f"/api/verifications/{canonical_code}/photo/after"
    if row.before_photo_bytes is not None:
        row.before_photo_url = f"/api/verifications/{canonical_code}/photo/before"

    # Keep grievance held for human verification (AI assessment alone NEVER closes the case)
    previous_status = grievance.status
    grievance.status = "HUMAN_VERIFICATION_REQUIRED"
    if grievance.triage is not None:
        grievance.triage.resolved_at = None

    membership = grievance.incident_membership
    root_inc_id = membership.root_incident_id if membership else grievance.root_incident_id
    if membership and membership.root_incident:
        membership.root_incident.status = "OPEN"
        membership.root_incident.updated_at = datetime.utcnow()

    event_msg = (
        f"Field repair verification {canonical_code} completed with advisory verdict {verdict} "
        f"(Matched: {len(matched_signals)}, Suspicious: {len(suspicious_signals)}, Uncertain: {len(uncertain_signals)}). "
        f"Grievance held in HUMAN_VERIFICATION_REQUIRED awaiting human reviewer decision."
    )
    db.add(
        models.GrievanceEvent(
            grievance_id=grievance.id,
            root_incident_id=root_inc_id,
            event_type="FIELD_VERIFICATION_RUN",
            actor=actor_email,
            previous_status=previous_status,
            new_status="HUMAN_VERIFICATION_REQUIRED",
            message=event_msg,
            event_metadata={
                "verification_id": canonical_code,
                "verdict": verdict,
                "advisory_only": True,
                "distance_from_complaint_meters": distance_meters,
                "matched_count": len(matched_signals),
                "suspicious_count": len(suspicious_signals),
                "uncertain_count": len(uncertain_signals),
                "langfuse_trace_id": telemetry.get("trace_id"),
                "langfuse_trace_url": telemetry.get("trace_url"),
            },
        )
    )
    db.add(
        models.GrievanceAction(
            grievance_id=grievance.id,
            actor=actor_email,
            actor_user_id=actor_user_id,
            action="FIELD_VERIFICATION_RUN",
            details={
                "verification_id": canonical_code,
                "verdict": verdict,
                "distance_from_complaint_meters": distance_meters,
                "langfuse_trace_id": telemetry.get("trace_id"),
                "langfuse_trace_url": telemetry.get("trace_url"),
            },
        )
    )
    district_auth = (
        db.query(models.Authority)
        .filter(models.Authority.is_apex.is_(True), models.Authority.active.is_(True))
        .first()
    )
    district_email = (
        district_auth.contact_email
        if district_auth and district_auth.contact_email
        else "district.collector@nanded.gov.in"
    )
    ticket_code = format_ticket_code(grievance.id)
    db.add(
        models.NotificationLog(
            grievance_id=grievance.id,
            recipient=district_email[:180],
            recipient_role="DISTRICT_AUTHORITY",
            channel="EMAIL",
            delivery_status="SIMULATED_SENT",
            subject=f"[{ticket_code}] AI Repair Verification Ready for District Approval ({canonical_code})",
            message_preview=(
                f"{actor_email} uploaded a repair proof image for {ticket_code}. "
                f"AI verification ({canonical_code}) finished with advisory verdict {verdict}. "
                f"Final resolution and closure require District Authority approval."
            )[:1000],
            execution_ms=1.6,
        )
    )
    db.commit()
    db.refresh(row)
    return row


def review_repair_verification(
    db: Session,
    *,
    verification: models.RepairVerification,
    human_decision: str,
    reviewer_note: Optional[str],
    reviewer_email: str,
    reviewer_user_id: Optional[int] = None,
) -> models.RepairVerification:
    """Human supervisor approval or re-upload rejection (sole path to mark CLOSED)."""
    grievance = verification.grievance
    note = (reviewer_note or "").strip() or None
    now = datetime.utcnow()

    verification.human_decision = human_decision
    verification.reviewer_note = note
    verification.reviewed_by = reviewer_email
    verification.reviewed_at = now

    if human_decision == "APPROVED":
        assert_parent_can_close(db, grievance.id)
        next_status = "CLOSED"
        event_type = "REPAIR_VERIFICATION_APPROVED"
        action_name = "REPAIR_VERIFICATION_APPROVED"
        closing_note = note or f"Human reviewer approved field repair proof ({verification.verification_id})."
        if grievance.incident_membership and grievance.incident_membership.root_incident:
            propagate_incident_status(
                db,
                grievance.incident_membership.root_incident,
                next_status,
                actor=reviewer_email,
                actor_user_id=reviewer_user_id,
                resolution_note=closing_note,
            )
        else:
            grievance.status = next_status
            if grievance.triage is not None:
                grievance.triage.resolved_at = now
                grievance.triage.solved_by_local_body = bool(
                    grievance.triage.authority and grievance.triage.authority.tier_level == "LOCAL_BODY"
                )
                grievance.triage.resolution_note = closing_note
            ticket_code = format_ticket_code(grievance.id)
            citizen_recipient = (
                "protected-citizen@lokvani.local"
                if grievance.identity_protected
                else (grievance.user.email if grievance.user else "citizen@lokvani.local")
            )
            db.add(
                models.NotificationLog(
                    grievance_id=grievance.id,
                    recipient=citizen_recipient[:180],
                    recipient_role="CITIZEN",
                    channel="EMAIL",
                    delivery_status="SIMULATED_SENT",
                    subject=f"[{ticket_code}] Your Grievance Has Been Resolved by District Authority",
                    message_preview=(
                        f"Your grievance {ticket_code} has been verified and marked CLOSED by the District Authority "
                        f"after reviewing repair proof {verification.verification_id}."
                        + (f" Note: {note}." if note else "")
                        + " If the problem still exists, reply on your dashboard to reopen and update this ticket."
                    )[:1000],
                    execution_ms=1.6,
                    created_at=now,
                )
            )
        message = (
            f"Human reviewer ({reviewer_email}) APPROVED repair proof {verification.verification_id}; "
            f"ticket marked CLOSED." + (f" Note: {note}" if note else "")
        )
    else:
        next_status = "In Progress"
        event_type = "REPAIR_VERIFICATION_REJECTED"
        action_name = "REPAIR_VERIFICATION_REJECTED"
        grievance.status = next_status
        if grievance.triage is not None:
            grievance.triage.resolved_at = None
        if grievance.incident_membership and grievance.incident_membership.root_incident:
            grievance.incident_membership.root_incident.status = "IN_PROGRESS"
            grievance.incident_membership.root_incident.updated_at = now
        message = (
            f"Human reviewer ({reviewer_email}) requested clearer evidence for {verification.verification_id} "
            f"and returned ticket to In Progress." + (f" Note: {note}" if note else "")
        )

    membership = grievance.incident_membership
    root_inc_id = membership.root_incident_id if membership else grievance.root_incident_id
    db.add(
        models.GrievanceEvent(
            grievance_id=grievance.id,
            root_incident_id=root_inc_id,
            event_type=event_type,
            actor=reviewer_email,
            previous_status="HUMAN_VERIFICATION_REQUIRED",
            new_status=grievance.status,
            message=message,
            event_metadata={
                "verification_id": verification.verification_id,
                "human_decision": human_decision,
                "reviewer_note": note,
            },
        )
    )
    db.add(
        models.GrievanceAction(
            grievance_id=grievance.id,
            actor=reviewer_email,
            actor_user_id=reviewer_user_id,
            action=action_name,
            details={
                "verification_id": verification.verification_id,
                "human_decision": human_decision,
                "reviewer_note": note,
            },
        )
    )
    db.commit()
    db.refresh(verification)
    return verification
