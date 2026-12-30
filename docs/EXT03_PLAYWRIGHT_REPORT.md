# Extension 03 — Playwright Live E2E Verification Report

**Date:** 2026-12-30  
**Targets:** Next.js frontend (`http://localhost:3000` — HTTP `200`) + FastAPI backend (`http://localhost:8000` — HTTP `200`)  
**Tool:** Playwright MCP  
**Overall Status:** **PARTIAL — PASS on Intake, Auto-Split, Citizen Task View & PII-Redacted `/observability`; BLOCKED on Officer Dashboard Mutations (requires Officer sign-in)**

---

## Created Reference IDs

| Entity | Reference | Status / Details |
| --- | --- | --- |
| Citizen Account | `Ext03 Tester` (`ex***@example.com`, registered via 6-digit OTP UI) | Authenticated |
| Complaint | **`GRV-000047`** | `Assigned to Officer` (`Policy V1 · VALID V1 BASELINE`) |
| Root Incident | `INC-0026` | Spawned individually for `GRV-000047` |
| Work Order | `WO-2EED7F` | `Water Supply & Drainage Board` (`2d SLA`, `01 Jan 2027, 10:50 pm`) |
| Child Task 1 | **`TSK-0018`** | `D002 · Water Supply Department` — *Repair burst water pipeline* → **`READY`** (`Ready to Start`, deadline `31 Dec 2026, 04:50 pm`) |
| Child Task 2 | **`TSK-0019`** | `D005 · Electricity Distribution Department` — *Inspect damaged streetlight & electrical pole* → **`READY`** (`Ready to Start`) |
| Child Task 3 | **`TSK-0020`** | `D001 · Public Works Department` — *Repair damaged road surface* → **`BLOCKED`** (`Waiting on Prerequisite`, deadline `01 Jan 2027, 10:50 am`) |

---

## Step-by-Step Results

### Step 1 — Multi-Department Auto-Split (Burst Pipe Complaint) — **PASS (Intake & Citizen View) / BLOCKED (Officer View)**
- **Submitted exact statement:** `"A burst pipe damaged the road and a streetlight in Nanded."`
- **Location:** Geolocation `19.169200° N, 77.319700° E`, Taluka `Nanded`, Landmark `Near Vazirabad Chowk, Nanded`.
- **AI Triage Preview (`POST /ai/classify` → `200 OK`):**
  - `Auto-detected Category: Water Supply & Drainage`
  - `Multi-Department Split Detected (3 Linked Tasks)` · `Auto-created on submission`
  - `D002` (`READY · Parallel`) — `Repair burst water pipeline` (`Water Supply Department · 18h SLA`)
  - `D005` (`READY · Parallel`) — `Inspect damaged streetlight & electrical pole` (`Electricity Distribution Department · 24h SLA`)
  - `D001` (`BLOCKED · Waits`) — `Repair damaged road surface` (`Public Works Department · 36h SLA`)
  - Screenshot: [`docs/ext03_screenshots/01_intake_triage_preview.png`](ext03_screenshots/01_intake_triage_preview.png)
- **Live Submission Receipt (`POST /grievances` → `201 Created`):**
  - `GRV-000047` created with `Policy V1 · VALID V1 BASELINE`.
  - `AI Automatically Split Into 3 Linked Department Tasks` (`READY teams assigned & notified automatically`):
    - `TSK-0018 Repair burst water pipeline (D002)` — `READY`
    - `TSK-0019 Inspect damaged streetlight & electrical pole (D005)` — `READY`
    - `TSK-0020 Repair damaged road surface (D001)` — `BLOCKED`
  - Screenshot: [`docs/ext03_screenshots/02_live_receipt.png`](ext03_screenshots/02_live_receipt.png)
- **Citizen Dashboard (`/user/dashboard`) live task rendering:**
  - `Decomposed GRV-000047 into 3 linked department task(s): TSK-0018 [READY], TSK-0019 [READY], TSK-0020 [BLOCKED].`
  - Parent banner: **`Grievance stays open until all required tasks are completed (0 / 3 done).`**
  - `TSK-0018` (`Ready to Start`, `D002 · Water Supply Department`, `Deadline: 31 Dec 2026, 04:50 pm`)
  - `TSK-0019` (`Ready to Start`, `D005 · Electricity Distribution Department`)
  - `TSK-0020` (`Waiting on Prerequisite`, `D001 · Public Works Department`, `Deadline: 01 Jan 2027, 10:50 am`, **`Must wait until: Water Supply Department — Repair burst water pipeline is completed`**)
  - Screenshot: [`docs/ext03_screenshots/03_citizen_dashboard_tasks.png`](ext03_screenshots/03_citizen_dashboard_tasks.png)
