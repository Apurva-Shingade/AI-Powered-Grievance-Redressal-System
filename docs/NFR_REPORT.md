# LokVani AI (IGRS 2.0) — Production Readiness & Non-Functional Requirements (NFR) Report

## Live Production Fix: Vercel Sign-In `"Network Error"` & Cold-Start Resilience

- **Root Cause Observed:**
  1. Probing `https://ai-powered-grievance-redressal-system-4g87.onrender.com/health` and `/health/ready` timed out (`30s` each) during Render free-tier cold start before warming up (`200 OK`, `323ms` once awake; CORS preflight on `/auth/login` verified `200` for `https://ai-powered-grievance-redressal-syst-nine.vercel.app`).
  2. FastAPI `lifespan()` ran blocking startup tasks before `yield` (`seed_mock_grievance_history_if_empty()` pulling 800 rows over remote Neon TLS plus `rebuild_case_index()` generating ChromaDB vectors synchronously), delaying port readiness during cold boots.
  3. On the frontend, Axios had a `60s` timeout and skipped retries on `POST /auth/login` / `POST /auth/register`, causing citizen sign-ins triggered during cold wake-up to surface a raw `"Network Error"` / `UNSTABLE CONNECTION` banner.
- **Fixes Applied:**
  - `backend/app/services/sla_predictor.py`: Replaced full-table `.all()` scan in `seed_mock_grievance_history_if_empty()` with scalar `count()` + targeted `sensitive IS NULL` existence probe so Neon startup skips re-downloading 800 text rows when already seeded.
  - `backend/app/main.py`: Moved ChromaDB `rebuild_case_index()` warm-up into a daemon background thread after `yield` so `/healthz` and `/auth/login` bind and respond immediately (SQL fallback remains active while Chroma warms).
  - `frontend/lib/api.ts`, `frontend/components/AuthForm.tsx`, `frontend/components/admin/AdminLoginCard.tsx`: Added non-blocking `wakeBackendServer()` (`GET /healthz`) on auth page mount, safe automatic exponential-backoff retries (`2` retries) on cold-start/timeout/`502`/`503`/`504` errors for `/auth/login` and `/auth/register`, extended auth timeout (`90_000ms`), and replaced generic `"Network Error"` text with clear server wake-up status.

---

## 1. Performance & Efficiency

- **What Was Verified:**
  - Audited all routers in `backend/app/routes/*.py`: synchronous routes already execute in FastAPI's AnyIO worker threadpool; only `batch_csv_intake` (`grievance.py`) and `trigger_test_webhook` (`actions.py`) use `async def`.
  - `GZipMiddleware(minimum_size=1024)` and `cache-control: no-store, max-age=0` headers on dynamic `/api/*`, `/grievance*`, and `/auth/*` routes are active in `SecurityAndHardeningMiddleware` (`backend/app/main.py`).
  - List endpoints (`/api/observability/traces`, `/grievance/my-grievances`, `/grievance/all`, `/api/sla/at-risk`) enforce bounded `limit`/`offset` pagination, SQL eager loading (`joinedload`/`selectinload`), and TTL cache-aside (`TTLCache`, `single-flight`).
- **Improvements Made:**
  - Offloaded synchronous DB/AI/clustering/SLA execution inside `async def batch_csv_intake` (`backend/app/routes/grievance.py`) to `starlette/fastapi.concurrency.run_in_threadpool` with an isolated `SessionLocal()` session so large CSV uploads do not block the asyncio event loop.
  - Added numeric latency response header `X-Process-Time-Ms` (alongside `X-Process-Time`) in `backend/app/main.py` and exposed it via CORS.
  - Tuned Neon PostgreSQL connection pooling in `backend/app/db/connection.py` (`DB_POOL_SIZE=10`, `DB_MAX_OVERFLOW=20`, `pool_pre_ping=True`, `DB_POOL_RECYCLE=300` for serverless TLS connections) and added indexes in `models.py` + `_ensure_schema_columns()` (`grievances(status, created_at)`, `root_incidents(status, updated_at)`, `grievance_events(root_incident_id, created_at)`, `mock_grievance_history(department_id, status)` and `(submission_date)`).
