"""Executable security, RBAC, load/spike, and stress-resilience tests for SamadhanAI."""

from __future__ import annotations

import atexit
import base64
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

# Configure an isolated temporary SQLite database before importing app modules.
_TEMP_DIR = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
_TEST_DB_PATH = Path(_TEMP_DIR.name) / "samadhan_security_test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ.setdefault("JWT_SECRET", "test-only-samadhan-jwt-secret-key-at-least-32-bytes")

from fastapi import BackgroundTasks, HTTPException, Response  # noqa: E402
from jose import jwt  # noqa: E402
from pydantic import ValidationError  # noqa: E402
from sqlalchemy.orm import joinedload  # noqa: E402
from starlette.requests import Request  # noqa: E402

from app import config  # noqa: E402
from app.auth import routes as auth_routes, schemas as auth_schemas, utils as auth_utils  # noqa: E402
from app.auth.dependencies import get_current_user, require_admin  # noqa: E402
from app.core.resilience import (  # noqa: E402
    BulkheadFullError,
    BulkheadPool,
    CircuitBreaker,
    CircuitOpenError,
    SlidingWindowRateLimiter,
    TTLCache,
    rate_limit,
    reset_all_rate_limiters,
)
from app.db import models, schemas as db_schemas  # noqa: E402
from app.db.connection import SessionLocal, engine, initialize_database  # noqa: E402
from app.main import SecurityAndHardeningMiddleware, app, health, health_ready  # noqa: E402
from app.routes import analytics as analytics_routes, authorities as authority_routes, grievance as grievance_routes  # noqa: E402
from app.services.authority_service import seed_default_authorities, seed_demo_grievances_if_empty  # noqa: E402

atexit.register(engine.dispose)


def _run_coro_sync(coro):
    """Step an async coroutine without socketpair/event-loop creation (sandbox-safe)."""
    value = None
    while True:
        try:
            value = coro.send(value)
        except StopIteration as stop:
            return stop.value


def _make_request(
    method: str = "GET",
    path: str = "/health",
    headers: dict[str, str] | None = None,
    client_host: str = "198.51.100.25",
) -> Request:
    raw_headers = [(k.lower().encode("latin-1"), v.encode("latin-1")) for k, v in (headers or {}).items()]
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method,
        "scheme": "http",
        "path": path,
        "raw_path": path.encode("ascii"),
        "query_string": b"",
        "headers": raw_headers,
        "client": (client_host, 50000),
        "server": ("127.0.0.1", 8000),
    }
    return Request(scope)


def _invoke_asgi_middleware(
    middleware: SecurityAndHardeningMiddleware,
    method: str,
    path: str,
    body: bytes = b"",
    headers: dict[str, str] | None = None,
) -> tuple[int, dict[str, str], bytes]:
    raw_headers = [(k.lower().encode("latin-1"), v.encode("latin-1")) for k, v in (headers or {}).items()]
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method,
        "scheme": "http",
        "path": path,
        "raw_path": path.encode("ascii"),
        "query_string": b"",
        "headers": raw_headers,
        "client": ("198.51.100.25", 50000),
        "server": ("127.0.0.1", 8000),
    }
    sent_messages: list[dict] = []
    consumed = False

    async def receive():
        nonlocal consumed
        if consumed:
            return {"type": "http.request", "body": b"", "more_body": False}
        consumed = True
        return {"type": "http.request", "body": body, "more_body": False}

    async def send(message: dict):
        sent_messages.append(message)

    _run_coro_sync(middleware(scope, receive, send))
    start = next(msg for msg in sent_messages if msg["type"] == "http.response.start")
    out_body = b"".join(msg.get("body", b"") for msg in sent_messages if msg["type"] == "http.response.body")
    out_headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in start.get("headers", [])}
    return start["status"], out_headers, out_body


class SamadhanSecurityAndResilienceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        initialize_database()
        with SessionLocal() as db:
            seed_default_authorities(db)
            cls.citizen_a = models.User(
                name="Citizen One",
                email="citizen.one@example.test",
                password_hash=auth_utils.hash_password("CitizenPass#2026"),
                role=models.UserRole.user,
            )
            cls.citizen_b = models.User(
                name="Citizen Two",
                email="citizen.two@example.test",
                password_hash=auth_utils.hash_password("CitizenPass#2026"),
                role=models.UserRole.user,
            )
            cls.district_admin = models.User(
                name="District Officer",
                email="district.test@nanded.gov.in",
                password_hash=auth_utils.hash_password("DistrictPass#2026"),
                role=models.UserRole.admin,
            )
            cls.water_admin = models.User(
                name="Water Officer",
                email="water.test@nanded.gov.in",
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
                    models.UserAuthority(user_id=cls.district_admin.id, authority_id="auth-district-collector"),
                    models.UserAuthority(user_id=cls.water_admin.id, authority_id="auth-water"),
                ]
            )
            cls.grievance_b = models.Grievance(
                user_id=cls.citizen_b.id,
                description="Citizen B private hospital complaint",
                category="Public Health",
                priority="High",
                region="Ward 4",
                status="Escalated to Rank #1",
            )
            db.add(cls.grievance_b)
            db.flush()
            db.add(
                models.GrievanceTriage(
                    grievance_id=cls.grievance_b.id,
                    tier="TYPE_1_SENSITIVE",
                    tier_label="Type 1 · Escalated to Priority Review",
                    title="Citizen B private hospital complaint",
                    assigned_authority_id="auth-health",
                    confidence=0.92,
                    ai_reasoning="Hospital escalation fixture",
                    action_plan=json.dumps(["Inspect facility immediately"]),
                )
            )
            db.commit()
            cls.citizen_a_id = cls.citizen_a.id
            cls.citizen_a_email = cls.citizen_a.email
            cls.citizen_b_id = cls.citizen_b.id
            cls.district_admin_id = cls.district_admin.id
            cls.district_admin_email = cls.district_admin.email
            cls.water_admin_id = cls.water_admin.id
            cls.grievance_b_id = cls.grievance_b.id

    def _load_user(self, db, user_id: int) -> models.User:
        return (
            db.query(models.User)
            .options(joinedload(models.User.authority_assignment))
            .filter(models.User.id == user_id)
            .first()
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

    def test_sqli_login_rejected_without_bypass(self) -> None:
        # Malformed SQLi email rejected at Pydantic schema validation boundary
        with self.assertRaises(ValidationError):
            auth_schemas.UserLogin(email="' OR '1'='1' --@example.test", password="wrong")

        # Syntactically valid email containing SQLi-like payload fails safely at password verification
        with SessionLocal() as db:
            with self.assertRaises(HTTPException) as ctx:
                auth_routes.login_user(
                    auth_schemas.UserLogin(email="sqli+or1=1--@example.test", password="wrong"),
                    db=db,
                )
            self.assertEqual(ctx.exception.status_code, 401)

    def test_sqli_grievance_payload_stored_safely_and_does_not_leak_other_records(self) -> None:
        sqli_text = "Broken main water pipe in Sector 2'; DROP TABLE grievances; -- ' OR 1=1"
        with SessionLocal() as db:
            citizen_a = self._load_user(db, self.citizen_a_id)
            payload = db_schemas.GrievanceCreate(
                description=sqli_text,
                region="Sector 2",
                ward="Ward 2",
                pin_code="431601",
                source="Web Portal",
                language="en",
            )
            created = grievance_routes.submit_grievance(
                payload=payload,
                background_tasks=BackgroundTasks(),
                db=db,
                current_user=citizen_a,
            )
            self.assertIn("DROP TABLE", created["description"])
            rows = grievance_routes.get_my_grievances(
                response=Response(), limit=50, offset=0, db=db, current_user=citizen_a
            )
            self.assertTrue(all(row["id"] != self.grievance_b_id for row in rows))
            self.assertGreaterEqual(db.query(models.Grievance).count(), 2)

    def test_jwt_tampering_expiry_and_none_alg_rejected(self) -> None:
        with SessionLocal() as db:
            # Expired token
            expired = jwt.encode(
                {
                    "sub": self.citizen_a_email,
                    "role": "user",
                    "exp": datetime.now(timezone.utc) - timedelta(minutes=5),
                },
                auth_utils.SECRET_KEY,
                algorithm=auth_utils.ALGORITHM,
            )
            with self.assertRaises(HTTPException) as exp_err:
                get_current_user(token=expired, db=db)
            self.assertEqual(exp_err.exception.status_code, 401)

            # Wrong secret
            forged = jwt.encode(
                {"sub": self.district_admin_email, "role": "admin"},
                "wrong-signing-key",
                algorithm="HS256",
            )
            with self.assertRaises(HTTPException) as forge_err:
                get_current_user(token=forged, db=db)
            self.assertEqual(forge_err.exception.status_code, 401)

            # Alg=none unsigned JWT attack
            b64_hdr = base64.urlsafe_b64encode(b'{"alg":"none","typ":"JWT"}').rstrip(b"=").decode("ascii")
            b64_pay = (
                base64.urlsafe_b64encode(json.dumps({"sub": self.district_admin_email, "role": "admin"}).encode())
                .rstrip(b"=")
                .decode("ascii")
            )
            none_token = f"{b64_hdr}.{b64_pay}."
            with self.assertRaises(HTTPException) as none_err:
                get_current_user(token=none_token, db=db)
            self.assertEqual(none_err.exception.status_code, 401)

    def test_rbac_and_idor_boundaries(self) -> None:
        with SessionLocal() as db:
            citizen_a = self._load_user(db, self.citizen_a_id)
            water_admin = self._load_user(db, self.water_admin_id)

            # Citizen cannot satisfy require_admin
            with self.assertRaises(HTTPException) as admin_err:
                require_admin(current_user=citizen_a)
            self.assertEqual(admin_err.exception.status_code, 403)

            # Citizen A cannot inspect Citizen B's grievance (403/404 IDOR prevention)
            with self.assertRaises(HTTPException) as idor_read:
                grievance_routes.get_grievance(grievance_id=self.grievance_b_id, db=db, current_user=citizen_a)
            self.assertIn(idor_read.exception.status_code, (403, 404))

            # Citizen A cannot inspect Citizen B's audit actions
            with self.assertRaises(HTTPException) as idor_actions:
                grievance_routes.get_grievance_actions(
                    grievance_id=self.grievance_b_id, db=db, current_user=citizen_a
                )
            self.assertIn(idor_actions.exception.status_code, (403, 404))

            # Water admin cannot update Hospital grievance outside authority scope
            with self.assertRaises(HTTPException) as scope_err:
                grievance_routes.update_grievance_status(
                    grievance_id=self.grievance_b_id,
                    background_tasks=BackgroundTasks(),
                    payload=db_schemas.StatusUpdate(status="Resolved", resolution_note="hijack"),
                    status_query=None,
                    db=db,
                    admin=water_admin,
                )
            self.assertIn(scope_err.exception.status_code, (403, 404))

            # Only District admin may reorder ranks
            with self.assertRaises(HTTPException) as rank_err:
                authority_routes.batch_update_authority_ranks(
                    payload=db_schemas.AuthorityRankBatchUpdate(
                        ranks=[db_schemas.AuthorityRankItem(id="auth-water", rank=2)]
                    ),
                    db=db,
                    admin=water_admin,
                )
            self.assertEqual(rank_err.exception.status_code, 403)

    def test_middleware_security_headers_nul_bytes_and_payload_cap(self) -> None:
        async def dummy_ok_app(scope, receive, send):
            while True:
                msg = await receive()
                if msg["type"] == "http.request" and not msg.get("more_body", False):
                    break
            body = json.dumps({"ok": True}).encode("utf-8")
            await send(
                {
                    "type": "http.response.start",
                    "status": 200,
                    "headers": [(b"content-type", b"application/json")],
                }
            )
            await send({"type": "http.response.body", "body": body})

        mw = SecurityAndHardeningMiddleware(dummy_ok_app, max_body_bytes=128)

        # Normal authenticated path receives security + no-store + timing headers
        status_code, hdrs, _ = _invoke_asgi_middleware(mw, "GET", "/auth/me")
        self.assertEqual(status_code, 200)
        self.assertEqual(hdrs.get("x-content-type-options"), "nosniff")
        self.assertEqual(hdrs.get("x-frame-options"), "DENY")
        self.assertIn("default-src 'none'", hdrs.get("content-security-policy", ""))
        self.assertIn("no-store", hdrs.get("cache-control", ""))
        self.assertTrue(hdrs.get("x-process-time", "").endswith("ms"))

        # Literal NUL byte rejected cleanly with 400 (prevents PG DataError 500)
        nul_status, _, nul_body = _invoke_asgi_middleware(
            mw, "POST", "/grievance/submit", body=b'{"description":"bad\x00input"}'
        )
        self.assertEqual(nul_status, 400)
        self.assertIn(b"NUL", nul_body)

        # Escaped \u0000 in JSON rejected cleanly with 400
        esc_status, _, _ = _invoke_asgi_middleware(
            mw, "POST", "/grievance/submit", body=b'{"description":"bad\\u0000input"}'
        )
        self.assertEqual(esc_status, 400)

        # Escaped literal text \\u0000 (double backslash) stays allowed
        safe_status, _, _ = _invoke_asgi_middleware(
            mw, "POST", "/grievance/submit", body=b'{"description":"docs \\\\u0000"}'
        )
        self.assertEqual(safe_status, 200)

        # Oversized streaming body without Content-Length returns 413
        big_status, _, _ = _invoke_asgi_middleware(mw, "POST", "/grievance/submit", body=b"x" * 200)
        self.assertEqual(big_status, 413)

        # Oversized Content-Length header short-circuits with 413
        hdr_status, _, _ = _invoke_asgi_middleware(
            mw,
            "POST",
            "/grievance/submit",
            body=b"{}",
            headers={"Content-Length": "999999"},
        )
        self.assertEqual(hdr_status, 413)

    def test_rate_limiter_enforces_429_and_blocks_xff_spoofing(self) -> None:
        dep = rate_limit("test-login", max_requests=2, window_seconds=60)
        with patch.object(config, "RATE_LIMIT_ENABLED", True), patch.object(
            config, "TRUST_PROXY_HEADERS", False
        ):
            for i in range(2):
                req = _make_request(
                    "POST",
                    "/auth/login",
                    headers={"X-Forwarded-For": f"203.0.113.{i + 1}"},
                    client_host="198.51.100.10",
                )
                resp = Response()
                dep(req, resp)
                self.assertEqual(resp.headers["X-RateLimit-Remaining"], str(1 - i))

            # Changing X-Forwarded-For must NOT evade the bucket when TRUST_PROXY_HEADERS is False
            spoof_req = _make_request(
                "POST",
                "/auth/login",
                headers={"X-Forwarded-For": "203.0.113.99"},
                client_host="198.51.100.10",
            )
            with self.assertRaises(HTTPException) as exc:
                dep(spoof_req, Response())
            self.assertEqual(exc.exception.status_code, 429)
            self.assertIn("Retry-After", exc.exception.headers)

    def test_ttl_cache_single_flight_prevents_spike_stampede(self) -> None:
        cache = TTLCache[int](max_entries=16)
        call_count = 0
        count_lock = threading.Lock()
        barrier = threading.Barrier(20)

        def expensive_loader() -> int:
            nonlocal call_count
            with count_lock:
                call_count += 1
            time.sleep(0.05)
            return 42

        def worker() -> int:
            barrier.wait()
            return cache.get_or_set("spike-hot-key", ttl_seconds=10.0, loader=expensive_loader)

        with ThreadPoolExecutor(max_workers=20) as pool:
            results = list(pool.map(lambda _: worker(), range(20)))

        self.assertEqual(results, [42] * 20)
        self.assertEqual(call_count, 1)

    def test_bulkhead_shedding_and_circuit_breaker_and_readiness(self) -> None:
        pool = BulkheadPool("stress-test", max_workers=1, max_queued=1)
        gate = threading.Event()
        started = threading.Event()

        def slow_job() -> str:
            started.set()
            gate.wait(timeout=2.0)
            return "ok"

        with ThreadPoolExecutor(max_workers=4) as caller_pool:
            fut1 = caller_pool.submit(pool.run, slow_job, 2.0)
            started.wait(timeout=1.0)
            fut2 = caller_pool.submit(pool.run, lambda: "queued", 2.0)
            time.sleep(0.05)
            with self.assertRaises(BulkheadFullError):
                pool.run(lambda: "shed", 1.0)
            gate.set()
            self.assertEqual(fut1.result(timeout=2.0), "ok")
            self.assertEqual(fut2.result(timeout=2.0), "queued")
        snap = pool.snapshot()
        self.assertGreaterEqual(snap["rejected"], 1)
        pool.shutdown()

        breaker = CircuitBreaker("test-downstream", failure_threshold=2, recovery_timeout=60.0)
        for _ in range(2):
            with self.assertRaises(RuntimeError):
                breaker.call(lambda: (_ for _ in ()).throw(RuntimeError("downstream timeout")))
        with self.assertRaises(CircuitOpenError):
            breaker.call(lambda: "never-called")

        self.assertEqual(health(), {"status": "ok"})
        ready = health_ready()
        self.assertEqual(ready["status"], "ready")
        self.assertEqual(ready["database"], "ok")
        self.assertIn("bulkheads", ready)
        self.assertIn("circuit_breakers", ready)

    def test_cloud_cors_and_idempotent_demo_seeding(self) -> None:
        import importlib
        import re

        import main as root_main

        self.assertIs(root_main.app, app)
        self.assertIn("http://localhost:3000", config.ALLOWED_ORIGINS)
        pattern = re.compile(config.ALLOWED_ORIGIN_REGEX)
        self.assertIsNotNone(pattern.fullmatch("https://samadhan-ai.vercel.app"))
        self.assertIsNone(pattern.fullmatch("https://evil-vercel.app.attacker.com"))

        with patch.dict(os.environ, {"FRONTEND_URL": "https://civic.example.com/"}, clear=False):
            reloaded = importlib.reload(config)
            self.assertIn("https://civic.example.com", reloaded.ALLOWED_ORIGINS)
        importlib.reload(config)

        # Idempotent seeding skips when grievances already exist
        with SessionLocal() as db:
            self.assertEqual(seed_demo_grievances_if_empty(db), 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
