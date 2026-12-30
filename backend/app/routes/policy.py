from datetime import date
import json
import os
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from sqlalchemy.orm import Session

from app.auth.dependencies import require_admin, require_district_admin
from app.core.resilience import app_cache, rate_limit
from app.db.connection import get_db
from app.db.models import Authority, Grievance, GrievanceAction, GrievanceEvent, User, WebhookOutbox
from app.db.schemas import (
    ActivePolicyResponse,
    C001ComparisonResponse,
    EscalationSweepResponse,
    LivePolicyApplyResponse,
    MasterPolicyRowCreate,
    PolicyBatchCompareResponse,
    PolicyLabCasesResponse,
    PolicyLabHarnessResponse,
    PolicyLabStageTransitionRequest,
    PolicyLabStageTransitionResponse,
    PolicySurgeForecastResponse,
    PolicyVersionHistoryItem,
    SnapshotActivationResponse,
)
from app.services.analytics_service import invalidate_analytics_cache
from app.services.incident_service import format_ticket_code
from app.services.observability_service import invalidate_observability_cache, observe_policy
from app.services.prophet_forecaster import generate_surge_forecast
from sqlalchemy.orm import joinedload, selectinload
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


_LAB_ALLOWED_TRANSITIONS: dict[str, list[str]] = {
    "V1": ["V2"],
    "V2": ["V3"],
    "V3": ["INVALID_V3", "V2", "V4"],
    "INVALID_V3": ["V2", "V4"],
    "V4": [],
}
_STAGE_TO_VERSION_INT: dict[str, int] = {
    "V1": 1,
    "V2": 2,
    "V3": 3,
    "INVALID_V3": 3,
    "V4": 4,
}


def _resolve_stage_from_grievance(g: Grievance) -> tuple[str, str]:
    ver_action = next(
        (a for a in reversed(g.actions or []) if a.action == "POLICY_VERSION_LABELLED"),
        None,
    )
    details = dict(ver_action.details or {}) if ver_action else {}
    raw_label = str(
        details.get("policy_version_label") or f"V{int(g.policy_version_applied or 1)}"
    ).strip().upper()
    if raw_label not in _LAB_ALLOWED_TRANSITIONS:
        raw_label = "V1"
    reason = str(details.get("policy_version_reason") or "").strip()
    return raw_label, reason


def _resolve_lab_grievance_numeric_id(ref: str) -> int:
    cleaned = (ref or "").strip().upper()
    if cleaned.startswith("GRV-"):
        cleaned = cleaned[4:]
    elif cleaned.startswith("GRV"):
        cleaned = cleaned[3:]
    if not cleaned.isdigit() or int(cleaned) <= 0:
        raise HTTPException(status_code=404, detail="Grievance not found")
    return int(cleaned)


