"""Checks the metric tables built by dbt.

  python tools/check_metrics.py expected duckdb|clickhouse   compare with fixtures/expected.yml
  python tools/check_metrics.py engines                      compare every metric table between engines

ClickHouse settings come from ARIES_CLICKHOUSE_URL/_USER/_PASSWORD; DuckDB from ARIES_DUCKDB_PATH.
"""

import json
import math
import os
import re
import sys
from datetime import date, datetime
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).parent))
from load_fixture import clickhouse  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
TOLERANCE = 1e-9
MODELS = [
    "installs", "daily_active_users", "retention", "sessions_daily", "onboarding_funnel", "attempts_daily",
    "attempt_results_daily", "attempt_stall", "stall_summary", "ads_daily", "ad_placements_daily", "ad_fatigue",
    "revenue_daily", "event_loss_daily", "item_changes_daily",
    "install_attribution", "retention_by_attribution", "revenue_by_attribution",
    "journey_step_events", "journey_progress", "journey_funnel", "journey_follow_on", "journey_retention", "encounter_attempts", "encounter_pacing_daily", "encounter_recovery", "playtime_sessions", "playtime_reach", "economy_flows_daily", "journey_by_attribution", "cohort_revenue", "campaign_funnel", "ad_placement_funnel_daily", "ad_failures_daily", "ad_failures_by_player_daily", "retention_by_version", "journey_by_version", "encounter_by_version", "startup_errors_daily", "tech_daily", "tech_by_device", "first_session_diagnostics", "attribution_status", "acquisition_cohorts", "offer_conversion_daily", "acquisition_spend_daily", "acquisition_blended_daily", "telemetry_gaps_daily", "version_installs_daily", "player_days",
]


TIMESTAMP = re.compile(r"^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$")


def normalize(v):
    """One representation per value, whichever engine returned it: ClickHouse has no boolean
    type in results (0/1), and formats timestamps as text."""
    if v is None:
        return v
    if isinstance(v, bool):
        return float(v)
    if isinstance(v, (int, float)):
        return float(v)
    if isinstance(v, (date, datetime)):
        return v.isoformat()[:10] if isinstance(v, date) and not isinstance(v, datetime) else v.isoformat()
    if isinstance(v, str) and TIMESTAMP.match(v):
        return datetime.fromisoformat(v.replace(" ", "T")).isoformat()
    if isinstance(v, str):
        try:
            return float(v) if v.strip() and v.replace(".", "", 1).replace("-", "", 1).isdigit() else v
        except ValueError:
            return v
    return v


def rows_duckdb(model):
    import duckdb

    con = duckdb.connect(os.environ.get("ARIES_DUCKDB_PATH", str(ROOT / "dev.duckdb")), read_only=True)
    cur = con.execute(f"SELECT * EXCLUDE (refreshed_at) FROM aries_metrics.{model}")
    cols = [d[0] for d in cur.description]
    out = [{c: normalize(v) for c, v in zip(cols, row)} for row in cur.fetchall()]
    con.close()
    return out


def rows_clickhouse(model):
    text = clickhouse(f"SELECT * EXCEPT (refreshed_at) FROM aries_metrics.{model} FORMAT JSONEachRow",
                      settings={"output_format_json_quote_64bit_integers": "0", "output_format_json_quote_denormals": "1"})
    out = []
    for line in text.splitlines():
        row = json.loads(line)
        out.append({k: normalize(v) for k, v in row.items()})
    return out


def close(a, b):
    if a is None or b is None:
        return a is b
    if isinstance(a, float) and isinstance(b, float):
        if math.isnan(a) and math.isnan(b):
            return True
        return math.isclose(a, b, rel_tol=TOLERANCE, abs_tol=TOLERANCE)
    return a == b


def check_expected(engine):
    fetch = rows_duckdb if engine == "duckdb" else rows_clickhouse
    cache, failures = {}, 0
    cases = [c for c in yaml.safe_load((ROOT / "fixtures" / "expected.yml").read_text()) if engine in c.get("engines", [engine])]
    for case in cases:
        rows = cache.setdefault(case["model"], fetch(case["model"]))
        where = {k: normalize(v) for k, v in case["where"].items()}
        matches = [r for r in rows if all(close(r.get(k), v) for k, v in where.items())]
        label = f"{case['model']} {case['where']}"
        if len(matches) != 1:
            print(f"FAIL {label}: {len(matches)} matching rows")
            failures += 1
            continue
        for col, want in case["expect"].items():
            got = matches[0].get(col)
            if not close(got, normalize(want)):
                print(f"FAIL {label}: {col} = {got!r}, expected {want!r}")
                failures += 1
    total = sum(len(c["expect"]) for c in cases)
    print(f"{engine}: {total - failures}/{total} expected values match")
    return failures


def key(row):
    # Round floats so rows that differ only by floating-point noise sort together.
    return tuple(sorted((k, f"{v:.6g}" if isinstance(v, float) else str(v)) for k, v in row.items()))


def check_engines():
    failures = 0
    for model in MODELS:
        a = sorted(rows_duckdb(model), key=key)
        b = sorted(rows_clickhouse(model), key=key)
        if len(a) != len(b):
            print(f"FAIL {model}: {len(a)} rows in DuckDB, {len(b)} in ClickHouse")
            failures += 1
            continue
        diffs = [(ra, rb) for ra, rb in zip(a, b) if set(ra) != set(rb) or not all(close(ra[k], rb.get(k)) for k in ra)]
        if diffs:
            failures += 1
            print(f"FAIL {model}: {len(diffs)} differing rows, first:\n  duckdb     {diffs[0][0]}\n  clickhouse {diffs[0][1]}")
        else:
            print(f"ok   {model} ({len(a)} rows)")
    print("All metrics match between engines." if not failures else f"{failures} model(s) differ.")
    return failures


if __name__ == "__main__":
    if sys.argv[1:2] == ["expected"] and len(sys.argv) == 3:
        sys.exit(1 if check_expected(sys.argv[2]) else 0)
    if sys.argv[1:2] == ["engines"]:
        sys.exit(1 if check_engines() else 0)
    sys.exit(__doc__)
