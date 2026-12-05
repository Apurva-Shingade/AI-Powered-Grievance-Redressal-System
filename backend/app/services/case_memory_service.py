import hashlib
import math
import os
import re
import threading
from pathlib import Path
from typing import Any

from app.config import BACKEND_DIR


_lock = threading.Lock()
_collection = None
_initialization_error: str | None = None
_EMAIL = re.compile(r"\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b")
_PHONE = re.compile(r"(?<!\w)(?:\+?\d[\d ()-]{7,}\d)(?!\w)")
_URL = re.compile(r"https?://\S+", re.IGNORECASE)


def sanitize_case_text(text: str) -> str:
    """Remove common direct identifiers before local vector indexing."""
    value = _EMAIL.sub(" [email] ", text or "")
    value = _PHONE.sub(" [phone] ", value)
    value = _URL.sub(" [url] ", value)
    return " ".join(value.split())[:5000]


def _embedding(text: str) -> list[float]:
    # Small deterministic multilingual hashing embedding; no external embedding API.
    normalized = f"  {sanitize_case_text(text).casefold()}  "
    dimensions = 384
    values = [0.0] * dimensions
    for size, weight in ((2, 0.35), (3, 1.0), (4, 0.65)):
        for index in range(max(0, len(normalized) - size + 1)):
            gram = normalized[index:index + size]
            raw = hashlib.blake2b(gram.encode("utf-8"), digest_size=8).digest()
            number = int.from_bytes(raw, "big")
            bucket = number % dimensions
            values[bucket] += weight if number & 1 else -weight
    norm = math.sqrt(sum(value * value for value in values))
    return [value / norm for value in values] if norm else values


def text_cosine_similarity(left: str, right: str) -> float:
    """Compute cosine similarity between two texts using the local hashing embedding."""
    a, b = _embedding(left), _embedding(right)
    return max(0.0, min(1.0, sum(x * y for x, y in zip(a, b))))


def _get_collection():
    global _collection, _initialization_error
    if _collection is not None:
        return _collection
    with _lock:
        if _collection is not None:
            return _collection
        try:
            import chromadb

            configured = os.getenv("CHROMA_PERSIST_PATH", "").strip()
            path = Path(configured).expanduser() if configured else BACKEND_DIR / ".chroma"
            path.mkdir(parents=True, exist_ok=True)
            client = chromadb.PersistentClient(path=str(path))
            _collection = client.get_or_create_collection(
                name="grievance_case_memory",
                metadata={"hnsw:space": "cosine"},
                embedding_function=None,
            )
            _initialization_error = None
        except Exception as exc:
            _initialization_error = type(exc).__name__
            return None
    return _collection


def case_memory_status() -> dict[str, Any]:
    global _initialization_error
    collection = _get_collection()
    indexed_cases = 0
    if collection is not None:
        try:
            indexed_cases = int(collection.count())
            _initialization_error = None
        except Exception as exc:
            _initialization_error = type(exc).__name__
            return {"ready": False, "indexed_cases": 0, "error": _initialization_error}
    return {
        "ready": collection is not None,
        "indexed_cases": indexed_cases,
        "error": _initialization_error,
    }


def index_case(
    *,
    grievance_id: int,
    description: str,
    category: str | None,
    region: str | None,
    ward: str | None,
    status: str,
) -> bool:
    collection = _get_collection()
    if collection is None:
        return False
    document = sanitize_case_text(description)
    metadata = {
        "grievance_id": int(grievance_id),
        "category": (category or "").casefold()[:100],
        "region": (region or "").casefold()[:150],
        "ward": (ward or "").casefold()[:180],
        "status": (status or "Pending")[:50],
    }
    try:
        collection.upsert(
            ids=[f"grievance-{grievance_id}"],
            documents=[document],
            embeddings=[_embedding(document)],
            metadatas=[metadata],
        )
        return True
    except Exception:
        return False


