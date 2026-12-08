# LokVani AI Testing & Benchmarking Guide

All commands below are written for **Windows PowerShell 5.1** from the repository root (`c:\Users\apurv\AI-Powered-Grievance-Redressal-System`).

> Note: Run backend Python directly via `backend\venv\Scripts\python.exe` (rather than `uvicorn.exe`) if Windows Application Control blocks venv wrapper executables.

## 1. Start Production-Feasible Servers (Always benchmark against production Next.js, not `next dev`)

### Backend (FastAPI + Uvicorn)
For local SQLite fallback (if Neon DNS is unavailable on the current network):
```powershell
cd backend
$env:DATABASE_URL = "sqlite:///./grievance.db"
.\venv\Scripts\python.exe run.py
```

For high-concurrency Load / Stress benchmarking (optional server-side rate-limit scaling):
```powershell
cd backend
$env:DATABASE_URL = "sqlite:///./grievance.db"
$env:RATE_LIMIT_SCALE = "10"
.\venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --backlog 2048
```

### Frontend (Next.js Production Build)
```powershell
cd frontend
npm run build
.\node_modules\.bin\next.cmd start -H 127.0.0.1 -p 3000
```

## 2. Security, RBAC, IDOR, Rate-Limit & Resilience Tests (Automated Suite)
Covers SQL injection, JWT expiry/forged/`alg=none` attacks, citizen/authority RBAC & IDOR boundaries, `X-Forwarded-For` spoofing prevention, NUL-byte (`400`) & oversized-payload (`413`) middleware guards, cache-stampede single-flight protection, circuit breakers, and bulkhead shedding (`503`):
```powershell
backend\venv\Scripts\python.exe backend\tests\test_security_and_resilience.py
```

## 3. Performance, Load, Spike & Stress Tests
### Zero-dependency Python Benchmark Suite (Backend + Frontend)
```powershell
backend\venv\Scripts\python.exe scripts\perf_suite.py --backend-url http://127.0.0.1:8000 --frontend-url http://127.0.0.1:3000
```
*With default `RATE_LIMIT_SCALE=1`, `spike_analytics_hotspots_ratelimit` (80 requests / 40 concurrent) verifies graceful `429` shedding after 60 req/min with zero `500` errors.*

### Multi-phase Artillery Suite
```powershell
npx.cmd --yes --package=artillery@2.0.34 artillery run scripts/artillery-suite.yml
```

## 4. Security Headers, Metadata & SEO Audit (`robots.txt`, CSP, XFO, Meta Descriptions)
```powershell
node scripts/frontend_audit.mjs http://127.0.0.1:3000
```

## 5. Lighthouse, Responsive Visual & Network Throttling Testing
1. Open `http://127.0.0.1:3000/user/dashboard` (built with `npm run build && npm run start`) in Chrome DevTools / Lighthouse (Desktop & Mobile).
2. Responsive viewport check matrix:
   - `320 x 568` (small mobile)
   - `375 x 812` (mobile portrait)
   - `768 x 1024` (tablet)
   - `1440 x 900` (desktop)
   Key routes: `/`, `/user/dashboard`, `/user/complaint`, `/admin`, `/auth/login/user`, `/auth/login/admin`.
3. Network throttling check (Chrome DevTools -> Network -> **Offline** / **Slow 3G**):
   - Going offline activates the `"Offline mode"` banner (`NetworkStatusBanner`) cleanly and surfaces clear actionable errors on mutations.
   - Idempotent `GET` reads automatically retry up to 2 times with exponential backoff on timeouts (`15s` timeout) / `502`/`503`/`504`/`429`, while non-idempotent `POST`/`PUT`/`PATCH`/`DELETE` requests never auto-duplicate.
