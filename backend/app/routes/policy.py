import os

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.auth.dependencies import require_admin, require_district_admin
from app.db.connection import get_db
from app.db.models import Authority, User, WebhookOutbox
from app.db.schemas import MasterPolicyRowCreate
from app.services.case_memory_service import case_memory_status
from app.services.ground_truth_service import load_master_rows, master_csv_status, upsert_master_row
from app.services.policy_gate import policy_gate_status


router = APIRouter(prefix="/policy", tags=["Policy and Case Memory"])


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
