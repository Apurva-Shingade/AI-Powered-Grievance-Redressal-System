"""Portable NFR smoke tests (pytest & unittest compatible) covering health probes, distance math, SLA risk, and PII redaction."""

from __future__ import annotations

import atexit
import os
from pathlib import Path
import sys
import tempfile

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

_TEMP_DIR = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
_TEST_DB_PATH = Path(_TEMP_DIR.name) / "lokvani_smoke_nfr.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ.setdefault("JWT_SECRET", "test-only-lokvani-smoke-nfr-secret-32b")

from fastapi.testclient import TestClient  # noqa: E402

from app.db.connection import engine, initialize_database  # noqa: E402
from app.main import app  # noqa: E402
from app.services.incident_service import haversine_distance  # noqa: E402
from app.services.observability_service import redact_pii  # noqa: E402
from app.services.sla_predictor import classify_sla_risk  # noqa: E402

atexit.register(engine.dispose)
initialize_database()


def test_healthz_readyz_and_latency_headers() -> None:
    client = TestClient(app)
    res_health = client.get("/healthz")
    assert res_health.status_code == 200
    assert res_health.json() == {"status": "ok"}
    assert "x-process-time-ms" in res_health.headers
    assert float(res_health.headers["x-process-time-ms"]) >= 0.0
    assert res_health.headers.get("x-content-type-options") == "nosniff"
    assert res_health.headers.get("x-frame-options") == "DENY"
    assert res_health.headers.get("referrer-policy") == "strict-origin-when-cross-origin"

    res_ready = client.get("/readyz")
    assert res_ready.status_code == 200
    ready_payload = res_ready.json()
    assert ready_payload["status"] == "ready"
    assert ready_payload["database"] == "ok"
    assert "chromadb" in ready_payload


def test_haversine_distance_clustering_boundary() -> None:
    # ~111m apart in Ward 4, Nanded -> must fall strictly inside 1.0km geo clustering window
    near_km = haversine_distance(19.1628, 77.3112, 19.1635, 77.3118)
    assert 0.05 < near_km < 0.25

    # Two distinct zones (~6 km apart) -> outside 1.0km clustering window
    far_km = haversine_distance(19.1628, 77.3112, 19.2100, 77.3500)
    assert far_km > 5.0


def test_sla_breach_risk_classification() -> None:
    assert classify_sla_risk(0.20, predicted_overrun_hours=0.0, alert_threshold=0.75) == "LOW"
    assert classify_sla_risk(0.60, predicted_overrun_hours=0.0, alert_threshold=0.75) == "MEDIUM"
    assert classify_sla_risk(0.76, predicted_overrun_hours=0.0, alert_threshold=0.75) == "HIGH"
    assert classify_sla_risk(0.30, predicted_overrun_hours=4.5, alert_threshold=0.75) == "HIGH"
    assert classify_sla_risk(1.00, predicted_overrun_hours=0.0, alert_threshold=0.75) == "BREACHED"


def test_pii_redaction_for_observability_and_langfuse() -> None:
    raw = (
        "Complaint filed by Mrs. Sunita Kulkarni (+91-98765-43210, sunita.k@example.com) "
        "with evidence https://private.example.org/doc?token=secret123 near Shivaji Nagar."
    )
    sanitized = redact_pii(raw, known_names=["Sunita Kulkarni"])
    for leaked in ("98765-43210", "sunita.k@example.com", "https://private.example.org", "Sunita Kulkarni"):
        assert leaked not in sanitized
    assert "[REDACTED_EMAIL]" in sanitized
    assert "[REDACTED_PHONE]" in sanitized
    assert "[REDACTED_URL]" in sanitized
    assert "Shivaji Nagar" in sanitized