@api_router.get(
    "/lab/cases",
    response_model=PolicyLabCasesResponse,
    dependencies=[Depends(rate_limit("policy-lab-cases", max_requests=60, window_seconds=60))],
)
def list_policy_lab_cases(
    stage: str = Query(default="ALL", max_length=20),
    limit: int = Query(default=60, ge=1, le=200),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    """List complaints in the Admin Policy Lab grouped by V1 / V2 / V3 / INVALID_V3 / V4 stage."""
    norm_filter = (stage or "ALL").strip().upper()
    rows = (
        db.query(Grievance)
        .options(
            joinedload(Grievance.triage),
            selectinload(Grievance.actions),
        )
        .order_by(Grievance.created_at.desc(), Grievance.id.desc())
        .limit(400)
        .all()
    )
    counts: dict[str, int] = {"V1": 0, "V2": 0, "V3": 0, "INVALID_V3": 0, "V4": 0}
    items: list[dict[str, Any]] = []
    for g in rows:
        label, reason = _resolve_stage_from_grievance(g)
        counts[label] = counts.get(label, 0) + 1
        if norm_filter != "ALL" and label != norm_filter:
            continue
        if len(items) < limit:
            items.append({
                "id": g.id,
                "grievance_id": format_ticket_code(g.id),
                "category": g.category or "General",
                "taluka": g.taluka or g.region or "Nanded",
                "status": g.status,
                "landmark": g.triage.landmark if g.triage else None,
                "description_preview": (g.description or "")[:180],
                "policy_version_label": label,
                "policy_version_reason": reason or None,
                "allowed_transitions": list(_LAB_ALLOWED_TRANSITIONS.get(label, [])),
                "created_at": g.created_at,
            })

    return {
        "stage_filter": norm_filter,
        "total": sum(counts.values()) if norm_filter == "ALL" else counts.get(norm_filter, 0),
        "counts_by_stage": counts,
        "cases": items,
    }


@api_router.post(
    "/lab/cases/{grievance_ref}/transition",
    response_model=PolicyLabStageTransitionResponse,
    dependencies=[Depends(rate_limit("policy-lab-transition", max_requests=40, window_seconds=60))],
)
def transition_policy_lab_case_stage(
    grievance_ref: str,
    payload: PolicyLabStageTransitionRequest,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """Transition a complaint cleanly along V1 -> V2 -> V3 <-> INVALID_V3 -> V2 / V4."""
    numeric_id = _resolve_lab_grievance_numeric_id(grievance_ref)
    g = (
        db.query(Grievance)
        .options(
            joinedload(Grievance.triage),
            selectinload(Grievance.actions),
        )
        .filter(Grievance.id == numeric_id)
        .first()
    )
    if g is None:
        raise HTTPException(status_code=404, detail="Grievance not found")

    prev_stage, _ = _resolve_stage_from_grievance(g)
    target = payload.target_stage.upper()
    allowed = _LAB_ALLOWED_TRANSITIONS.get(prev_stage, [])
    if target not in allowed:
        raise HTTPException(
            status_code=409,
            detail=(
                f"Transition {prev_stage} -> {target} is not allowed. "
                f"Allowed next stage(s) from {prev_stage}: {', '.join(allowed) if allowed else 'none'}."
            ),
        )

    cleaned_reason = " ".join(payload.reason.split())[:500]
    manual_landmark = (payload.landmark or "").strip()[:240] or None
    if manual_landmark and g.triage is not None:
        g.triage.landmark = manual_landmark

    g.policy_version_applied = _STAGE_TO_VERSION_INT[target]
    if target == "INVALID_V3":
        g.status = "CLARIFICATION_NEEDED"
    elif target == "V2" and prev_stage == "V1":
        # Admin asked for more info when escalating V1 -> V2
        if g.status not in {"Resolved", "RESOLVED", "CLOSED"}:
            g.citizen_reply_status = "AWAITING_REPLY"

    ticket_code = format_ticket_code(g.id)
    trace_url: Optional[str] = None
    with observe_policy(
        operation="policy_lab.stage_transition",
        seed=f"stage-{ticket_code}-{prev_stage}-{target}",
        category=f"{target} ({g.category or 'General'})",
        tier=target,
    ) as telemetry:
        trace_url = telemetry.get("trace_url")

    reason_text = f"Transitioned {prev_stage} -> {target}: {cleaned_reason}"
    db.add(
        GrievanceAction(
            grievance_id=g.id,
            actor=admin.email,
            action="POLICY_VERSION_LABELLED",
            details={
                "policy_version_label": target,
                "policy_version_number": _STAGE_TO_VERSION_INT[target],
                "previous_stage": prev_stage,
                "policy_version_source": "admin_lab_transition",
                "policy_version_reason": reason_text,
                "landmark": manual_landmark,
                "langfuse_trace_url": trace_url,
            },
        )
    )
    db.add(
        GrievanceEvent(
            grievance_id=g.id,
            root_incident_id=g.root_incident_id,
            event_type="POLICY_VERSION_LABELLED",
            actor=admin.email,
            previous_status=g.status,
            new_status=g.status,
            message=reason_text,
            event_metadata={
                "policy_version_label": target,
                "previous_stage": prev_stage,
                "landmark": manual_landmark,
            },
        )
    )
    db.commit()
    invalidate_analytics_cache()
    invalidate_observability_cache()

    return {
        "id": g.id,
        "grievance_id": ticket_code,
        "previous_stage": prev_stage,
        "new_stage": target,
        "reason": cleaned_reason,
        "landmark": g.triage.landmark if g.triage else manual_landmark,
        "allowed_transitions": list(_LAB_ALLOWED_TRANSITIONS.get(target, [])),
        "langfuse_trace_url": trace_url,
    }
