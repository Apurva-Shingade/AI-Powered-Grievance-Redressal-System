"""Bulk-ingest HackFusion 4.0 CSV datasets into Neon PostgreSQL and ChromaDB (idempotent upsert)."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import math
import os
from pathlib import Path
import re
import socket
import struct
from typing import Any, Optional
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

import chromadb
from dotenv import load_dotenv
import pandas as pd
import psycopg2
from psycopg2.extras import execute_values
from sqlalchemy import (
    Boolean,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    MetaData,
    String,
    Table,
    Text,
    create_engine,
    inspect,
    text,
)


ROOT_DIR = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT_DIR / "backend"
CHROMA_COLLECTION_NAME = "mock_grievance_history"

_EMAIL_RE = re.compile(r"\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b")
_PHONE_RE = re.compile(r"(?<!\w)(?:\+?\d[\d ()-]{7,}\d)(?!\w)")
_URL_RE = re.compile(r"https?://\S+", re.IGNORECASE)

_DEPT_TO_AUTHORITY: dict[str, str] = {
    "D001": "auth-pwd",
    "D002": "auth-water",
    "D003": "auth-sanitation",
    "D004": "auth-health",
    "D005": "auth-msedcl",
    "D006": "auth-tahsil-nanded",
    "D007": "auth-tahsil-nanded",
    "D008": "auth-tahsil-nanded",
    "D009": "auth-district-collector",
    "D010": "auth-tahsil-nanded",
    "D011": "auth-tahsil-nanded",
    "D012": "auth-tahsil-nanded",
    "D013": "auth-tahsil-nanded",
    "D014": "auth-tahsil-nanded",
    "D015": "auth-tahsil-nanded",
    "D016": "auth-district-collector",
    "D017": "auth-district-collector",
    "D018": "auth-district-collector",
    "D019": "auth-fire",
    "D020": "auth-district-collector",
}


def sanitize_case_text(text_val: str) -> str:
    value = _EMAIL_RE.sub(" [email] ", text_val or "")
    value = _PHONE_RE.sub(" [phone] ", value)
    value = _URL_RE.sub(" [url] ", value)
    return " ".join(value.split())[:5000]


def semantic_hash_embedding(text_val: str) -> list[float]:
    """Deterministic 384-d n-gram cosine vector matching backend `case_memory_service._embedding`."""
    normalized = f"  {sanitize_case_text(text_val).casefold()}  "
    dimensions = 384
    values = [0.0] * dimensions
    for size, weight in ((2, 0.35), (3, 1.0), (4, 0.65)):
        for index in range(max(0, len(normalized) - size + 1)):
            gram = normalized[index : index + size]
            raw = hashlib.blake2b(gram.encode("utf-8"), digest_size=8).digest()
            number = int.from_bytes(raw, "big")
            bucket = number % dimensions
            values[bucket] += weight if number & 1 else -weight
    norm = math.sqrt(sum(v * v for v in values))
    return [v / norm for v in values] if norm else values


def _resolve_data_dir(explicit: Optional[str]) -> Path:
    candidates: list[Path] = []
    if explicit:
        candidates.append(Path(explicit).expanduser().resolve())
    candidates.extend([ROOT_DIR / "data", BACKEND_DIR / "data"])
    required = {
        "department_directory.csv",
        "grievance_category_master.csv",
        "mock_grievance_history.csv",
    }
    for folder in candidates:
        if folder.exists() and all((folder / fname).exists() for fname in required):
            return folder
    raise FileNotFoundError(
        f"Could not find all 3 CSV datasets in {[str(c) for c in candidates]}"
    )


def _resolve_chroma_dir(explicit: Optional[str]) -> Path:
    if explicit:
        return Path(explicit).expanduser().resolve()
    env_val = os.getenv("CHROMA_PERSIST_PATH", "").strip()
    if env_val:
        p = Path(env_val).expanduser()
        return p.resolve() if p.is_absolute() else (BACKEND_DIR / p).resolve()
    return (BACKEND_DIR / ".chroma").resolve()


def _query_ipv4_via_public_dns(hostname: str, dns_server: str = "1.1.1.1") -> Optional[str]:
    """Minimal RFC-1035 A-record lookup when local ISP DNS refuses `.neon.tech`."""
    qname = b"".join(
        bytes([len(label)]) + label.encode("ascii")
        for label in hostname.rstrip(".").split(".")
        if label
    ) + b"\x00"
    packet = struct.pack(">HHHHHH", 0x4C56, 0x0100, 1, 0, 0, 0) + qname + struct.pack(">HH", 1, 1)

    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.settimeout(4.0)
        sock.sendto(packet, (dns_server, 53))
        resp, _ = sock.recvfrom(2048)

    if len(resp) < 12:
        return None
    _rid, _flags, qdcount, ancount, _, _ = struct.unpack(">HHHHHH", resp[:12])
    offset = 12

    def _skip_name(buf: bytes, pos: int) -> int:
        while pos < len(buf):
            length = buf[pos]
            if length == 0:
                return pos + 1
            if (length & 0xC0) == 0xC0:
                return pos + 2
            pos += 1 + length
        return pos

    for _ in range(qdcount):
        offset = _skip_name(resp, offset) + 4

    for _ in range(ancount):
        offset = _skip_name(resp, offset)
        if offset + 10 > len(resp):
            break
        rtype, rclass, _ttl, rdlength = struct.unpack(">HHIH", resp[offset : offset + 10])
        offset += 10
        if rtype == 1 and rclass == 1 and rdlength == 4 and offset + 4 <= len(resp):
            return socket.inet_ntoa(resp[offset : offset + 4])
        offset += rdlength
    return None


def _normalize_pg_url_and_hostaddr(raw_url: str, hostaddr_arg: Optional[str]) -> tuple[str, Optional[str]]:
    url = raw_url.strip()
    if not url:
        raise RuntimeError("DATABASE_URL is not configured.")
    for prefix in ("postgres://", "postgresql://", "postgresql+pg8000://", "postgresql+psycopg://"):
        if url.startswith(prefix):
            url = "postgresql+psycopg2://" + url.removeprefix(prefix)
            break

    parsed = urlparse(url)
    host = parsed.hostname or ""
    hostaddr = (hostaddr_arg or os.getenv("NEON_HOSTADDR", "")).strip() or None
    if host and not hostaddr and not url.startswith("sqlite"):
        try:
            socket.getaddrinfo(host, parsed.port or 5432)
        except socket.gaierror:
            resolved_ip = _query_ipv4_via_public_dns(host, "1.1.1.1") or _query_ipv4_via_public_dns(host, "8.8.8.8")
            if resolved_ip:
                hostaddr = resolved_ip
    return url, hostaddr


def _clean_libpq_dsn(sa_url: str) -> str:
    dsn = sa_url.replace("postgresql+psycopg2://", "postgresql://", 1)
    parsed = urlparse(dsn)
    params = dict(parse_qsl(parsed.query))
    params.setdefault("sslmode", "require")
    return urlunparse(parsed._replace(query=urlencode(params)))


def _as_bool(val: Any) -> bool:
    if isinstance(val, bool):
        return val
    return str(val).strip().lower() in {"1", "true", "yes", "on"}


def _clean_str(val: Any, max_len: Optional[int] = None) -> Optional[str]:
    if val is None or pd.isna(val):
        return None
    s = str(val).strip()
    if not s or s.lower() == "nan":
        return None
    return s[:max_len] if max_len else s


def _parse_date(val: Any):
    s = _clean_str(val)
    if not s:
        return None
    dt = pd.to_datetime(s, errors="coerce")
    return dt.date() if pd.notna(dt) else None


def build_schema_metadata() -> MetaData:
    metadata = MetaData()

    Table(
        "department_directory",
        metadata,
        Column("department_id", String(32), primary_key=True),
        Column("department_name", String(220), nullable=False),
        Column("service_scope", Text, nullable=True),
        Column("jurisdiction_type", String(120), nullable=True),
        Column("jurisdiction_mapping", Text, nullable=True),
        Column("contact_email_demo", String(180), nullable=True),
        Column("contact_channel", String(180), nullable=True),
        Column("mock_webhook_id", String(120), nullable=True),
        Column("is_real_contact", Boolean, nullable=False, default=False),
        Column("notes", Text, nullable=True),
    )

    Table(
        "grievance_category_master",
        metadata,
        Column("category_id", String(32), primary_key=True),
        Column("category", String(160), nullable=False),
        Column("subcategory", String(220), nullable=True),
        Column(
            "responsible_department_id",
            String(32),
            ForeignKey("department_directory.department_id"),
            nullable=True,
        ),
        Column("responsible_department", String(220), nullable=True),
        Column("default_assignee", String(220), nullable=True),
        Column("sla_days", Integer, nullable=True),
        Column("sensitive", Boolean, nullable=False, default=False),
        Column("identity_hiding", Boolean, nullable=False, default=False),
        Column("default_priority", String(40), nullable=True),
        Column("auto_resolution_allowed", Boolean, nullable=False, default=False),
        Column("policy_note", Text, nullable=True),
    )

    Table(
        "mock_grievance_history",
        metadata,
        Column("id", Integer, primary_key=True, autoincrement=True),
        Column("grievance_id", String(32), unique=True, nullable=True),
        Column("complaint_text", Text, nullable=True),
        Column("category_id", String(32), nullable=True),
        Column("category", String(160), nullable=False),
        Column("subcategory", String(220), nullable=True),
        Column("department_id", String(32), nullable=True),
        Column("broad_location_taluka", String(120), nullable=True),
        Column("broad_location_locality", String(180), nullable=True),
        Column("submission_date", Date, nullable=True),
        Column("resolution_date", Date, nullable=True),
        Column("status", String(60), nullable=True),
        Column("resolution_text", Text, nullable=True),
        Column("citizen_feedback", String(120), nullable=True),
        Column("priority", String(40), nullable=True),
        Column("sla_days", Integer, nullable=True),
        Column("sensitive", Boolean, nullable=True),
        Column("identity_hiding", Boolean, nullable=True),
        Column("resolution_actor", String(80), nullable=True),
        Column("ai_auto_closed", Boolean, nullable=True),
        Column("data_origin", String(60), nullable=True),
        Column("authority_id", String(80), nullable=True),
        Column("department", String(220), nullable=False),
        Column("ward", String(180), nullable=False),
        Column("sla_hours", Integer, nullable=False),
        Column("resolution_hours", Float, nullable=False),
        Column("breached", Boolean, nullable=False, default=False),
        Column("resolved_at", DateTime, nullable=False),
    )
    return metadata


def ensure_tables(engine) -> None:
    """Create or migrate Neon PostgreSQL tables to match all 3 HackFusion 4.0 CSV datasets."""
    metadata = build_schema_metadata()
    metadata.create_all(bind=engine)

    insp = inspect(engine)
    required_history_cols: tuple[tuple[str, str], ...] = (
        ("grievance_id", "VARCHAR(32)"),
        ("complaint_text", "TEXT"),
        ("category_id", "VARCHAR(32)"),
        ("subcategory", "VARCHAR(220)"),
        ("department_id", "VARCHAR(32)"),
        ("broad_location_taluka", "VARCHAR(120)"),
        ("broad_location_locality", "VARCHAR(180)"),
        ("submission_date", "DATE"),
        ("resolution_date", "DATE"),
        ("status", "VARCHAR(60)"),
        ("resolution_text", "TEXT"),
        ("citizen_feedback", "VARCHAR(120)"),
        ("priority", "VARCHAR(40)"),
        ("sla_days", "INTEGER"),
        ("sensitive", "BOOLEAN"),
        ("identity_hiding", "BOOLEAN"),
        ("resolution_actor", "VARCHAR(80)"),
        ("ai_auto_closed", "BOOLEAN"),
        ("data_origin", "VARCHAR(60)"),
    )
    with engine.begin() as conn:
        if insp.has_table("mock_grievance_history"):
            existing = {col["name"] for col in insp.get_columns("mock_grievance_history")}
            for col_name, col_ddl in required_history_cols:
                if col_name not in existing:
                    conn.execute(text(f"ALTER TABLE mock_grievance_history ADD COLUMN {col_name} {col_ddl}"))
        conn.execute(
            text(
                "CREATE UNIQUE INDEX IF NOT EXISTS ix_mock_grievance_history_grievance_id "
                "ON mock_grievance_history (grievance_id)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_grievance_category_master_dept "
                "ON grievance_category_master (responsible_department_id)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_mock_grievance_history_dept_cat_loc "
                "ON mock_grievance_history (department_id, category_id, broad_location_locality)"
            )
        )


def bulk_upsert_datasets(
    dsn: str,
    hostaddr: Optional[str],
    *,
    dept_df: pd.DataFrame,
    cat_df: pd.DataFrame,
    hist_df: pd.DataFrame,
) -> dict[str, int]:
    """Bulk-upsert all rows from pandas DataFrames into Neon PostgreSQL without duplicates."""
    conn_kwargs: dict[str, Any] = {"connect_timeout": 15}
    if hostaddr:
        conn_kwargs["hostaddr"] = hostaddr

    with psycopg2.connect(dsn, **conn_kwargs) as pg_conn:
        with pg_conn.cursor() as cur:
            cur.execute(
                "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'authorities')"
            )
            has_authorities = bool(cur.fetchone()[0])
            auth_name_by_id: dict[str, str] = {}
            if has_authorities:
                cur.execute("SELECT id, name FROM authorities")
                auth_name_by_id = {aid: name for aid, name in cur.fetchall()}

            dept_name_by_id = {
                str(r["department_id"]).strip(): str(r["department_name"]).strip()
                for _, r in dept_df.iterrows()
                if _clean_str(r.get("department_id")) and _clean_str(r.get("department_name"))
            }

            dept_records = [
                (
                    _clean_str(row["department_id"], 32),
                    _clean_str(row["department_name"], 220),
                    _clean_str(row.get("service_scope")),
                    _clean_str(row.get("jurisdiction_type"), 120),
                    _clean_str(row.get("jurisdiction_mapping")),
                    _clean_str(row.get("contact_email_demo"), 180),
                    _clean_str(row.get("contact_channel"), 180),
                    _clean_str(row.get("mock_webhook_id"), 120),
                    _as_bool(row.get("is_real_contact", False)),
                    _clean_str(row.get("notes")),
                )
                for _, row in dept_df.iterrows()
                if _clean_str(row.get("department_id"))
            ]
            execute_values(
                cur,
                """
                INSERT INTO department_directory (
                    department_id, department_name, service_scope, jurisdiction_type,
                    jurisdiction_mapping, contact_email_demo, contact_channel,
                    mock_webhook_id, is_real_contact, notes
                ) VALUES %s
                ON CONFLICT (department_id) DO UPDATE SET
                    department_name = EXCLUDED.department_name,
                    service_scope = EXCLUDED.service_scope,
                    jurisdiction_type = EXCLUDED.jurisdiction_type,
                    jurisdiction_mapping = EXCLUDED.jurisdiction_mapping,
                    contact_email_demo = EXCLUDED.contact_email_demo,
                    contact_channel = EXCLUDED.contact_channel,
                    mock_webhook_id = EXCLUDED.mock_webhook_id,
                    is_real_contact = EXCLUDED.is_real_contact,
                    notes = EXCLUDED.notes
                """,
                dept_records,
                page_size=100,
            )

            cat_records = [
                (
                    _clean_str(row["category_id"], 32),
                    _clean_str(row["category"], 160),
                    _clean_str(row.get("subcategory"), 220),
                    _clean_str(row.get("responsible_department_id"), 32),
                    _clean_str(row.get("responsible_department"), 220),
                    _clean_str(row.get("default_assignee"), 220),
                    int(row["sla_days"]) if pd.notna(row.get("sla_days")) else None,
                    _as_bool(row.get("sensitive", False)),
                    _as_bool(row.get("identity_hiding", False)),
                    _clean_str(row.get("default_priority"), 40),
                    _as_bool(row.get("auto_resolution_allowed", False)),
                    _clean_str(row.get("policy_note")),
                )
                for _, row in cat_df.iterrows()
                if _clean_str(row.get("category_id"))
            ]
            execute_values(
                cur,
                """
                INSERT INTO grievance_category_master (
                    category_id, category, subcategory, responsible_department_id,
                    responsible_department, default_assignee, sla_days, sensitive,
                    identity_hiding, default_priority, auto_resolution_allowed, policy_note
                ) VALUES %s
                ON CONFLICT (category_id) DO UPDATE SET
                    category = EXCLUDED.category,
                    subcategory = EXCLUDED.subcategory,
                    responsible_department_id = EXCLUDED.responsible_department_id,
                    responsible_department = EXCLUDED.responsible_department,
                    default_assignee = EXCLUDED.default_assignee,
                    sla_days = EXCLUDED.sla_days,
                    sensitive = EXCLUDED.sensitive,
                    identity_hiding = EXCLUDED.identity_hiding,
                    default_priority = EXCLUDED.default_priority,
                    auto_resolution_allowed = EXCLUDED.auto_resolution_allowed,
                    policy_note = EXCLUDED.policy_note
                """,
                cat_records,
                page_size=100,
            )

            now_naive = datetime.now(timezone.utc).replace(tzinfo=None)
            hist_records = []
            for _, row in hist_df.iterrows():
                gid = _clean_str(row.get("grievance_id"), 32)
                if not gid:
                    continue
                dept_id = _clean_str(row.get("department_id"), 32) or ""
                mapped_auth_id = _DEPT_TO_AUTHORITY.get(dept_id)
                valid_auth_id = mapped_auth_id if mapped_auth_id in auth_name_by_id else None
                dept_label = (
                    auth_name_by_id[valid_auth_id]
                    if valid_auth_id and dept_id in {"D001", "D002", "D003", "D004", "D005", "D019", "D020"}
                    else dept_name_by_id.get(dept_id, dept_id or "Municipal Services")
                )
                sub_date = _parse_date(row.get("submission_date"))
                res_date = _parse_date(row.get("resolution_date"))
                sla_days = int(row["sla_days"]) if pd.notna(row.get("sla_days")) else 3
                sla_hours = max(1, sla_days * 24)

                if sub_date and res_date:
                    res_hours = round(max(4.0, (res_date - sub_date).days * 24.0), 2)
                    resolved_at = datetime.combine(res_date, datetime.min.time())
                else:
                    res_hours = float(sla_hours)
                    resolved_at = datetime.combine(sub_date, datetime.min.time()) if sub_date else now_naive

                ward = (
                    _clean_str(row.get("broad_location_locality"), 180)
                    or _clean_str(row.get("broad_location_taluka"), 120)
                    or "Nanded"
                )
                status_val = _clean_str(row.get("status"), 60) or "Submitted"
                breached = bool(res_date is not None and res_hours > sla_hours)

                hist_records.append(
                    (
                        gid,
                        _clean_str(row.get("complaint_text")),
                        _clean_str(row.get("category_id"), 32),
                        _clean_str(row.get("category"), 160) or "General Civic",
                        _clean_str(row.get("subcategory"), 220),
                        dept_id or None,
                        _clean_str(row.get("broad_location_taluka"), 120),
                        _clean_str(row.get("broad_location_locality"), 180),
                        sub_date,
                        res_date,
                        status_val,
                        _clean_str(row.get("resolution_text")),
                        _clean_str(row.get("citizen_feedback"), 120),
                        _clean_str(row.get("priority"), 40),
                        sla_days,
                        _as_bool(row.get("sensitive", False)),
                        _as_bool(row.get("identity_hiding", False)),
                        _clean_str(row.get("resolution_actor"), 80),
                        _as_bool(row.get("ai_auto_closed", False)),
                        _clean_str(row.get("data_origin"), 60),
                        valid_auth_id,
                        dept_label[:220],
                        ward,
                        sla_hours,
                        res_hours,
                        breached,
                        resolved_at,
                    )
                )

            execute_values(
                cur,
                """
                INSERT INTO mock_grievance_history (
                    grievance_id, complaint_text, category_id, category, subcategory,
                    department_id, broad_location_taluka, broad_location_locality,
                    submission_date, resolution_date, status, resolution_text,
                    citizen_feedback, priority, sla_days, sensitive, identity_hiding,
                    resolution_actor, ai_auto_closed, data_origin,
                    authority_id, department, ward, sla_hours, resolution_hours,
                    breached, resolved_at
                ) VALUES %s
                ON CONFLICT (grievance_id) DO UPDATE SET
                    complaint_text = EXCLUDED.complaint_text,
                    category_id = EXCLUDED.category_id,
                    category = EXCLUDED.category,
                    subcategory = EXCLUDED.subcategory,
                    department_id = EXCLUDED.department_id,
                    broad_location_taluka = EXCLUDED.broad_location_taluka,
                    broad_location_locality = EXCLUDED.broad_location_locality,
                    submission_date = EXCLUDED.submission_date,
                    resolution_date = EXCLUDED.resolution_date,
                    status = EXCLUDED.status,
                    resolution_text = EXCLUDED.resolution_text,
                    citizen_feedback = EXCLUDED.citizen_feedback,
                    priority = EXCLUDED.priority,
                    sla_days = EXCLUDED.sla_days,
                    sensitive = EXCLUDED.sensitive,
                    identity_hiding = EXCLUDED.identity_hiding,
                    resolution_actor = EXCLUDED.resolution_actor,
                    ai_auto_closed = EXCLUDED.ai_auto_closed,
                    data_origin = EXCLUDED.data_origin,
                    authority_id = EXCLUDED.authority_id,
                    department = EXCLUDED.department,
                    ward = EXCLUDED.ward,
                    sla_hours = EXCLUDED.sla_hours,
                    resolution_hours = EXCLUDED.resolution_hours,
                    breached = EXCLUDED.breached,
                    resolved_at = EXCLUDED.resolved_at
                """,
                hist_records,
                page_size=200,
            )

            pg_conn.commit()

            counts: dict[str, int] = {}
            for tbl in ("department_directory", "grievance_category_master", "mock_grievance_history"):
                cur.execute(f"SELECT COUNT(*) FROM {tbl}")
                counts[tbl] = int(cur.fetchone()[0])
            return counts


def index_history_in_chromadb(
    chroma_dir: Path,
    hist_df: pd.DataFrame,
    dept_df: pd.DataFrame,
) -> dict[str, Any]:
    """Upsert all mock_grievance_history rows into ChromaDB with rich RAG metadata."""
    chroma_dir.mkdir(parents=True, exist_ok=True)
    client = chromadb.PersistentClient(path=str(chroma_dir))
    collection = client.get_or_create_collection(
        name=CHROMA_COLLECTION_NAME,
        metadata={"hnsw:space": "cosine"},
        embedding_function=None,
    )

    dept_name_by_id = {
        str(r["department_id"]).strip(): str(r["department_name"]).strip()
        for _, r in dept_df.iterrows()
        if _clean_str(r.get("department_id")) and _clean_str(r.get("department_name"))
    }

    ids: list[str] = []
    documents: list[str] = []
    embeddings: list[list[float]] = []
    metadatas: list[dict[str, Any]] = []

    for _, row in hist_df.iterrows():
        gid = _clean_str(row.get("grievance_id"), 32)
        raw_text = _clean_str(row.get("complaint_text")) or ""
        if not gid or not raw_text:
            continue
        doc = sanitize_case_text(raw_text)
        dept_id = _clean_str(row.get("department_id"), 32) or ""
        meta = {
            "grievance_id": gid,
            "category_id": _clean_str(row.get("category_id"), 32) or "",
            "category": _clean_str(row.get("category"), 160) or "",
            "subcategory": _clean_str(row.get("subcategory"), 220) or "",
            "department_id": dept_id,
            "department_name": dept_name_by_id.get(dept_id, ""),
            "broad_location_taluka": _clean_str(row.get("broad_location_taluka"), 120) or "",
            "broad_location_locality": _clean_str(row.get("broad_location_locality"), 180) or "",
            "resolution_text": _clean_str(row.get("resolution_text"), 1500) or "",
            "submission_date": _clean_str(row.get("submission_date"), 32) or "",
            "resolution_date": _clean_str(row.get("resolution_date"), 32) or "",
            "status": _clean_str(row.get("status"), 60) or "",
            "priority": _clean_str(row.get("priority"), 40) or "",
            "sla_days": int(row["sla_days"]) if pd.notna(row.get("sla_days")) else 0,
            "sensitive": _as_bool(row.get("sensitive", False)),
            "resolution_actor": _clean_str(row.get("resolution_actor"), 80) or "",
            "data_origin": _clean_str(row.get("data_origin"), 60) or "",
        }
        ids.append(gid)
        documents.append(doc)
        embeddings.append(semantic_hash_embedding(doc))
        metadatas.append(meta)

    batch_size = 100
    for start in range(0, len(ids), batch_size):
        end = start + batch_size
        collection.upsert(
            ids=ids[start:end],
            documents=documents[start:end],
            embeddings=embeddings[start:end],
            metadatas=metadatas[start:end],
        )

    probe_text = "Drinking water pipeline leaking continuously onto main road"
    probe = collection.query(
        query_embeddings=[semantic_hash_embedding(probe_text)],
        n_results=min(3, max(1, collection.count())),
        where={"status": {"$in": ["Resolved", "Closed"]}},
        include=["metadatas", "distances"],
    )
    top_ids = (probe.get("ids") or [[]])[0]
    top_dists = (probe.get("distances") or [[]])[0]
    top_metas = (probe.get("metadatas") or [[]])[0]
    return {
        "collection_name": CHROMA_COLLECTION_NAME,
        "chroma_path": str(chroma_dir),
        "upserted_count": len(ids),
        "total_documents": int(collection.count()),
        "rag_probe_top_matches": [
            {
                "id": tid,
                "category_id": (m or {}).get("category_id"),
                "department_id": (m or {}).get("department_id"),
                "similarity": round(max(0.0, 1.0 - float(dist)), 4),
            }
            for tid, m, dist in zip(top_ids, top_metas, top_dists)
        ],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Bulk-ingest HackFusion 4.0 datasets into Neon PostgreSQL & ChromaDB.")
    parser.add_argument("--data-dir", default=None, help="Directory holding the 3 CSV files (defaults to data/ or backend/data/).")
    parser.add_argument("--chroma-path", default=None, help="ChromaDB persistence directory (defaults to backend/.chroma).")
    parser.add_argument("--database-url", default=None, help="Optional PostgreSQL connection URL override.")
    parser.add_argument("--hostaddr", default=None, help="Optional Neon IPv4 hostaddr override for libpq TLS SNI connections.")
    args = parser.parse_args()

    load_dotenv(BACKEND_DIR / ".env")
    load_dotenv(ROOT_DIR / ".env")

    data_dir = _resolve_data_dir(args.data_dir)
    chroma_dir = _resolve_chroma_dir(args.chroma_path)

    raw_db_url = args.database_url or os.getenv("DATABASE_URL", "")
    sa_url, hostaddr = _normalize_pg_url_and_hostaddr(raw_db_url, args.hostaddr)
    dsn = _clean_libpq_dsn(sa_url)

    dept_df = pd.read_csv(data_dir / "department_directory.csv", encoding="utf-8-sig")
    cat_df = pd.read_csv(data_dir / "grievance_category_master.csv", encoding="utf-8-sig")
    hist_df = pd.read_csv(data_dir / "mock_grievance_history.csv", encoding="utf-8-sig")

    connect_args: dict[str, Any] = {"connect_timeout": 15}
    if hostaddr:
        connect_args["hostaddr"] = hostaddr
    engine = create_engine(sa_url, connect_args=connect_args, pool_pre_ping=True)

    try:
        ensure_tables(engine)
        pg_counts = bulk_upsert_datasets(
            dsn,
            hostaddr,
            dept_df=dept_df,
            cat_df=cat_df,
            hist_df=hist_df,
        )
    finally:
        engine.dispose()

    chroma_summary = index_history_in_chromadb(chroma_dir, hist_df, dept_df)

    print("\n=== HackFusion 4.0 Bulk Dataset Ingestion Summary ===")
    print(f"CSV Source Directory : {data_dir}")
    print(f"ChromaDB Persist Path: {chroma_summary['chroma_path']}")
    print("PostgreSQL Table Counts (Neon):")
    print(f"  - department_directory      : {pg_counts['department_directory']} rows (CSV had {len(dept_df)})")
    print(f"  - grievance_category_master : {pg_counts['grievance_category_master']} rows (CSV had {len(cat_df)})")
    print(f"  - mock_grievance_history    : {pg_counts['mock_grievance_history']} rows (CSV had {len(hist_df)})")
    print(
        f"ChromaDB Collection '{chroma_summary['collection_name']}': "
        f"{chroma_summary['total_documents']} documents indexed "
        f"(upserted {chroma_summary['upserted_count']})"
    )
    print(f"Sample RAG Retrieval Check   : {chroma_summary['rag_probe_top_matches']}")


if __name__ == "__main__":
    main()
