import csv
import hashlib
import math
import os
import re
from pathlib import Path
from typing import Any

from app.config import BACKEND_DIR


DEFAULT_MASTER_CSV = BACKEND_DIR / "data" / "master_policy.csv"
MATCH_THRESHOLD = float(os.getenv("MASTER_POLICY_MATCH_THRESHOLD", "0.86"))


def _normalize(value: str) -> str:
    return " ".join(re.findall(r"[\w\u0900-\u097f]+", (value or "").casefold()))


def _vector(text: str) -> dict[int, float]:
    normalized = f"  {_normalize(text)}  "
    features: dict[int, float] = {}
    for size in (2, 3, 4):
        for index in range(max(0, len(normalized) - size + 1)):
            gram = normalized[index:index + size]
            bucket = int(hashlib.blake2b(gram.encode("utf-8"), digest_size=4).hexdigest(), 16)
            features[bucket] = features.get(bucket, 0.0) + 1.0
    return features


def _similarity(left: str, right: str) -> float:
    a, b = _vector(left), _vector(right)
    if not a or not b:
        return 0.0
    dot = sum(value * b.get(key, 0.0) for key, value in a.items())
    norm_a = math.sqrt(sum(value * value for value in a.values()))
    norm_b = math.sqrt(sum(value * value for value in b.values()))
    return dot / (norm_a * norm_b) if norm_a and norm_b else 0.0


def master_csv_path() -> Path:
    configured = os.getenv("MASTER_POLICY_CSV", "").strip()
    return Path(configured).expanduser() if configured else DEFAULT_MASTER_CSV


def load_master_rows(csv_path: Path | None = None) -> tuple[list[dict[str, str]], str | None]:
    path = csv_path or master_csv_path()
    if not path.is_file():
        return [], f"Master CSV not found: {path}"
    try:
        with path.open("r", encoding="utf-8-sig", newline="") as source:
            reader = csv.DictReader(source)
            headers = {header.strip().casefold() for header in (reader.fieldnames or [])}
            if not {"case_id", "description"}.issubset(headers):
                return [], "Master CSV requires case_id and description headers"
            rows = []
            for source_row in reader:
                row = {
                    str(key).strip().casefold(): str(value or "").strip()
                    for key, value in source_row.items()
                    if key
                }
                if row.get("case_id") and row.get("description"):
                    rows.append(row)
        return rows, None
    except (OSError, UnicodeError, csv.Error) as exc:
        return [], f"Master CSV could not be read: {type(exc).__name__}"


def match_master_case(description: str) -> dict[str, Any] | None:
    rows, _error = load_master_rows()
    best: tuple[float, dict[str, str]] | None = None
    for row in rows:
        score = _similarity(description, row.get("description", ""))
        if best is None or score > best[0]:
            best = (score, row)
    if best is None or best[0] < MATCH_THRESHOLD:
        return None
    score, row = best
    return {
        "case_id": row.get("case_id"),
        "score": round(score, 4),
        "category": row.get("category") or None,
        "priority": row.get("priority") or None,
        "tier": row.get("tier", "").upper() or None,
        "authority_id": row.get("authority_id") or None,
        "region": row.get("region") or None,
        "resolution_note": row.get("resolution_note") or None,
    }


def master_csv_status() -> dict[str, Any]:
    rows, error = load_master_rows()
    return {
        "path": str(master_csv_path()),
        "rows": len(rows),
        "threshold": MATCH_THRESHOLD,
        "ready": error is None,
        "error": error,
    }


CSV_HEADERS = [
    "case_id",
    "description",
    "category",
    "priority",
    "tier",
    "authority_id",
    "region",
    "resolution_note",
]


def upsert_master_row(entry: dict[str, Any]) -> dict[str, str]:
    """Insert or update a ground-truth row in the configured Master Policy CSV."""
    path = master_csv_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    rows, _error = load_master_rows()
    case_id = str(entry["case_id"]).strip()
    new_row = {header: str(entry.get(header) or "").strip() for header in CSV_HEADERS}
    new_row["case_id"] = case_id

    updated: list[dict[str, str]] = []
    replaced = False
    for row in rows:
        if row.get("case_id") == case_id:
            updated.append(new_row)
            replaced = True
        else:
            updated.append({header: row.get(header, "") for header in CSV_HEADERS})
    if not replaced:
        updated.append(new_row)

    with path.open("w", encoding="utf-8", newline="") as target:
        writer = csv.DictWriter(target, fieldnames=CSV_HEADERS)
        writer.writeheader()
        writer.writerows(updated)
    return new_row
