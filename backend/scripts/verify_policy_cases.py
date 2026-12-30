"""Batch verification runner for HackFusion_Policy_Updates V2/V3/V4 (all 8,000 policy_cases rows per version, zero DB writes/LLM calls)."""

from __future__ import annotations

import argparse
from collections import Counter
import csv
from datetime import date, timedelta
import json
from pathlib import Path
import shutil
import sys
import tempfile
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
    by_state: dict[str, dict] = {
        "NEW": {
            "total": 0,
            "local_rule_overrides_hit": 0,
            "master_fallback_hits": 0,
            "human_review_required_count": 0,
            "identity_protected_count": 0,
            "overdue_count": 0,
            "valid_answers_count": 0,
            "missing_or_invalid_count": 0,
            "invalid_type_or_range_count": 0,
            "evidence_mode_counts": Counter(),
            "escalation_hours_counts": Counter(),
        },
        "OPEN": {
            "total": 0,
            "local_rule_overrides_hit": 0,
            "master_fallback_hits": 0,
            "human_review_required_count": 0,
            "identity_protected_count": 0,
            "overdue_count": 0,
            "valid_answers_count": 0,
            "missing_or_invalid_count": 0,
            "invalid_type_or_range_count": 0,
            "evidence_mode_counts": Counter(),
            "escalation_hours_counts": Counter(),
        },
    }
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
            bucket = by_state.setdefault(
                state,
                {
                    "total": 0,
                    "local_rule_overrides_hit": 0,
                    "master_fallback_hits": 0,
                    "human_review_required_count": 0,
                    "identity_protected_count": 0,
                    "overdue_count": 0,
                    "valid_answers_count": 0,
                    "missing_or_invalid_count": 0,
                    "invalid_type_or_range_count": 0,
                    "evidence_mode_counts": Counter(),
                    "escalation_hours_counts": Counter(),
                },
            )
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
            bucket["total"] += 1
            evidence_counts[result["evidence_mode"]] += 1
            bucket["evidence_mode_counts"][result["evidence_mode"]] += 1
            escalation_counts[result["escalation_hours"]] += 1
            bucket["escalation_hours_counts"][result["escalation_hours"]] += 1

            if result["local_rule_matched"]:
                local_override_count += 1
                bucket["local_rule_overrides_hit"] += 1
            else:
                master_default_count += 1
                bucket["master_fallback_hits"] += 1
            if result["human_review_required"]:
                human_review_count += 1
                bucket["human_review_required_count"] += 1
            if result["identity_protected"]:
                identity_protected_count += 1
                bucket["identity_protected_count"] += 1
            if result["overdue"]:
                bucket["overdue_count"] += 1
                if state == "OPEN":
                    overdue_open += 1
                else:
                    overdue_new += 1

            if result["answers_valid"]:
                valid_answers_count += 1
                bucket["valid_answers_count"] += 1
            else:
                missing_or_invalid_count += 1
                bucket["missing_or_invalid_count"] += 1
                if result["invalid_fields"]:
                    invalid_format_count += 1
                    bucket["invalid_type_or_range_count"] += 1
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
    serialized_by_state = {
        st: {
            **vals,
            "evidence_mode_counts": dict(vals["evidence_mode_counts"]),
            "escalation_hours_counts": dict(vals["escalation_hours_counts"]),
        }
        for st, vals in by_state.items()
    }
    return {
        "version_tag": snapshot.version_tag,
        "demo_date": demo_date.isoformat(),
        "total_evaluated": sum(state_counts.values()),
        "states": dict(state_counts),
        "by_state": serialized_by_state,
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


def build_cross_version_comparator(
    *,
    category_id: str = "C001",
    taluka: str = "Nanded",
    submitted_on: date = date(2026, 12, 20),
    answers_raw: str = "{}",
    demo_date: date = date(2026, 12, 29),
    base_dir: Path | None = None,
) -> dict:
    """Compare the exact same query across V1 -> V2 -> V3 -> V4 and highlight every field delta."""
    root = base_dir or config.POLICY_UPDATES_DIR
    timeline: list[dict] = []

    v1_cat_path = BACKEND_ROOT / "data" / "grievance_category_master.csv"
    v1_dept_path = BACKEND_ROOT / "data" / "department_directory.csv"
    if v1_cat_path.is_file() and v1_dept_path.is_file():
        dept_map: dict[str, dict] = {}
        with v1_dept_path.open("r", encoding="utf-8-sig", newline="") as handle:
            for row in csv.DictReader(handle):
                dept_map[(row.get("department_id") or "").strip()] = row
        with v1_cat_path.open("r", encoding="utf-8-sig", newline="") as handle:
            for row in csv.DictReader(handle):
                if (row.get("category_id") or "").strip() == category_id:
                    did = (row.get("responsible_department_id") or "").strip()
                    sla = int(float(row.get("sla_days") or 5))
                    sens = (row.get("sensitive") or "").strip() == "True"
                    hide = (row.get("identity_hiding") or "").strip() == "True"
                    auto_res = (row.get("auto_resolution_allowed") or "True").strip() == "True"
                    due_dt = submitted_on + timedelta(days=sla)
                    timeline.append({
                        "version_tag": "V1",
                        "department_id": did,
                        "department_name": (dept_map.get(did, {}).get("department_name") or did).strip(),
                        "sla_days": sla,
                        "due_date": due_dt.isoformat(),
                        "overdue": due_dt < demo_date,
                        "human_review_required": bool(sens or hide or not auto_res),
                        "identity_protected": bool(sens or hide),
                        "missing_fields": [],
                        "invalid_fields": [],
                        "evidence_mode": "default",
                        "escalation_hours": config.DEFAULT_ESCALATION_HOURS,
                    })
                    break

    for ver in ("V2", "V3", "V4"):
        snap = load_snapshot_from_directory(ver, base_dir=root)
        if category_id not in snap.categories:
            continue
        ev = evaluate_case_under_snapshot(
            snap,
            category_id=category_id,
            taluka=taluka,
            submitted_on=submitted_on,
            answers_raw=answers_raw,
            demo_date=demo_date,
        )
        timeline.append({
            "version_tag": ver,
            "department_id": ev["department_id"],
            "department_name": ev["department_name"],
            "sla_days": ev["sla_days"],
            "due_date": ev["due_date"],
            "overdue": ev["overdue"],
            "human_review_required": ev["human_review_required"],
            "identity_protected": ev["identity_protected"],
            "missing_fields": [f["name"] for f in ev["missing_fields"]],
            "invalid_fields": [f"{f['name']}: {f['reason']}" for f in ev["invalid_fields"]],
            "evidence_mode": ev["evidence_mode"],
            "escalation_hours": ev["escalation_hours"],
        })

    diffs: list[dict] = []
    tracked_keys = (
        "department_id",
        "due_date",
        "human_review_required",
        "identity_protected",
        "missing_fields",
        "invalid_fields",
        "evidence_mode",
        "escalation_hours",
    )
    for idx in range(1, len(timeline)):
        prev_row, cur_row = timeline[idx - 1], timeline[idx]
        changed = {
            k: {"from": prev_row[k], "to": cur_row[k]}
            for k in tracked_keys
            if prev_row[k] != cur_row[k]
        }
        diffs.append({
            "transition": f"{prev_row['version_tag']}->{cur_row['version_tag']}",
            "changed_fields": changed,
        })

    return {
        "category_id": category_id,
        "taluka": taluka,
        "submitted_on": submitted_on.isoformat(),
        "demo_date": demo_date.isoformat(),
        "timeline": timeline,
        "diffs": diffs,
    }


def verify_invalid_v3_files(base_dir: Path | None = None) -> list[dict]:
    """Copy V3/ into isolated temp directories, swap each invalid_V3 master file one at a time without mutating source folders."""
    root = base_dir or config.POLICY_UPDATES_DIR
    v3_dir = root / "V3"
    inv_dir = root / "invalid_V3"
    reports: list[dict] = []
    with tempfile.TemporaryDirectory(prefix="lokvani_verify_inv_v3_") as tmp_root:
        tmp_base = Path(tmp_root)
        for bad_file in sorted(inv_dir.glob("*.csv")):
            copy_dir = tmp_base / bad_file.stem
            shutil.copytree(v3_dir, copy_dir)
            shutil.copy2(bad_file, copy_dir / "grievance_category_master.csv")
            buffers = {
                "department_directory.csv": (copy_dir / "department_directory.csv").read_bytes(),
                "grievance_category_master.csv": (copy_dir / "grievance_category_master.csv").read_bytes(),
                "local_rules.csv": (copy_dir / "local_rules.csv").read_bytes(),
                "fields.csv": (copy_dir / "fields.csv").read_bytes(),
            }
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
    parser.add_argument("--policy-dir", default=None, help="Path to HackFusion_Policy_Updates directory")
    parser.add_argument("--compare-category", default="C001")
    parser.add_argument("--compare-taluka", default="Nanded")
    args = parser.parse_args()

    demo_dt = date.fromisoformat(args.demo_date)
    base_dir = Path(args.policy_dir) if args.policy_dir else None
    versions = ["V2", "V3", "V4"] if args.version == "ALL" else [args.version]
    summary = {
        "demo_date": demo_dt.isoformat(),
        "policy_dir": str(base_dir or config.POLICY_UPDATES_DIR),
        "versions": [
            verify_snapshot_cases(v, limit=args.limit, demo_date=demo_dt, base_dir=base_dir)
            for v in versions
        ],
        "repeated_query_comparison": build_cross_version_comparator(
            category_id=args.compare_category,
            taluka=args.compare_taluka,
            demo_date=demo_dt,
            base_dir=base_dir,
        ),
        "invalid_v3_rejections": verify_invalid_v3_files(base_dir=base_dir),
    }
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
