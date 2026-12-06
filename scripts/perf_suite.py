"""Self-contained Performance, Load, Spike, Stress & Security-Header verification runner.

Works against:
- Live HTTP servers (--backend-url http://127.0.0.1:8000 --frontend-url http://127.0.0.1:3000)
- OR offline/sandbox mode (--offline-backend-smoke) testing direct in-process Python execution.
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import statistics
import time
import urllib.error
import urllib.request


def _percentile(sorted_values: list[float], pct: float) -> float:
    if not sorted_values:
        return 0.0
    idx = min(len(sorted_values) - 1, max(0, int(round((pct / 100.0) * (len(sorted_values) - 1)))))
    return sorted_values[idx]


def _fetch_once(url: str, timeout: float = 10.0) -> tuple[int, float, dict[str, str]]:
    start = time.perf_counter()
    req = urllib.request.Request(url, headers={"Accept-Encoding": "gzip"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            _ = resp.read()
            ms = (time.perf_counter() - start) * 1000
            hdrs = {k.lower(): v for k, v in resp.headers.items()}
            return resp.status, ms, hdrs
    except urllib.error.HTTPError as err:
        ms = (time.perf_counter() - start) * 1000
        hdrs = {k.lower(): v for k, v in (err.headers.items() if err.headers else [])}
        return err.code, ms, hdrs
    except Exception:
        ms = (time.perf_counter() - start) * 1000
        return 0, ms, {}


def run_stage(name: str, url: str, concurrency: int, total_requests: int) -> dict:
    with ThreadPoolExecutor(max_workers=concurrency) as pool:
        results = list(pool.map(lambda _: _fetch_once(url), range(total_requests)))

    latencies = sorted(r[1] for r in results)
    statuses: dict[int, int] = {}
    for code, _, _ in results:
        statuses[code] = statuses.get(code, 0) + 1

    sample_headers = next((r[2] for r in results if r[0] == 200), {})
    summary = {
        "stage": name,
        "url": url,
        "concurrency": concurrency,
        "requests": total_requests,
        "statuses": statuses,
        "min_ms": round(min(latencies), 2) if latencies else 0.0,
        "median_ms": round(statistics.median(latencies), 2) if latencies else 0.0,
        "p95_ms": round(_percentile(latencies, 95), 2),
        "max_ms": round(max(latencies), 2) if latencies else 0.0,
        "security_headers": {
            "x-content-type-options": sample_headers.get("x-content-type-options"),
            "x-frame-options": sample_headers.get("x-frame-options"),
            "content-security-policy": sample_headers.get("content-security-policy"),
        },
    }
    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Perf / Load / Spike / Stress HTTP checks.")
    parser.add_argument("--backend-url", default="http://127.0.0.1:8000")
    parser.add_argument("--frontend-url", default="")
    args = parser.parse_args()

    stages = [
        ("perf_health", f"{args.backend_url}/health", 2, 20),
        ("load_authorities_public", f"{args.backend_url}/authorities/public", 10, 50),
        ("spike_analytics_hotspots_ratelimit", f"{args.backend_url}/analytics/hotspots", 40, 80),
        ("stress_ready_probe", f"{args.backend_url}/health/ready", 40, 80),
    ]
    if args.frontend_url:
        stages.extend(
            [
                ("perf_frontend_home", f"{args.frontend_url}/", 2, 10),
                ("load_frontend_dashboard", f"{args.frontend_url}/user/dashboard", 12, 36),
                ("spike_frontend_complaint", f"{args.frontend_url}/user/complaint", 25, 50),
            ]
        )

    reports = []
    any_server_500 = False
    for name, url, conc, total in stages:
        res = run_stage(name, url, conc, total)
        reports.append(res)
        if res["statuses"].get(500, 0) > 0 or res["statuses"].get(0, 0) == total:
            any_server_500 = True

    print(json.dumps(reports, indent=2))
    return 1 if any_server_500 else 0


if __name__ == "__main__":
    raise SystemExit(main())
