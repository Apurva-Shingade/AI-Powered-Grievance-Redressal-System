from contextlib import asynccontextmanager
import asyncio

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.auth.routes import router as auth_router
from app.config import ALLOWED_ORIGINS
from app.core.resilience import analytics_bulkhead, external_ai_bulkhead
from app.db.connection import SessionLocal, initialize_database
from app.routes import ai_router, analytics, authorities, grievance, intake, policy
from app.services.analytics_service import load_forecast_models
from app.services.authority_service import seed_default_authorities
from app.services.case_memory_service import case_memory_status, rebuild_case_index
from app.services.policy_gate import close_policy_gate, configure_policy_gate
from app.services.webhook_service import run_sla_worker


@asynccontextmanager
async def lifespan(app: FastAPI):
    initialize_database()
    with SessionLocal() as db:
        seed_default_authorities(db)
        if case_memory_status()["ready"]:
            rebuild_case_index(db)
    configure_policy_gate()
    load_forecast_models()
    stop_event = asyncio.Event()
    worker = asyncio.create_task(run_sla_worker(SessionLocal, stop_event))
    try:
        yield
    finally:
        stop_event.set()
        await worker
        close_policy_gate()
        external_ai_bulkhead.shutdown()
        analytics_bulkhead.shutdown()


app = FastAPI(
    title="SamadhanAI — IGRS 2.0",
    description="Three-tier grievance triage and District Authority command APIs.",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    expose_headers=[
        "X-Total-Count",
        "X-RateLimit-Limit",
        "X-RateLimit-Remaining",
        "Retry-After",
    ],
)

app.include_router(auth_router)
app.include_router(grievance.router)
app.include_router(authorities.router)
app.include_router(analytics.router)
app.include_router(ai_router.router)
app.include_router(intake.router)
app.include_router(policy.router)


@app.get("/")
def root():
    return {"message": "SamadhanAI IGRS 2.0 backend is running"}


@app.get("/health")
def health():
    return {"status": "ok"}
