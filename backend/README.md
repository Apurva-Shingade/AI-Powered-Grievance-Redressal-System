# SamadhanAI backend

FastAPI service for the SamadhanAI (IGRS 2.0) three-tier grievance workflow.

## Run locally

From this directory:

~~~powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements-runtime.txt
uvicorn app.main:app --reload
~~~

The first startup creates the tables and seeds the District, Tahsil, and Local
Body authority hierarchy. Without DATABASE_URL, the service uses
backend/igrs.db (SQLite).

Open http://127.0.0.1:8000/docs for the API schema and
http://127.0.0.1:8000/health for the health check.

From the repository root:

~~~powershell
Copy-Item frontend/env.example frontend/.env.local
Set-Location frontend
npm install
npm run dev
~~~

Change `NEXT_PUBLIC_API_BASE_URL` in `.env.local` if the backend runs on a
different URL.

## Environment

Copy `.env.example` to `.env`, then set a stable JWT secret. Add only the
optional provider credentials you use:

~~~env
DATABASE_URL=sqlite:///./igrs.db
JWT_SECRET=replace-with-a-long-random-secret
CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
GEMINI_API_KEY=
GEMINI_MODEL=gemini-2.5-flash
MASTER_POLICY_CSV=./data/master_policy.csv
MASTER_POLICY_MATCH_THRESHOLD=0.86
CHROMA_PERSIST_PATH=./.chroma
LANGFUSE_PUBLIC_KEY=
LANGFUSE_SECRET_KEY=
LANGFUSE_BASE_URL=https://cloud.langfuse.com
DISPATCH_WEBHOOK_URL=
DISPATCH_WEBHOOK_SECRET=
DISPATCH_WEBHOOK_TIMEOUT_SECONDS=5
SLA_SCAN_INTERVAL_SECONDS=60
ADMIN_EMAIL=
ADMIN_PASSWORD=
ADMIN_NAME=District Admin
ADMIN_AUTHORITY_ID=auth-district-collector
~~~

The development JWT secret is generated at process start when JWT_SECRET is
unset. Configure a stable secret before using multiple workers or deploying.
Gemini is optional; the service uses a local response when no key is configured
or the provider is unavailable. Three-tier decisions use deterministic,
safety-first rules; Gemini-generated text is only a draft for staff review.

Provision an administrator by setting ADMIN_EMAIL and ADMIN_PASSWORD. Select the
authority desk with ADMIN_AUTHORITY_ID (defaults to the District Collectorate):

~~~powershell
python create_admin.py
~~~

PowerShell example from the `backend` directory:

~~~powershell
$env:ADMIN_EMAIL = "district.collector@nanded.gov.in"
$env:ADMIN_PASSWORD = "replace-with-a-strong-password"
$env:ADMIN_AUTHORITY_ID = "auth-district-collector"
python create_admin.py
~~~

For example, use `ADMIN_AUTHORITY_ID=auth-tahsil-nanded` or one of the seeded
`auth-*` Local Body IDs to provision a lower-tier command desk. The script also
updates the password and authority assignment if that admin email already
exists. Keep these credentials in the server environment; the frontend does not
ship demo passwords. Set ADMIN_EMAIL to the officer's login email; the authority
directory pre-fills its configured contact email as a convenience.

Public citizen registration always creates a user account. It cannot grant
administrator access.

## Main API

- POST /auth/register, POST /auth/login, GET /auth/me
- POST /ai/classify, POST /ai/solution
- POST /intake/draft (multilingual draft, missing-detail follow-ups, and triage preview)
- GET /policy/status (admin-only readiness for policy, CSV, vector memory and integrations)
- POST /grievance/submit, GET /grievance/my-grievances
- GET /grievance/all, GET /grievance/{id}, GET /grievance/{id}/actions
- GET /grievance/sla-alerts, PATCH /grievance/sla-alerts/{id}/acknowledge
- PUT /grievance/{id}/status
- POST /grievance/{id}/transfer
- PATCH /grievance/{id}/checklist/{item_key}
- POST /grievance/{id}/reopen
- GET /authorities/public (directory for the admin sign-in screen)
- GET and POST /authorities, PUT and DELETE /authorities/{authority_id}
- GET /auth/admins, GET /auth/admins/targets, POST /auth/admins
- GET /analytics/forecast/{category}, /analytics/hotspots,
  /analytics/hotspots/trends, POST /analytics/retrain

## Triage safeguards

- Sensitive reports enter Type 1 and the District Authority review queue.
- Routine, classifiable reports enter Type 2 and receive a Local Body work order
  after the citizen submits the report.
- Low-confidence or test-like reports remain Type 3 in Pending for human
  review. The system does not reject or archive them.
