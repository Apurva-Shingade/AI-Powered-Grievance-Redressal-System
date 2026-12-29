# LokVani (IGRS 2.0) — Neon PostgreSQL Backups & Safe Restore Runbook

This guide explains how **automatic daily backups** work for LokVani's **Neon PostgreSQL** database and gives simple, copy-paste steps to **test a restore** safely without disturbing live citizen complaints or your 800 `mock_grievance_history` rows.

---

## 1. Enable & Verify Automatic Daily Backups in Neon

Neon PostgreSQL maintains continuous **Point-in-Time Recovery (PITR) / WAL history** automatically:
- **Free plan:** up to 24 hours (6 hours on Launch defaults depending on project settings) of instant restore history.
- **Scale / Business / Paid Launch plans:** configure **History Retention** to **7 days – 30 days** so daily snapshots and instant point-in-time recovery are guaranteed across deployment weeks.

### Checklist in Neon Console
1. Open [Neon Console](https://console.neon.tech) → select your **LokVani** project.
2. Go to **Settings → Storage → Restore Window (History Retention)**.
3. Set retention to **at least 7 days** for hackathon/staging or **14–30 days** for live municipal deployment.
4. Keep automated scheduled exports (optional defense-in-depth): run `pg_dump` nightly in a private CI/cron job to encrypted object storage (S3 / R2 / GCS).

---

## 2. How to Test a Backup Safely Using Instant Neon Branching (Zero Downtime)

You can test restoring production data in under 60 seconds without modifying the production branch:

1. In Neon Console, go to **Branches → Create Branch**.
2. Choose **Time / LSN**:
   - Select **Past** and pick yesterday's timestamp (or the exact timestamp before a test migration).
   - Name the branch `backup-verify-YYYYMMDD`.
3. Copy the new branch's **Connection String** (without committing it anywhere).
4. Run the LokVani backup integrity script from your local machine against the restored branch:

```powershell
$env:DATABASE_URL="postgresql://USER:PASSWORD@ep-restored-branch.neon.tech/neondb?sslmode=require"
.\backend\venv\Scripts\python.exe backend\scripts\backup_verify.py
```

5. Expected output confirms:
   - Core tables exist (`users`, `grievances`, `grievance_triage`, `grievance_tasks`, `repair_verifications`, `mock_grievance_history`, `policy_versions`, `ai_audit_logs`, `email_otp_challenges`).
   - Exactly **800** `mock_grievance_history` rows are intact (`OK`).
   - Zero orphaned triage/task records.
6. After verification passes, delete the temporary `backup-verify-YYYYMMDD` branch in Neon Console so you don't pay extra compute hours.

---

## 3. Manual Logical Backup & Restore (`pg_dump` / `pg_restore`)

For portable offline backups before major upgrades or schema changes:

### Export a Compressed Custom Backup
```powershell
# Use a shell env var — never commit DATABASE_URL or dumps with citizen PII to git
pg_dump "$env:PROD_DATABASE_URL" --format=custom --no-owner --no-acl --file="lokvani_backup_$(Get-Date -Format 'yyyyMMdd_HHmm').dump"
```

### Restore to a Staging / Test Database & Verify
```powershell
# 1. Point RESTORE_DATABASE_URL at a clean staging branch or local Postgres database
pg_restore --dbname="$env:RESTORE_DATABASE_URL" --clean --if-exists --no-owner --no-acl "lokvani_backup_YYYYMMDD_HHMM.dump"

# 2. Verify schema, live rows, and 800 mock_grievance_history rows
$env:DATABASE_URL="$env:RESTORE_DATABASE_URL"
.\backend\venv\Scripts\python.exe backend\scripts\backup_verify.py
```

---

## 4. Production Restore Rules

- **Never restore directly onto live `main` first.** Always restore into a **new Neon branch** or staging database, run `backend\scripts\backup_verify.py`, smoke-test `/healthz`, `/readyz`, and `/api/observability/stats`, and then promote or switch `DATABASE_URL` in Render.
- **Never commit `.dump`, `.sql`, or `.db` files** containing user accounts or grievances to Git (already blocked by `.gitignore`).
- If any `.env` credential or backup dump was ever exposed externally, **rotate the Neon database password** in Neon Console and update `DATABASE_URL` in Render immediately.