def search_cases(
    description: str,
    limit: int = 12,
    where: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    collection = _get_collection()
    if collection is None:
        return []
    total = int(collection.count())
    if total == 0:
        return []
    try:
        n_results = max(1, min(limit, total, 30))
        query_kwargs: dict[str, Any] = {
            "query_embeddings": [_embedding(description)],
            "n_results": n_results,
            "include": ["documents", "metadatas", "distances"],
        }
        if where:
            query_kwargs["where"] = where
        result = collection.query(**query_kwargs)
        ids = (result.get("ids") or [[]])[0]
        docs = (result.get("documents") or [[]])[0]
        metas = (result.get("metadatas") or [[]])[0]
        distances = (result.get("distances") or [[]])[0]
        return [
            {
                "grievance_id": int((metadata or {}).get("grievance_id", identifier.rsplit("-", 1)[-1])),
                "description": document or "",
                "metadata": metadata or {},
                "similarity": max(0.0, min(1.0, 1.0 - float(distance or 0.0))),
            }
            for identifier, document, metadata, distance in zip(ids, docs, metas, distances)
        ]
    except Exception:
        return []


def find_precedents(db, description: str, *, exclude_grievance_id: int | None = None, limit: int = 3) -> list[dict[str, Any]]:
    from app.db import models

    matches = search_cases(description, limit=20, where={"status": "Resolved"})
    resolved_ids = [
        item["grievance_id"] for item in matches
        if item["grievance_id"] != exclude_grievance_id
        and item["similarity"] >= 0.25
        and item["metadata"].get("status") == "Resolved"
    ]
    similarity_by_id = {item["grievance_id"]: item["similarity"] for item in matches}
    if not resolved_ids:
        # Deterministic SQL fallback when ChromaDB is empty or unavailable.
        recent_resolved = (
            db.query(models.Grievance, models.GrievanceTriage)
            .outerjoin(models.GrievanceTriage, models.GrievanceTriage.grievance_id == models.Grievance.id)
            .filter(models.Grievance.status == "Resolved")
            .order_by(models.Grievance.created_at.desc())
            .limit(100)
            .all()
        )
        scored: list[tuple[float, models.Grievance, models.GrievanceTriage | None]] = []
        for grievance, triage in recent_resolved:
            if grievance.id == exclude_grievance_id:
                continue
            score = text_cosine_similarity(description, grievance.description)
            if score >= 0.25:
                scored.append((score, grievance, triage))
        scored.sort(key=lambda item: item[0], reverse=True)
        return [
            {
                "ticket_id": f"GRV-{grievance.id:06d}",
                "similarity": round(score, 4),
                "category": grievance.category,
                "description": sanitize_case_text(grievance.description)[:1200],
                "resolution_note": sanitize_case_text(triage.resolution_note or "")[:1200] if triage else "",
            }
            for score, grievance, triage in scored[:limit]
        ]

    rows = (
        db.query(models.Grievance, models.GrievanceTriage)
        .outerjoin(models.GrievanceTriage, models.GrievanceTriage.grievance_id == models.Grievance.id)
        .filter(models.Grievance.id.in_(resolved_ids))
        .all()
    )
    by_id = {grievance.id: (grievance, triage) for grievance, triage in rows}
    results = []
    for item in matches:
        pair = by_id.get(item["grievance_id"])
        if not pair:
            continue
        grievance, triage = pair
        if grievance.id == exclude_grievance_id or grievance.status != "Resolved":
            continue
        results.append({
            "ticket_id": f"GRV-{grievance.id:06d}",
            "similarity": round(float(similarity_by_id.get(grievance.id, item["similarity"])), 4),
            "category": grievance.category,
            "description": sanitize_case_text(grievance.description)[:1200],
            "resolution_note": sanitize_case_text(triage.resolution_note or "")[:1200] if triage else "",
        })
        if len(results) >= limit:
            break
    return results


def rebuild_case_index(db) -> int:
    from app.db import models

    rows = (
        db.query(models.Grievance, models.GrievanceTriage)
        .outerjoin(models.GrievanceTriage, models.GrievanceTriage.grievance_id == models.Grievance.id)
        .all()
    )
    indexed = 0
    for grievance, triage in rows:
        indexed += index_case(
            grievance_id=grievance.id,
            description=grievance.description,
            category=grievance.category,
            region=grievance.region,
            ward=triage.ward if triage else None,
            status=grievance.status,
        )
    return indexed