- Intake drafts do not create tickets. The client sends the conversation turns
  back with each message; once issue and location are clear, the response
  includes a triage preview. Sensitive reports can proceed without a location.
- Intake replies and English normalization use Gemini when configured. Without
  Gemini, the endpoint uses the original text and asks a local English, Hindi,
  or Marathi follow-up question.
- Checklist completion does not resolve a grievance. Resolving a sensitive
  grievance requires an authenticated administrator and a human resolution
  note.
- Autonomous triage, authority assignment, solution drafts, checklists,
  work-order creation, and reassignment records use the actor AI_SYSTEM. Human
  workflow actions use the authenticated user's email.

The frontend command desk now reads and writes through these APIs. Browser
storage holds only the latest response cache; the database remains the source
of truth.

## Stateful policy, case memory and incident links

- Every `/intake/draft` turn and `/grievance/submit` pass triage through a
  LangGraph policy graph. A stable session ID lets its checkpointer accumulate
  a turn count and the last 50 decision snapshots (category, tier, safety,
  duplicate and dispatch decision); it stores no report text, names, contact
  details or locations. Incomplete intake turns are recorded as
  `GATHERING_DETAILS` and cannot dispatch. SQLite deployments use a
  local checkpoint file beside the configured database; PostgreSQL deployments
  use the LangGraph PostgreSQL saver. If the optional graph runtime is
  unavailable, deterministic safety-first triage still runs and `/policy/status`
  reports the graph as unavailable.
- `backend/data/master_policy.csv` is a header-only ground-truth template. Add
  reviewed rows with `case_id,description,category,priority,tier,authority_id,region,resolution_note`.
  Valid tiers are `TYPE_1_SENSITIVE`, `TYPE_2_AUTOMATED`, and `TYPE_3_INVALID`.
  A character n-gram match must meet `MASTER_POLICY_MATCH_THRESHOLD` (default
  `0.86`) before its category, priority, tier, active authority and region can
  influence a decision. Safety classification always has precedence. Point
  `MASTER_POLICY_CSV` at an approved file to use another source; the default
  production CSV contains no synthetic policy rows.
- `backend/data/demo_master_policy.csv` contains synthetic routing examples
  with no claimed resolution outcomes. Use `MASTER_POLICY_CSV=./data/demo_master_policy.csv`
  only for local demos; the default remains the reviewed, initially empty CSV.
- ChromaDB stores locally sanitized case text (common email addresses, phone
  numbers and URLs are removed) using deterministic multilingual character
  hashing embeddings. Resolved cases are retrieved as precedents for solution
  drafts. Active duplicates are considered within 72 hours and require a
  semantic match plus corroborating category or location evidence.
- Every citizen report is persisted as its own grievance and audit trail.
  A likely active duplicate is linked to a `RootIncident`; a second routine
  work order is not created. The response includes the root ticket, match score
  and factors, and the citizen chatbot tells the reporter when a link was made.

## SLA alerts, webhook delivery and audit

- A background worker scans open cases on `SLA_SCAN_INTERVAL_SECONDS` (minimum
  15 seconds). At 75% of the current SLA window it creates one idempotent
  supervisor alert for that ticket and queues an outbox event. Transfers and
  citizen reopenings get a new alert window because the SLA due time changes.
- Set both `DISPATCH_WEBHOOK_URL` and `DISPATCH_WEBHOOK_SECRET` to enable
  delivery. The endpoint must use HTTPS; loopback HTTP is accepted for local
  development. Requests include `Idempotency-Key`, `X-Event-Type`, and an
  `X-Signature-SHA256` HMAC header. Failures retry with bounded exponential
  backoff. Payloads contain ticket/category/authority/work-order fields and an
  officer audit API path, never citizen names, email, phone or report text.
- Langfuse is optional. When both keys are configured, the policy graph emits
  only allowlisted operation/category/tier metadata; it never sends prompts,
  report text, location, names, phone or email. The officer inspector loads
  authenticated action history from `/grievance/{id}/actions` and links to a
  Langfuse trace when one is available.

## Multi-tier administrator provisioning

- District administrators can provision Tahsil and Local Body accounts.
  Tahsil administrators can provision Local Body accounts directly below
  their authority. Local Body administrators cannot provision accounts.
- `POST /auth/admins` requires a 12-character password and enforces the
  hierarchy on the server. Public `/auth/register` remains citizen-only.
  Provisioning creates an audit record; scoped GET endpoints show only the
  officers and target authorities visible to the signed-in administrator.
- Configure LangGraph, ChromaDB and Langfuse dependencies by installing
  `requirements-runtime.txt` with Python 3.11 through 3.13. The SQLite checkpointer
  is intended for a single service instance; use PostgreSQL for a multi-worker
  deployment.