- **Current Trade-offs / Limits:**
  - Local SQLite runs with `check_same_thread=False` + WAL mode (`5000ms` busy timeout), suitable for dev/CI rather than multi-writer production concurrency.
  - `collect_public_traces` fetches and merges `ai_audit_logs`, live `grievances`, and `mock_grievance_history` in Python (now optimized with a single compiled PII regex).
- **Recommended Production Upgrades:**
  - Push pagination (`ORDER BY` + `LIMIT/OFFSET`) directly into a materialized SQL `UNION` view if historical trace counts scale beyond 10k+ records.
  - Front Neon PostgreSQL with Neon's `-pooler` PgBouncer endpoint in production `DATABASE_URL`.

---

## 2. Availability & Reliability

- **What Was Verified:**
  - Verified intake, duplicate clustering, fan-out incident propagation (`incident_service.py`), and proactive SLA alert generation wrap DB mutations in `try / commit / rollback`.
  - Gemini (`gemini_service.py`), Langfuse (`observability_service.py`), and outbound webhooks (`agent_tools.py`, `webhook_service.py`) fail soft without aborting grievance submission (`WebhookOutbox` + `WebhookDelivery` simulated receipt fallback).
  - `/health` and `/health/ready` previously existed; standard `/healthz` and `/readyz` Kubernetes/Render aliases were absent, and `ready` checks did not explicitly report ChromaDB connectivity alongside PostgreSQL.
- **Improvements Made:**
  - Added `GET /healthz` (liveness) and `GET /readyz` (readiness verifying Neon PostgreSQL `SELECT 1` + ChromaDB `case_memory_status()`, returning `503` if PostgreSQL is down while degrading gracefully to SQL fallback if ChromaDB is unavailable).
  - Refactored `gemini_service.py` into a shared `_call_gemini_text()` helper using `CircuitBreaker`, `BulkheadExecutor`, `6s` client HTTP timeout, `TTLCache`, and `2`-attempt exponential backoff retries (`0.25s`).
  - Added bounded `2`-attempt exponential backoff retries (`0.25s`, `0.5s`) inside `dispatch_webhook()` (`backend/app/services/agent_tools.py`) capped inside `WEBHOOK_TIMEOUT_SECONDS <= 5s`, preserving SSRF validation and simulated local fallback logs.
- **Current Trade-offs / Limits:**
  - Render's free tier sleeps after 15 minutes of inactivity, creating a ~30–60s initial cold start despite minimized startup work.
  - Python 3.15 dev environments lack an `onnxruntime` wheel for `chromadb`, exercising SQL fallback locally while Python 3.12 production/Docker runs full ChromaDB HNSW vector queries.
- **Recommended Production Upgrades:**
  - Move from Render Free Tier to an always-on instance (or external uptime pinger hitting `/healthz` every 10 minutes during demos) and configure a dead-letter alert channel for `WebhookOutbox` `FAILED` rows.

---

## 3. Scalability & Elasticity

- **What Was Verified:**
  - Core API routes read persistent state from PostgreSQL and vector memory rather than per-request local session state.
  - Runtime configuration (`DATABASE_URL`, `PORT`, `ALLOWED_ORIGINS`, `TIME_WINDOW_HOURS`, `GEO_RADIUS_KM`, `SIMILARITY_THRESHOLD`, `SLA_ALERT_THRESHOLD`, `WEBHOOK_URL`, `LANGFUSE_*`) is externalized via environment variables (`backend/app/config.py`).
  - No `Dockerfile` or `docker-compose.yml` existed in the repository prior to this audit.
