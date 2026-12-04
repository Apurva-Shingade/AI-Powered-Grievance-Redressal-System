from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.auth.routes import router as auth_router
from app.config import ALLOWED_ORIGINS
from app.db.connection import SessionLocal, initialize_database
from app.routes import ai_router, analytics, authorities, grievance
from app.services.authority_service import seed_default_authorities
from app.services.forecast_manager import load_forecast_models


@asynccontextmanager
async def lifespan(app: FastAPI):
    initialize_database()
    with SessionLocal() as db:
        seed_default_authorities(db)
    load_forecast_models()
    yield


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
)

app.include_router(auth_router)
app.include_router(grievance.router)
app.include_router(authorities.router)
app.include_router(analytics.router)
app.include_router(ai_router.router)


@app.get("/")
def root():
    return {"message": "SamadhanAI IGRS 2.0 backend is running"}


@app.get("/health")
def health():
    return {"status": "ok"}
