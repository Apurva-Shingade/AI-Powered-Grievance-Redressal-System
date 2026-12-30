import hashlib
import math
import os
import re
import threading
from pathlib import Path
from typing import Any

from app.config import BACKEND_DIR
from app.core.resilience import app_cache


_lock = threading.Lock()
_collection = None
_incident_collection = None
_history_collection = None
_initialization_error: str | None = None
_HISTORY_VEC_CACHE_TTL = 600.0
_EMAIL = re.compile(r"\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b")
_PHONE = re.compile(r"(?<!\w)(?:\+?\d[\d ()-]{7,}\d)(?!\w)")
_URL = re.compile(r"https?://\S+", re.IGNORECASE)


def sanitize_case_text(text: str) -> str:
    """Remove common direct identifiers before local vector indexing."""
    value = _EMAIL.sub(" [email] ", text or "")
    value = _PHONE.sub(" [phone] ", value)
    value = _URL.sub(" [url] ", value)
    return " ".join(value.split())[:5000]


def sanitize_retrieved_case_text(text: str) -> tuple[str, bool]:
    """Redact PII and neutralize embedded prompt-injection text in retrieved RAG cases."""
    from app.services.policy_gate import detect_prompt_injection_signals, neutralize_prompt_injection

    cleaned = sanitize_case_text(text)
    signals = detect_prompt_injection_signals(cleaned)
    if not signals:
        return cleaned, False
    neutralized = neutralize_prompt_injection(cleaned)
    return " ".join(neutralized.split())[:5000], True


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


_DEVANAGARI_RE = re.compile(r"[\u0900-\u097f]")
_DEV_CONS = {
    "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n",
    "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n",
    "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
    "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
    "प": "p", "फ": "f", "ब": "b", "भ": "bh", "म": "m",
    "य": "y", "र": "r", "ल": "l", "ळ": "l", "व": "v",
    "श": "sh", "ष": "sh", "स": "s", "ह": "h",
    "क़": "q", "ख़": "kh", "ग़": "g", "ज़": "z", "ड़": "d", "ढ़": "dh", "फ़": "f",
}
_DEV_VOWELS = {
    "अ": "a", "आ": "a", "इ": "i", "ई": "i", "उ": "u", "ऊ": "u",
    "ऋ": "ri", "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au",
    "ऑ": "o", "ॲ": "a", "ऍ": "e",
}
_DEV_MATRAS = {
    "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u",
    "ृ": "ri", "े": "e", "ै": "ai", "ो": "o", "ौ": "au",
    "ॉ": "o", "ॅ": "a", "्": "", "ं": "n", "ँ": "n", "ः": "h", "़": "",
}
_DEV_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")
_DEV_POSTPOSITION_SUFFIX_RE = re.compile(
    r"(?:वरील|वतील|मधून|मधील|पासून|जवळ|वर|ला|ने|चे|ची|चा|तील|मध्ये|यात|आत)$"
)
_PHONETIC_STOPWORDS = frozenset({
    "vr", "var", "varil", "vril", "on", "at", "near", "in", "of", "the", "a", "an",
    "is", "are", "was", "pe", "par", "se", "ko", "ka", "ki", "ke", "ahe", "aahe",
    "hai", "and", "to", "for", "from", "with", "not", "no", "very",
})


def has_devanagari(text: str | None) -> bool:
    return bool(text and _DEVANAGARI_RE.search(text))


def transliterate_devanagari_to_latin(text: str) -> str:
    """Deterministically transliterate Devanagari (Marathi/Hindi) text to approximate Latin phonetics."""
    cleaned = sanitize_case_text(text).translate(_DEV_DIGITS)
    # Detach common Marathi/Hindi case suffixes attached to Devanagari nouns (e.g. रोडवरील -> रोड)
    normalized_tokens: list[str] = []
    for raw_tok in cleaned.split():
        if _DEVANAGARI_RE.search(raw_tok) and len(raw_tok) >= 4:
            stripped = _DEV_POSTPOSITION_SUFFIX_RE.sub("", raw_tok)
            if len(stripped) >= 2:
                raw_tok = stripped
        normalized_tokens.append(raw_tok)
    s = " ".join(normalized_tokens)

    out: list[str] = []
    i = 0
    n = len(s)
    while i < n:
        ch = s[i]
        if ch in _DEV_CONS:
            out.append(_DEV_CONS[ch])
            nxt = s[i + 1] if i + 1 < n else ""
            if nxt == "्":
                i += 2
                continue
            if nxt in _DEV_MATRAS:
                out.append(_DEV_MATRAS[nxt])
                i += 2
                continue
            if nxt in _DEV_CONS or nxt in _DEV_VOWELS:
                out.append("a")
            i += 1
        elif ch in _DEV_VOWELS:
            out.append(_DEV_VOWELS[ch])
            i += 1
        elif ch in _DEV_MATRAS:
            out.append(_DEV_MATRAS[ch])
            i += 1
        else:
            out.append(ch)
            i += 1
    return "".join(out)


