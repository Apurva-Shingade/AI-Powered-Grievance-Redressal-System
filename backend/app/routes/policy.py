from datetime import date
import json
import os
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from sqlalchemy.orm import Session

from app.auth.dependencies import require_admin, require_district_admin
from app.core.resilience import app_cache, rate_limit
from app.db.connection import get_db
from app.db.models import Authority, User, WebhookOutbox
from app.db.schemas import (
    ActivePolicyResponse,
    C001ComparisonResponse,
    EscalationSweepResponse,
    LivePolicyApplyResponse,
    MasterPolicyRowCreate,
    PolicyBatchCompareResponse,
    PolicyLabHarnessResponse,
    PolicySurgeForecastResponse,
    PolicyVersionHistoryItem,
    SnapshotActivationResponse,
)
from app.services.prophet_forecaster import generate_surge_forecast
from app.services.case_memory_service import case_memory_status
from app.services.ground_truth_service import load_master_rows, master_csv_status, upsert_master_row
from app.services.live_policy_lab import (
    activate_policy_snapshot,
    build_c001_comparison,
    reset_to_v1_baseline,
    run_escalation_sweep,
    run_invalid_v3_copy_harness,
    test_invalid_v3_fixture,
)
from app.services.live_policy_manager import (
    apply_live_policy_update,
    get_active_policy,
    get_policy_history,
    record_malformed_policy_attempt,
)
from app.services.policy_gate import policy_gate_status


router = APIRouter(prefix="/policy", tags=["Policy and Case Memory"])
api_router = APIRouter(prefix="/api/policy", tags=["Live Policy & Schema Updates"])


