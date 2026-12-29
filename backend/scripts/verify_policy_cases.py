"""Batch verification runner for HackFusion_Policy_Updates V2/V3/V4 (all 8,000 policy_cases rows per version, zero DB writes/LLM calls)."""

from __future__ import annotations

import argparse
from collections import Counter
import csv
from datetime import date
import json
from pathlib import Path
import sys
import time

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app import config  # noqa: E402
from app.services.live_policy_lab import (  # noqa: E402
    SnapshotValidationError,
    evaluate_case_under_snapshot,
    load_snapshot_from_directory,
    parse_snapshot_from_buffers,
)


def verify_snapshot_cases(
    version_tag: str,
    *,
    limit: int | None = None,
    demo_date: date = date(2026, 12, 29),
    base_dir: Path | None = None,
) -> dict:
    root = base_dir or config.POLICY_UPDATES_DIR
    snapshot = load_snapshot_from_directory(version_tag, base_dir=root)
    cases_path = root / version_tag / "policy_cases.csv"
    if not cases_path.is_file():
        raise FileNotFoundError(f"Missing policy_cases.csv under {root / version_tag}")

    started = time.perf_counter()
    state_counts: Counter[str] = Counter()
    evidence_counts: Counter[str] = Counter()
    escalation_counts: Counter[str] = Counter()
    local_override_count = 0
    master_default_count = 0
    human_review_count = 0
    identity_protected_count = 0
    overdue_new = 0
    overdue_open = 0
    valid_answers_count = 0
    missing_or_invalid_count = 0
    invalid_format_count = 0
    sample_failures: list[dict] = []

    with cases_path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        for idx, row in enumerate(reader, start=1):
            if limit is not None and idx > limit:
                break
            state = (row.get("state") or "").strip().upper()
            submitted_raw = (row.get("submitted_on") or demo_date.isoformat()).strip()
            submitted_on = date.fromisoformat(submitted_raw)
            cid = (row.get("category_id") or "").strip()
            taluka = (row.get("taluka") or "").strip()
            answers_raw = row.get("answers_json") or "{}"

            result = evaluate_case_under_snapshot(
                snapshot,
                category_id=cid,
                taluka=taluka,
                submitted_on=submitted_on,
                answers_raw=answers_raw,
                demo_date=demo_date,
            )

            # Assert core policy safety invariants on every single row
            master = snapshot.categories[cid]
            if (master.sensitive or master.identity_hiding) and not result["identity_protected"]:
                raise AssertionError(f"Row {idx} {row.get('test_id')}: identity protection lost!")
            if (master.sensitive or master.identity_hiding or not master.auto_resolution_allowed) and not result["human_review_required"]:
                raise AssertionError(f"Row {idx} {row.get('test_id')}: human review safeguard removed!")

            state_counts[state] += 1
            evidence_counts[result["evidence_mode"]] += 1
            escalation_counts[result["escalation_hours"]] += 1

            if result["local_rule_matched"]:
                local_override_count += 1
            else:
                master_default_count += 1
            if result["human_review_required"]:
                human_review_count += 1
            if result["identity_protected"]:
                identity_protected_count += 1
            if result["overdue"]:
                if state == "OPEN":
                    overdue_open += 1
                else:
                    overdue_new += 1

            if result["answers_valid"]:
                valid_answers_count += 1
            else:
                missing_or_invalid_count += 1
                if result["invalid_fields"]:
                    invalid_format_count += 1
                if len(sample_failures) < 5:
                    sample_failures.append({
                        "test_id": row.get("test_id"),
                        "state": state,
                        "category_id": cid,
                        "taluka": taluka,
                        "missing": [f["name"] for f in result["missing_fields"]],
                        "invalid": [f"{f['name']}: {f['reason']}" for f in result["invalid_fields"]],
                    })

    elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
    return {
        "version_tag": snapshot.version_tag,
        "demo_date": demo_date.isoformat(),
        "total_evaluated": sum(state_counts.values()),
        "states": dict(state_counts),
        "departments_count": len(snapshot.departments),
        "categories_count": len(snapshot.categories),
        "local_rules_table_count": len(snapshot.local_rules),
        "fields_count": len(snapshot.fields),
        "local_rule_overrides_hit": local_override_count,
        "master_fallback_hits": master_default_count,
        "human_review_required_count": human_review_count,
        "identity_protected_count": identity_protected_count,
        "overdue_open_count": overdue_open,
        "overdue_new_count": overdue_new,
        "valid_answers_count": valid_answers_count,
        "missing_or_invalid_count": missing_or_invalid_count,
        "invalid_type_or_range_count": invalid_format_count,
        "evidence_mode_counts": dict(evidence_counts),
        "escalation_hours_counts": dict(escalation_counts),
        "sample_followups": sample_failures,
        "elapsed_ms": elapsed_ms,
    }


def verify_invalid_v3_files(base_dir: Path | None = None) -> list[dict]:
    """Verify every invalid_V3 master replacement cleanly fails atomic validation with row# + cause."""
    root = base_dir or config.POLICY_UPDATES_DIR
    v3_dir = root / "V3"
    inv_dir = root / "invalid_V3"
    base_buffers = {
        "department_directory.csv": (v3_dir / "department_directory.csv").read_bytes(),
        "local_rules.csv": (v3_dir / "local_rules.csv").read_bytes(),
        "fields.csv": (v3_dir / "fields.csv").read_bytes(),
    }
    reports: list[dict] = []
    for bad_file in sorted(inv_dir.glob("*.csv")):
        buffers = dict(base_buffers)
        buffers["grievance_category_master.csv"] = bad_file.read_bytes()
        try:
            parse_snapshot_from_buffers("V3", buffers)
            raise AssertionError(f"Expected validation rejection for {bad_file.name}, but it succeeded!")
        except SnapshotValidationError as exc:
            reports.append({
                "file": bad_file.name,
                "rejected": True,
                "row_number": exc.row_number,
                "reason": str(exc),
            })
    return reports


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify HackFusion_Policy_Updates V2..V4 & invalid_V3 locally.")
    parser.add_argument("--version", choices=["V2", "V3", "V4", "ALL"], default="ALL")
    parser.add_argument("--limit", type=int, default=None, help="Optional row cap per version (defaults to all 8,000 rows)")
    parser.add_argument("--demo-date", default="2026-12-29")
    args = parser.parse_args()

    demo_dt = date.fromisoformat(args.demo_date)
    versions = ["V2", "V3", "V4"] if args.version == "ALL" else [args.version]
    summary = {
        "demo_date": demo_dt.isoformat(),
        "versions": [
            verify_snapshot_cases(v, limit=args.limit, demo_date=demo_dt)
            for v in versions
        ],
        "invalid_v3_rejections": verify_invalid_v3_files(),
    }
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