def phonetic_skeleton_tokens(text: str) -> list[str]:
    """Return consonant-skeleton tokens for cross-script Devanagari ↔ Romanized Hinglish/Marathi matching."""
    latin = transliterate_devanagari_to_latin(text).casefold()
    tokens: list[str] = []
    for tok in re.findall(r"[a-z0-9]+", latin):
        if tok in _PHONETIC_STOPWORDS:
            continue
        t = tok.replace("ph", "f").replace("w", "v").replace("ck", "k").replace("q", "k")
        # Normalize common Marathi/Hindi/English road & utility spellings
        t = re.sub(r"[aeiouy]+", "", t)
        t = re.sub(r"(.)\1+", r"\1", t)
        if t:
            tokens.append(t)
    return tokens


def phonetic_skeleton_text(text: str) -> str:
    return " ".join(phonetic_skeleton_tokens(text))


def cross_script_similarity(left: str, right: str) -> float:
    """Compute cosine similarity between transliterated consonant skeletons of two texts."""
    s_left = phonetic_skeleton_text(left)
    s_right = phonetic_skeleton_text(right)
    if not s_left or not s_right:
        return 0.0

    def _skel_embed(s: str) -> list[float]:
        padded = f"  {s}  "
        dimensions = 384
        values = [0.0] * dimensions
        for size, weight in ((2, 0.45), (3, 1.0), (4, 0.65)):
            for idx in range(max(0, len(padded) - size + 1)):
                gram = padded[idx : idx + size]
                raw = hashlib.blake2b(gram.encode("utf-8"), digest_size=8).digest()
                number = int.from_bytes(raw, "big")
                bucket = number % dimensions
                values[bucket] += weight if number & 1 else -weight
        norm = math.sqrt(sum(val * val for val in values))
        return [val / norm for val in values] if norm else values

    a, b = _skel_embed(s_left), _skel_embed(s_right)
    cos = max(0.0, min(1.0, sum(x * y for x, y in zip(a, b))))
    tok_a, tok_b = set(s_left.split()), set(s_right.split())
    jaccard = len(tok_a & tok_b) / len(tok_a | tok_b) if (tok_a | tok_b) else 0.0
    # Blend skeleton cosine with token overlap so exact transliterated matches score cleanly >= 0.80.
    return max(cos, 0.55 * cos + 0.45 * jaccard)


def text_cosine_similarity(left: str, right: str) -> float:
    """Compute cosine similarity between two texts using the local hashing embedding."""
    a, b = _embedding(left), _embedding(right)
    return max(0.0, min(1.0, sum(x * y for x, y in zip(a, b))))


def _get_or_create_collection(name: str):
    global _initialization_error
    try:
        import chromadb

        remote_host = os.getenv("CHROMA_SERVER_HOST", "").strip()
        if remote_host:
            remote_port = int(os.getenv("CHROMA_SERVER_PORT", "8000"))
            remote_ssl = os.getenv("CHROMA_SERVER_SSL", "false").strip().lower() in {"1", "true", "yes"}
            client = chromadb.HttpClient(host=remote_host, port=remote_port, ssl=remote_ssl)
        else:
            configured = (
                os.getenv("CHROMA_PERSIST_PATH", "").strip()
                or os.getenv("CHROMA_PERSIST_DIR", "").strip()
            )
            path = Path(configured).expanduser() if configured else BACKEND_DIR / ".chroma"
            path.mkdir(parents=True, exist_ok=True)
            client = chromadb.PersistentClient(path=str(path))
        collection = client.get_or_create_collection(
            name=name,
            metadata={"hnsw:space": "cosine"},
            embedding_function=None,
        )
        _initialization_error = None
        return collection
    except Exception as exc:
        _initialization_error = type(exc).__name__
        return None