@router.get("/status")
def get_policy_status(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    pending_webhooks = db.query(WebhookOutbox.id).filter(WebhookOutbox.status.in_(["PENDING", "RETRY"])).count()
    delivered_webhooks = db.query(WebhookOutbox.id).filter(WebhookOutbox.status == "DELIVERED").count()
    failed_webhooks = db.query(WebhookOutbox.id).filter(WebhookOutbox.status == "FAILED").count()
    return {
        "policy_gate": policy_gate_status(),
        "master_csv": master_csv_status(),
        "case_memory": case_memory_status(),
        "observability_enabled": bool(os.getenv("LANGFUSE_PUBLIC_KEY") and os.getenv("LANGFUSE_SECRET_KEY")),
        "dispatch_webhook_configured": bool(os.getenv("DISPATCH_WEBHOOK_URL") and os.getenv("DISPATCH_WEBHOOK_SECRET")),
        "webhook_outbox": {
            "pending": pending_webhooks,
            "delivered": delivered_webhooks,
            "failed": failed_webhooks,
        },
    }


@router.get("/ground-truth")
def list_ground_truth_rows(_admin: User = Depends(require_admin)):
    rows, error = load_master_rows()
    return {"status": master_csv_status(), "rows": rows, "error": error}


@router.post("/ground-truth", status_code=status.HTTP_201_CREATED)
def add_ground_truth_row(
    payload: MasterPolicyRowCreate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    require_district_admin(db, admin)
    if payload.authority_id:
        authority = db.query(Authority).filter(Authority.id == payload.authority_id, Authority.active.is_(True)).first()
        if not authority:
            raise HTTPException(status_code=422, detail="Active authority_id not found")
    row = upsert_master_row(payload.model_dump())
    return {"row": row, "status": master_csv_status()}


@router.get("/webhooks")
def list_webhook_outbox(
    limit: int = Query(default=30, ge=1, le=100),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    rows = (
        db.query(WebhookOutbox)
        .order_by(WebhookOutbox.created_at.desc())
        .limit(limit)
        .all()
    )
    return [
        {
            "id": row.id,
            "idempotency_key": row.idempotency_key,
            "event_type": row.event_type,
            "status": row.status,
            "attempts": row.attempts,
            "last_status_code": row.last_status_code,
            "last_error": row.last_error,
            "created_at": row.created_at,
            "delivered_at": row.delivered_at,
        }
        for row in rows
    ]


@api_router.get("/active", response_model=ActivePolicyResponse)
def read_active_policy(db: Session = Depends(get_db)):
    """Public live policy & dynamic form schema endpoint consumed by Citizen Intake & Admin."""
    return get_active_policy(db)


@api_router.get("/history", response_model=list[PolicyVersionHistoryItem])
def read_policy_history(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    """Return applied, superseded, and rejected live policy update versions."""
    return get_policy_history(db)


@api_router.post(
    "/apply",
    response_model=LivePolicyApplyResponse,
    dependencies=[Depends(rate_limit("policy-apply", max_requests=25, window_seconds=60))],
)
async def apply_policy_live(
    request: Request,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """Validate, apply atomically, and migrate open tickets for V2->V4 policy/schema updates."""
    require_district_admin(db, admin)
    content_type = (request.headers.get("content-type") or "").lower()
    raw_text = ""
    parsed: Any = None

    try:
        if "multipart/form-data" in content_type:
            form = await request.form()
            uploaded = form.get("file") or form.get("payload")
            if isinstance(uploaded, UploadFile) or hasattr(uploaded, "read"):
                raw_bytes = await uploaded.read()
                raw_text = raw_bytes.decode("utf-8-sig")
            elif uploaded is not None:
                raw_text = str(uploaded)
            else:
                raise HTTPException(
                    status_code=400,
                    detail="Upload a .json file in 'file' or provide a JSON payload.",
                )
        else:
            raw_bytes = await request.body()
            raw_text = raw_bytes.decode("utf-8-sig")

        parsed = json.loads(raw_text)
    except HTTPException:
        raise
    except UnicodeDecodeError as exc:
        err = "Uploaded policy file must be valid UTF-8 JSON."
        record_malformed_policy_attempt(db, raw_preview="", error_message=err)
        raise HTTPException(status_code=400, detail=err) from exc
    except json.JSONDecodeError as exc:
        err = f"Malformed policy JSON payload at line {exc.lineno}: {exc.msg}."
        record_malformed_policy_attempt(db, raw_preview=raw_text, error_message=err)
        raise HTTPException(status_code=400, detail=err) from exc

    if not isinstance(parsed, dict):
        err = "Policy update payload must be a JSON object."
        record_malformed_policy_attempt(db, raw_preview=raw_text, error_message=err)
        raise HTTPException(status_code=400, detail=err)

    return apply_live_policy_update(db, parsed, actor=admin.email)


@api_router.post(
    "/lab/activate/{version_tag}",
    response_model=SnapshotActivationResponse,
    dependencies=[Depends(rate_limit("policy-lab-activate", max_requests=25, window_seconds=60))],
)
def activate_official_snapshot(
    version_tag: str,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """Atomically activate V1 baseline or official V2/V3/V4 4-CSV snapshot from HackFusion_Policy_Updates."""
    require_district_admin(db, admin)
    if (version_tag or "").strip().upper() == "V1":
        return reset_to_v1_baseline(db, actor=admin.email)
    return activate_policy_snapshot(db, version_tag=version_tag, actor=admin.email)


@api_router.post(
    "/lab/test-invalid-v3",
    response_model=SnapshotActivationResponse,
    dependencies=[Depends(rate_limit("policy-lab-invalid-v3", max_requests=25, window_seconds=60))],
)
def trigger_invalid_v3_validation_test(
    fixture: str = Query(default="unsafe_closure.csv", max_length=64),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """Test a corrupted invalid_V3 snapshot atomically, returning exact row # + cause without altering active rules."""
    require_district_admin(db, admin)
    return test_invalid_v3_fixture(db, fixture_name=fixture, actor=admin.email)


@api_router.post(
    "/lab/run-harness",
    response_model=PolicyLabHarnessResponse,
    dependencies=[Depends(rate_limit("policy-lab-harness", max_requests=10, window_seconds=60))],
)
def run_full_invalid_v3_harness(
    activate_valid_sequence: bool = Query(default=False),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """Copy V3/ into temp folders, test all 4 invalid_V3 master swaps atomically, verify prior version stays active,
    and optionally activate valid V3 followed by V4.
    """
    require_district_admin(db, admin)
    return run_invalid_v3_copy_harness(
        db,
        actor=admin.email,
        activate_valid_sequence=activate_valid_sequence,
    )


@api_router.post(
    "/lab/upload",
    response_model=SnapshotActivationResponse,
    dependencies=[Depends(rate_limit("policy-lab-upload", max_requests=25, window_seconds=60))],
)
async def upload_and_activate_snapshot(
    version_tag: str = Form(...),
    department_directory: UploadFile = File(...),
    grievance_category_master: UploadFile = File(...),
    local_rules: UploadFile = File(...),
    fields: UploadFile = File(...),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """Upload a 4-CSV snapshot bundle (e.g. a copy of V3 with an invalid_V3 master file) and validate atomically."""
    require_district_admin(db, admin)
    max_csv_bytes = 2 * 1024 * 1024
    uploads = {
        "department_directory.csv": department_directory,
        "grievance_category_master.csv": grievance_category_master,
        "local_rules.csv": local_rules,
        "fields.csv": fields,
    }
    buffers: dict[str, bytes] = {}
    for fname, up in uploads.items():
        data = await up.read()
        if len(data) > max_csv_bytes:
            raise HTTPException(
                status_code=413,
                detail=f"{fname} exceeds maximum 2 MB configuration file limit.",
            )
        buffers[fname] = data
    return activate_policy_snapshot(
        db,
        version_tag=version_tag,
        buffers=buffers,
        actor=admin.email,
    )


@api_router.get("/lab/c001-preview", response_model=C001ComparisonResponse)
def get_c001_lab_comparison(
    taluka: str = Query(default="Nanded", max_length=120),
    db: Session = Depends(get_db),
):
    """Return V1->V4 comparison for C001 pothole case in the requested taluka (default Nanded)."""
    return build_c001_comparison(db, taluka=taluka)


@api_router.post(
    "/lab/escalate-check",
    response_model=EscalationSweepResponse,
    dependencies=[Depends(rate_limit("policy-lab-escalate", max_requests=25, window_seconds=60))],
)
def trigger_escalation_sweep(
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """Advance expired duty/supervisor escalation timers one level at a time without resetting SLA age."""
    return run_escalation_sweep(db, actor=admin.email)


@api_router.get(
    "/lab/batch-compare",
    response_model=PolicyBatchCompareResponse,
    dependencies=[Depends(rate_limit("policy-lab-batch", max_requests=12, window_seconds=60))],
)
def get_policy_batch_comparison(
    demo_date: str = Query(default="2026-12-29", max_length=16),
    limit: int | None = Query(default=None, ge=1, le=8000),
):
    """Run read-only NEW vs OPEN batch evaluation across V2/V3/V4 policy_cases.csv (no dedup, no LLM, no DB writes)."""
    try:
        parsed_date = date.fromisoformat((demo_date or "2026-12-29").strip())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="demo_date must be YYYY-MM-DD (e.g. 2026-12-29).") from exc

    cache_key = f"policy_lab:batch:{parsed_date.isoformat()}:{limit or 'full'}"
    cached = app_cache.get(cache_key)
    if cached is not None:
        return cached

    from scripts.verify_policy_cases import verify_invalid_v3_files, verify_snapshot_cases

    versions_out: list[dict[str, Any]] = []
    for tag in ("V2", "V3", "V4"):
        res = verify_snapshot_cases(tag, limit=limit, demo_date=parsed_date)
        versions_out.append({
            "version_tag": res["version_tag"],
            "demo_date": res["demo_date"],
            "total_evaluated": res["total_evaluated"],
            "departments_count": res["departments_count"],
            "categories_count": res["categories_count"],
            "local_rules_table_count": res["local_rules_table_count"],
            "fields_count": res["fields_count"],
            "overdue_open_count": res["overdue_open_count"],
            "overdue_new_count": res["overdue_new_count"],
            "elapsed_ms": res["elapsed_ms"],
            "by_state": res["by_state"],
        })

    invalid_reports = verify_invalid_v3_files()
    payload = {
        "demo_date": parsed_date.isoformat(),
        "versions": versions_out,
        "invalid_v3_rejected_count": sum(1 for item in invalid_reports if item.get("rejected")),
        "llm_calls_made": 0,
        "db_writes_made": 0,
    }
    return app_cache.set(cache_key, payload, ttl_seconds=120.0)


@api_router.get(
    "/lab/surge-forecast",
    response_model=PolicySurgeForecastResponse,
    dependencies=[Depends(rate_limit("policy-lab-surge", max_requests=30, window_seconds=60))],
)
def get_policy_lab_surge_forecast(
    days_ahead: int = Query(default=7, ge=1, le=14),
    db: Session = Depends(get_db),
):
    """Return 7-day district surge & taluka/department SLA risk summary (PII-free)."""
    return generate_surge_forecast(db, days_ahead=days_ahead)
