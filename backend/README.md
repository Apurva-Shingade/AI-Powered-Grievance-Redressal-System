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

Create backend/.env as needed:

~~~env
DATABASE_URL=sqlite:///./igrs.db
JWT_SECRET=replace-with-a-long-random-secret
CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
GEMINI_API_KEY=
GEMINI_MODEL=gemini-2.5-flash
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
- POST /grievance/submit, GET /grievance/my-grievances
- GET /grievance/all, GET /grievance/{id}, GET /grievance/{id}/actions
- PUT /grievance/{id}/status
- POST /grievance/{id}/transfer
- PATCH /grievance/{id}/checklist/{item_key}
- POST /grievance/{id}/reopen
- GET /authorities/public (directory for the admin sign-in screen)
- GET and POST /authorities, PUT and DELETE /authorities/{authority_id}
- GET /analytics/forecast/{category}, /analytics/hotspots,
  /analytics/hotspots/trends, POST /analytics/retrain

## Triage safeguards

- Sensitive reports enter Type 1 and the District Authority review queue.
- Routine, classifiable reports enter Type 2 and receive a Local Body work order
  after the citizen submits the report.
- Low-confidence or test-like reports remain Type 3 in Pending for human
  review. The system does not reject or archive them.
- Checklist completion does not resolve a grievance. Resolving a sensitive
  grievance requires an authenticated administrator and a human resolution
  note.
- Autonomous triage, authority assignment, solution drafts, checklists,
  work-order creation, and reassignment records use the actor AI_SYSTEM. Human
  workflow actions use the authenticated user's email.

The frontend command desk now reads and writes through these APIs. Browser
storage holds only the latest response cache; the database remains the source
of truth.