def _get_collection():
    global _collection
    if _collection is not None:
        return _collection
    with _lock:
        if _collection is not None:
            return _collection
        _collection = _get_or_create_collection("grievance_case_memory")
        return _collection


def _get_incident_collection():
    global _incident_collection
    if _incident_collection is not None:
        return _incident_collection
    with _lock:
        if _incident_collection is not None:
            return _incident_collection
        _incident_collection = _get_or_create_collection("root_incidents_memory")
        return _incident_collection


def _get_history_collection():
    global _history_collection
    if _history_collection is not None:
        return _history_collection
    with _lock:
        if _history_collection is not None:
            return _history_collection
        _history_collection = _get_or_create_collection("mock_grievance_history")
        return _history_collection


def index_incident(
    *,
    root_incident_id: int,
    incident_code: str | None,
    description: str,
    category: str | None,
    region: str | None,
    ward: str | None,
    status: str,
) -> bool:
    collection = _get_incident_collection()
    if collection is None:
        return False
    document = sanitize_case_text(description)
    metadata = {
        "root_incident_id": int(root_incident_id),
        "incident_code": (incident_code or f"INC-{int(root_incident_id):04d}")[:32],
        "category": (category or "").casefold()[:100],
        "region": (region or "").casefold()[:150],
        "ward": (ward or "").casefold()[:180],
        "status": (status or "OPEN")[:32],
    }
    try:
        collection.upsert(
            ids=[f"incident-{int(root_incident_id)}"],
            documents=[document],
            embeddings=[_embedding(document)],
            metadatas=[metadata],
        )
        return True
    except Exception:
        return False