- **Officer Dashboard (`/admin`):** Redirected to **Officer Command Sign In** (`district.collector@nanded.gov.in`, provisioned password required). Admin credentials from `backend/.env` were not exposed in Playwright logs or injected directly into `localStorage`.

### Step 2 — Verify Road Repair Is Blocked Until Pipe Is Fixed — **BLOCKED (awaiting Officer login)**
- Live UI attempt to start/complete `TSK-0020` and close `GRV-000047`, complete `TSK-0018`, and verify `TSK-0020` auto-unblocks from `BLOCKED → READY` was **not executed in Playwright** because `/admin` requires Officer sign-in.
- *(Note: The exact backend rule was verified in `backend/tests/test_task_orchestration.py` and `backend/tests/test_ext02_ext03_guards.py` earlier in this session: `10/10` passed, including `POST /api/tasks/{id}/status` returning `409 Conflict` with plain-English blocker text.)*

### Step 3 — Verify `A → B → A` Hand-Off Loop Stops & Escalates — **BLOCKED (awaiting Officer login)**
- Live UI transfer hand-offs (`Department A → Department B → Department A` with reasons `"Checking jurisdiction"` and `"Returning to original team"`) were **not executed in Playwright** because `/admin` requires Officer sign-in.
- *(Note: Verified via unit tests in `test_task_orchestration.py`, including PII-redacted Langfuse `HANDOFF_LOOP_ESCALATED` span export.)*

### Step 4 — Verify Complete Closure & Observability Audit — **PASS (`/observability` PII Check) / BLOCKED (Closure & Loop Trace)**
- **`/observability` (Public View, Read-Only):**
  - Trace entry visible for **`GRV-000047`**:
    - `GRV-000047 SUCCESS 1m ago TIER_2_ROUTINE WO-2EED7F 1.54s TIER_2_ROUTINE processed for Water Supply in Nanded -> WO-2EED7F`
    - Summary: `[PII-Redacted Summary]TIER_2_ROUTINE processed for Water Supply in Nanded -> WO-2EED7F` · `Water Supply · Nanded`
  - **PII Redaction Check:** Citizen email (`ext03.pw.test@example.com`) and personal data do **not** appear anywhere in the public trace feed.
  - Screenshot: [`docs/ext03_screenshots/04_observability_audit.png`](ext03_screenshots/04_observability_audit.png)
- Parent closure gate lift and post-loop escalation trace on `/observability` remain **pending Officer sign-in**.

---

## Console & Network Observations

| Request / Event | Status | Note |
| --- | --- | --- |
| `POST http://localhost:8000/ai/classify` | `200 OK` | Both initial and resumed triage previews succeeded |
| `POST http://localhost:8000/grievances` (first attempt) | **`401 Unauthorized`** | Pre-existing browser session token for `UI Citizen Tester` had expired; UI prompted Citizen Login/Sign Up (1 console error logged from this stale token) |
| `POST /auth/otp/request`, `/auth/otp/verify`, `/auth/register` | `200`, `200`, `201` | Fresh OTP registration completed cleanly and draft resumed with GPS preserved |
| `POST http://localhost:8000/grievances` (second attempt) | `201 Created` | Created `GRV-000047` + `TSK-0018`, `TSK-0019`, `TSK-0020` |
| `GET /api/grievances/47/tasks`, `/api/grievances/47/timeline` | `200 OK` | Loaded cleanly on `/user/dashboard` |
| `GET /api/observability/traces?limit=25&offset=0` & `/stats` | `ERR_ABORTED` then `200 OK` | Initial mount request aborted (likely React StrictMode double-mount/cancel), immediately succeeded on retry with `200 OK` |
| Unexpected `5xx` errors | None | Zero `5xx` responses observed |
| Minor UI polish note | Cosmetic | In Step 3 Live Receipt (`02_live_receipt.png`), `TSK-0018Repair burst water pipeline` renders without a visible space between task code and title in text nodes (accessibility snapshot concatenation; worth adding a small `gap`/space check if desired) |

---

## How to Complete Steps 2–4 Live

1. Sign in as **District Collectorate Apex** (`district.collector@nanded.gov.in`) in the Playwright browser session at `http://localhost:3000/admin`.
2. Open **`/admin/grievances/GRV-000047`**.
3. Run:
   - Attempt to start/complete `TSK-0020` (confirm blocked) & confirm parent cannot close (`0 / 3 done`).
   - Complete `TSK-0018` (Water Supply) → confirm `TSK-0020` flips `BLOCKED` → `READY` (`1 / 3 done`, parent still open).
   - Transfer `TSK-0019` (`D005 → D003`, `"Checking jurisdiction"`) and back (`D003 → D005`, `"Returning to original team"`) → confirm loop banner, `ESCALATED` status, senior owner, and transfer history.
   - Complete remaining required tasks and confirm closure gate lifts, then re-check `/observability`.