- **Improvements Made:**
  - Added remote ChromaDB server support (`CHROMA_SERVER_HOST`, `CHROMA_SERVER_PORT`, `CHROMA_SERVER_SSL` -> `chromadb.HttpClient`) in `backend/app/services/case_memory_service.py` alongside `PersistentClient` (`CHROMA_PERSIST_PATH` / `CHROMA_PERSIST_DIR`).
  - Added multi-worker container builds: [backend/Dockerfile](file:///c:/Users/apurv/AI-Powered-Grievance-Redressal-System/backend/Dockerfile) (`gunicorn` + `UvicornWorker` controlled by `${WEB_CONCURRENCY:-2}` and `${PORT:-8000}`), [frontend/Dockerfile](file:///c:/Users/apurv/AI-Powered-Grievance-Redressal-System/frontend/Dockerfile), `.dockerignore` files, and [docker-compose.yml](file:///c:/Users/apurv/AI-Powered-Grievance-Redressal-System/docker-compose.yml) (including `--profile scale` ChromaDB container).
  - Updated [backend/.env.example](file:///c:/Users/apurv/AI-Powered-Grievance-Redressal-System/backend/.env.example) and [backend/requirements.txt](file:///c:/Users/apurv/AI-Powered-Grievance-Redressal-System/backend/requirements.txt) (`gunicorn>=23.0.0`).
- **Current Trade-offs / Limits:**
  - `SlidingWindowRateLimiter`, `TTLCache`, and LangGraph `InMemorySaver` fallback (`MemorySaver` when SQLite/Postgres checkpoint packages are unavailable) are process-local: across multiple Gunicorn workers (`WEB_CONCURRENCY > 1`), per-IP rate limits multiply by worker count unless backed by a shared store.
- **Recommended Production Upgrades:**
  - Use **Neon Serverless Autoscaling + PgBouncer pooling**, run ChromaDB in **client-server mode (`CHROMA_SERVER_HOST`)** for multi-replica pods, and back rate limiting / caching with **Redis** when scaling beyond a single backend instance.

---

## 4. Security & Compliance

- **What Was Verified:**
  - RBAC across Admin (`require_admin`, `require_district_admin`), scoped Tahsil/Local Body authority checks (`_ensure_admin_scope`), and Citizen ownership checks (`user_id == current_user.id`) are enforced cleanly; only `/observability`, `GET /api/observability/*`, `/authorities/public`, `/ai/*`, `/intake/*`, `/auth/*`, `/health*`, and `/readyz` intentionally allow unauthenticated requests.
  - Strictly parameterized SQLAlchemy ORM queries and explicit schema column allowlists (`connection.py`) prevent SQL injection; `SecurityAndHardeningMiddleware` enforces `1 MB` payload limits, NUL-byte rejection, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, and `Content-Security-Policy`.
  - CORS uses explicit origins (`ALLOWED_ORIGINS`) plus `ALLOWED_ORIGIN_REGEX=https://.*\.vercel\.app` (`allow_credentials=True`, never wildcard `*`).
  - Verified via `git ls-files "*env*" "*.db"` that zero real `.env` secrets or SQLite DB binaries are tracked in Git.
  - Verified `redact_pii()` scrubs emails, phone numbers, URLs, honorific personal names, and DB `User` / `DepartmentAssignee` names from public `/api/observability/*` responses and Langfuse payloads.
  - Verified immutable append-only audit logs (`GrievanceAction`, `GrievanceEvent`, `AgentActionLog`, `AiAuditLog`) attribute `AI_SYSTEM` vs `HUMAN_OFFICER` / user email accurately.
- **Improvements Made:**
  - Ensured `_synthesize_trace_from_grievance()` in `observability_service.py` applies compiled `sensitive_names` redaction consistently across unlogged records and `MockGrievanceHistory` spans.
  - Hardened `.dockerignore` files so `.env*`, `.chroma/`, and `.db` files cannot leak into container image layers.
- **Current Trade-offs / Limits:**
  - `JWT_SECRET` generates an ephemeral runtime token if omitted from `.env` (logged as a startup warning); multi-worker deployments require an explicit shared `JWT_SECRET`.
- **Recommended Production Upgrades:**
  - Enforce `REQUIRE_REMOTE_DB=1` and fail-fast on missing `JWT_SECRET` in production (`APP_ENV=production`), rotate secrets via Render/Vercel secret stores, and add Redis-backed rate limiting on public `/ai/*` and `/auth/*` endpoints.

---

## 5. Maintainability & Portability

- **What Was Verified:**
  - Routes (`backend/app/routes/`) delegate cleanly to domain services (`triage_service.py`, `policy_gate.py`, `incident_service.py`, `sla_predictor.py`, `agent_tools.py`, `observability_service.py`, `case_memory_service.py`) backed by typed Pydantic schemas (`schemas.py`) and matching TypeScript interfaces (`frontend/lib/grievance-store.ts`, `frontend/lib/grievance-api.ts`).
- **Improvements Made:**
  - Deduplicated Gemini retry/circuit logic into `_call_gemini_text()` (`gemini_service.py`).
  - Added portable smoke test suite [backend/tests/test_smoke_nfr.py](file:///c:/Users/apurv/AI-Powered-Grievance-Redressal-System/backend/tests/test_smoke_nfr.py) (`pytest` compatible) covering `/healthz`, `/readyz`, `X-Process-Time-Ms`, Haversine distance boundaries, `classify_sla_risk()`, and `redact_pii()`.
  - Added `pytest>=8.0.0` to `backend/requirements.txt` and cross-platform Windows PowerShell, macOS/Linux, and Docker Compose instructions in [README.md](file:///c:/Users/apurv/AI-Powered-Grievance-Redressal-System/README.md).
- **Current Trade-offs / Limits:**
  - `frontend/components/admin/AdminCommandWorkspace.tsx` remains ~1,990 lines coordinating 7 tabs (`queue`, `escalations`, `actions`, `judge-csv`, `hierarchy`, `map`, `analytics`), though individual panels (`ProactiveSlaPanel`, `AutonomousActionsPanel`, `JudgeCsvRunner`, `IncidentClusterDrawer`) are already modularized.
- **Recommended Production Upgrades:**
  - Split remaining inline tabs in `AdminCommandWorkspace.tsx` (e.g., Queue Inspector and Hierarchy Editor) into standalone components and configure a GitHub Actions CI workflow running `pytest`, `unittest`, `eslint`, and `next build` on every PR.

---

## 6. Usability & Accessibility

- **What Was Verified:**
  - Inspected `Navbar.tsx`, `AuthForm.tsx`, `AdminLoginCard.tsx`, `CitizenComplaintWorkspace.tsx`, `CitizenDashboardWorkspace.tsx`, `JudgeCsvRunner.tsx`, and `app/observability/page.tsx`:
    - Semantic `<header>`, `<nav aria-label="...">`, `<main>`, `<section>`, `<button type="button/submit">`, `role="tablist"`, `role="tab"`, `aria-selected`, `aria-current="page"`, and `role="alert"` / `role="status"` banners are present.
    - Icon-only controls (back links, copy buttons, password toggle, mobile menu toggle with `aria-expanded` & `Escape` handler) carry explicit `aria-label` attributes, and `/observability` search/filter controls have explicit labels.
    - `/observability` renders loading skeletons (`animate-pulse`), empty-state clear buttons, and mobile-responsive 1-to-12 column CSS grids while maintaining high-contrast LokVani light institutional tokens (`#18181B` on `#FFFFFF`/`#FAFAFA`, `#1D4ED8`, `#047857`, `#B91C1C`).
- **Improvements Made:**
  - Bound explicit `<label htmlFor="...">` + `id` + `autoComplete` + visible `focus-visible:ring-2 focus-visible:ring-[#1D4ED8]` focus indicators across all Citizen (`AuthForm.tsx`) and Officer (`AdminLoginCard.tsx`) authentication inputs, password toggles, and primary submit controls.
  - Added cold-start auto-wake feedback banner (`role="status"`) on sign-in so users see clear progress instead of unexplained failures.
- **Current Trade-offs / Limits:**
  - Interactive maps (Leaflet GIS view) require visual inspection; structured tabular views (`At-Risk Queue`, `Incident Clusters`, `Trace Stream`) provide keyboard/screen-reader parity alongside map views.
- **Recommended Production Upgrades:**
  - Run automated Lighthouse / axe-core WCAG 2.1 AA audits in CI across `/`, `/auth/login/user`, `/user/complaint`, `/admin`, and `/observability` and add a global skip-to-content link.