def query_incident_similarities(
    description: str,
    incident_ids: list[int],
) -> dict[int, float]:
    """Query ChromaDB cosine similarity for a filtered set of active RootIncident IDs."""
    if not incident_ids:
        return {}
    collection = _get_incident_collection()
    if collection is None:
        return {}
    try:
        total = int(collection.count())
        if total == 0:
            return {}
        target_ids = [int(iid) for iid in incident_ids]
        n_results = max(1, min(len(target_ids), total, 200))
        result = collection.query(
            query_embeddings=[_embedding(description)],
            n_results=n_results,
            where={"root_incident_id": {"$in": target_ids}},
            include=["metadatas", "distances"],
        )
        ids = (result.get("ids") or [[]])[0]
        metas = (result.get("metadatas") or [[]])[0]
        distances = (result.get("distances") or [[]])[0]
        scores: dict[int, float] = {}
        for identifier, metadata, distance in zip(ids, metas, distances):
            raw_id = (metadata or {}).get("root_incident_id")
            if raw_id is None:
                raw_id = str(identifier).rsplit("-", 1)[-1]
            try:
                iid = int(raw_id)
            except (TypeError, ValueError):
                continue
            scores[iid] = max(0.0, min(1.0, 1.0 - float(distance or 0.0)))
        return scores
    except Exception:
        return {}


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
    query_embedding: list[float] | None = None,
) -> list[dict[str, Any]]:
    collection = _get_collection()
    if collection is None:
        return []
    total = int(collection.count())
    if total == 0:
        return []
    try:
        n_results = max(1, min(limit, total, 30))
        vec = query_embedding if query_embedding is not None else _embedding(description)
        query_kwargs: dict[str, Any] = {
            "query_embeddings": [vec],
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


def search_historical_cases(
    description: str,
    limit: int = 8,
    statuses: tuple[str, ...] = ("Resolved", "Closed", "RESOLVED", "CLOSED"),
    query_embedding: list[float] | None = None,
) -> list[dict[str, Any]]:
    """Query the seeded 800-record `mock_grievance_history` ChromaDB collection for RAG precedents."""
    collection = _get_history_collection()
    if collection is None:
        return []
    try:
        total = int(collection.count())
        if total == 0:
            return []
        n_results = max(1, min(limit, total, 30))
        vec = query_embedding if query_embedding is not None else _embedding(description)
        result = collection.query(
            query_embeddings=[vec],
            n_results=n_results,
            where={"status": {"$in": list(statuses)}},
            include=["documents", "metadatas", "distances"],
        )
        ids = (result.get("ids") or [[]])[0]
        docs = (result.get("documents") or [[]])[0]
        metas = (result.get("metadatas") or [[]])[0]
        distances = (result.get("distances") or [[]])[0]
        matches: list[dict[str, Any]] = []
        for identifier, document, metadata, distance in zip(ids, docs, metas, distances):
            meta = metadata or {}
            safe_doc, doc_inj = sanitize_retrieved_case_text(document or "")
            safe_res, res_inj = sanitize_retrieved_case_text(str(meta.get("resolution_text") or ""))
            matches.append(
                {
                    "ticket_id": str(meta.get("grievance_id") or identifier),
                    "similarity": round(max(0.0, min(1.0, 1.0 - float(distance or 0.0))), 4),
                    "category": str(meta.get("category") or "General Civic"),
                    "category_id": meta.get("category_id") or None,
                    "department_id": meta.get("department_id") or None,
                    "locality": meta.get("broad_location_locality") or None,
                    "taluka": meta.get("broad_location_taluka") or None,
                    "submission_date": meta.get("submission_date") or None,
                    "resolution_date": meta.get("resolution_date") or None,
                    "description": safe_doc[:1200],
                    "resolution_note": safe_res[:1200],
                    "prompt_injection_neutralized": bool(doc_inj or res_inj),
                    "source": "mock_grievance_history_chroma",
                }
            )
        return matches
    except Exception:
        return []


def _load_historical_sql_vectors(db) -> list[tuple[list[float], dict[str, Any]]]:
    """Load and cache precomputed embeddings + sanitized dicts for `mock_grievance_history` (keyed by DB fingerprint)."""
    from sqlalchemy import func
    from app.db import models

    bind_key = id(db.get_bind())
    cnt, max_id = db.query(
        func.count(models.MockGrievanceHistory.id),
        func.coalesce(func.max(models.MockGrievanceHistory.id), 0),
    ).one()
    cache_key = f"rag:history_sql_vecs:{bind_key}:{cnt}:{max_id}"

    def _build() -> list[tuple[list[float], dict[str, Any]]]:
        rows = (
            db.query(models.MockGrievanceHistory)
            .filter(
                models.MockGrievanceHistory.complaint_text.isnot(None),
                models.MockGrievanceHistory.status.is_(None)
                | models.MockGrievanceHistory.status.in_(["Resolved", "Closed", "RESOLVED", "CLOSED"]),
            )
            .order_by(models.MockGrievanceHistory.id.asc())
            .limit(1000)
            .all()
        )
        entries: list[tuple[list[float], dict[str, Any]]] = []
        for row in rows:
            raw_doc = row.complaint_text or ""
            vec = _embedding(raw_doc)
            safe_doc, doc_inj = sanitize_retrieved_case_text(raw_doc)
            safe_res, res_inj = sanitize_retrieved_case_text(row.resolution_text or "")
            entries.append(
                (
                    vec,
                    {
                        "ticket_id": row.grievance_id or f"HIST-{row.id:05d}",
                        "category": row.category,
                        "category_id": row.category_id,
                        "department_id": row.department_id,
                        "locality": row.broad_location_locality,
                        "taluka": row.broad_location_taluka,
                        "submission_date": row.submission_date.isoformat() if row.submission_date else None,
                        "resolution_date": row.resolution_date.isoformat() if row.resolution_date else None,
                        "description": safe_doc[:1200],
                        "resolution_note": safe_res[:1200],
                        "prompt_injection_neutralized": bool(doc_inj or res_inj),
                        "source": "mock_grievance_history_sql",
                    },
                )
            )
        return entries

    return app_cache.get_or_set(cache_key, _HISTORY_VEC_CACHE_TTL, _build)


def _search_sql_historical_cases(
    db,
    description: str,
    *,
    limit: int = 8,
    query_embedding: list[float] | None = None,
) -> list[dict[str, Any]]:
    entries = _load_historical_sql_vectors(db)
    if not entries:
        return []
    q_vec = query_embedding if query_embedding is not None else _embedding(description)
    scored: list[tuple[float, dict[str, Any]]] = []
    for vec, meta in entries:
        score = max(0.0, min(1.0, sum(x * y for x, y in zip(q_vec, vec))))
        if score >= 0.25:
            scored.append((score, meta))
    scored.sort(key=lambda item: item[0], reverse=True)
    return [{**meta, "similarity": round(score, 4)} for score, meta in scored[:limit]]


def find_precedents(db, description: str, *, exclude_grievance_id: int | None = None, limit: int = 3) -> list[dict[str, Any]]:
    from app.db import models

    query_vec = _embedding(description)
    candidates: list[dict[str, Any]] = []
    seen_tickets: set[str] = set()

    # 1. Live resolved grievance case memory (ChromaDB first, SQL fallback with precomputed query vector)
    matches = search_cases(description, limit=20, query_embedding=query_vec)
    resolved_ids = [
        item["grievance_id"] for item in matches
        if item["grievance_id"] != exclude_grievance_id
        and item["similarity"] >= 0.25
        and item["metadata"].get("status") in {"Resolved", "RESOLVED"}
    ]
    similarity_by_id = {item["grievance_id"]: item["similarity"] for item in matches}
    if resolved_ids:
        rows = (
            db.query(models.Grievance, models.GrievanceTriage)
            .outerjoin(models.GrievanceTriage, models.GrievanceTriage.grievance_id == models.Grievance.id)
            .filter(models.Grievance.id.in_(resolved_ids))
            .all()
        )
        by_id = {grievance.id: (grievance, triage) for grievance, triage in rows}
        for item in matches:
            pair = by_id.get(item["grievance_id"])
            if not pair:
                continue
            grievance, triage = pair
            if grievance.id == exclude_grievance_id or grievance.status not in {"Resolved", "RESOLVED"}:
                continue
            ticket_code = f"GRV-{grievance.id:06d}"
            seen_tickets.add(ticket_code)
            safe_doc, doc_inj = sanitize_retrieved_case_text(grievance.description)
            safe_res, res_inj = sanitize_retrieved_case_text(triage.resolution_note or "") if triage else ("", False)
            candidates.append({
                "ticket_id": ticket_code,
                "similarity": round(float(similarity_by_id.get(grievance.id, item["similarity"])), 4),
                "category": grievance.category,
                "description": safe_doc[:1200],
                "resolution_note": safe_res[:1200],
                "prompt_injection_neutralized": bool(doc_inj or res_inj),
                "source": "grievance_case_memory",
            })
    else:
        recent_resolved = (
            db.query(models.Grievance, models.GrievanceTriage)
            .outerjoin(models.GrievanceTriage, models.GrievanceTriage.grievance_id == models.Grievance.id)
            .filter(models.Grievance.status.in_(["Resolved", "RESOLVED"]))
            .order_by(models.Grievance.created_at.desc())
            .limit(50)
            .all()
        )
        for grievance, triage in recent_resolved:
            if grievance.id == exclude_grievance_id:
                continue
            doc_vec = _embedding(grievance.description)
            score = max(0.0, min(1.0, sum(x * y for x, y in zip(query_vec, doc_vec))))
            if score >= 0.25:
                ticket_code = f"GRV-{grievance.id:06d}"
                seen_tickets.add(ticket_code)
                safe_doc, doc_inj = sanitize_retrieved_case_text(grievance.description)
                safe_res, res_inj = sanitize_retrieved_case_text(triage.resolution_note or "") if triage else ("", False)
                candidates.append({
                    "ticket_id": ticket_code,
                    "similarity": round(score, 4),
                    "category": grievance.category,
                    "description": safe_doc[:1200],
                    "resolution_note": safe_res[:1200],
                    "prompt_injection_neutralized": bool(doc_inj or res_inj),
                    "source": "grievance_sql_memory",
                })

    # 2. Seeded 800-record HackFusion historical ChromaDB RAG collection (cached SQL vector fallback if unavailable)
    history_matches = search_historical_cases(
        description,
        limit=max(8, limit * 3),
        query_embedding=query_vec,
    )
    if not history_matches:
        history_matches = _search_sql_historical_cases(
            db,
            description,
            limit=max(8, limit * 3),
            query_embedding=query_vec,
        )
    for item in history_matches:
        if float(item.get("similarity") or 0.0) < 0.25:
            continue
        ticket_code = str(item.get("ticket_id") or "")
        if ticket_code and ticket_code in seen_tickets:
            continue
        if ticket_code:
            seen_tickets.add(ticket_code)
        candidates.append(item)

    candidates.sort(key=lambda item: float(item.get("similarity") or 0.0), reverse=True)
    return candidates[:limit]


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
    incidents = db.query(models.RootIncident).all()
    for incident in incidents:
        root_g = incident.root_grievance
        if not root_g:
            continue
        triage = root_g.triage
        index_incident(
            root_incident_id=incident.id,
            incident_code=incident.incident_code,
            description=root_g.description,
            category=incident.category or root_g.category,
            region=root_g.region,
            ward=incident.ward or (triage.ward if triage else None),
            status=incident.status,
        )
    return indexed
