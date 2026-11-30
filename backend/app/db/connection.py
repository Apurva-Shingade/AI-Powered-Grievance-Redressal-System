import os
import ssl
from sqlalchemy import create_engine
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker
from dotenv import load_dotenv

load_dotenv()

DATABASE_URL = os.getenv("DATABASE_URL")

connect_args = {}
if DATABASE_URL:
    if "pg8000" in DATABASE_URL:
        # Neon requires TLS/SSL; pg8000 expects an explicit ssl_context
        connect_args = {"ssl_context": ssl.create_default_context()}
    elif DATABASE_URL.startswith("sqlite"):
        # Required for SQLite with FastAPI multi-threading
        connect_args = {"check_same_thread": False}

engine = create_engine(DATABASE_URL, connect_args=connect_args)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()