"""Root ASGI entrypoint for Render / cloud deployment (`uvicorn main:app`)."""

from app.main import app

__all__ = ["app"]
