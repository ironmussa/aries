"""Loads a JSONL file of Aries events into the raw events table of DuckDB or ClickHouse.

The row mapping mirrors the collector's (collector/internal/ingest/ingest.go, toRow), and
the ClickHouse table is created with the collector's own migration, so the metrics run
against the same shape of data in both engines.

Usage:
  python tools/load_fixture.py duckdb     [events.jsonl]   (ARIES_DUCKDB_PATH, default dev.duckdb)
  python tools/load_fixture.py clickhouse [events.jsonl]   (ARIES_CLICKHOUSE_URL, _USER, _PASSWORD)
"""

import base64
import json
import os
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = sorted((ROOT.parent / "collector" / "internal" / "store" / "migrations").glob("*.sql"))

COLUMNS = [
    "event_id", "app_id", "install_id", "seq", "event_name", "spec_version", "client_ts", "server_ts",
    "session_id", "user_id", "run_id", "attempt_id", "app_version", "store", "platform", "runtime",
    "country", "audience", "consent_analytics", "consent_ads", "state_entitlements", "state_player_level",
    "state_run_number", "state_spend_tier", "properties", "raw",
]


def ts(ms):
    if ms is None:
        return None
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).strftime("%Y-%m-%d %H:%M:%S.%f")[:-3]


def canonical(value) -> str:
    """JSON text as the collector writes it (Go encoding/json: sorted keys, no spaces)."""
    return json.dumps(value, separators=(",", ":"), sort_keys=True, ensure_ascii=False)


def to_row(e: dict) -> dict:
    g = lambda *path: _dig(e, path)
    return {
        "event_id": e["event_id"],
        "app_id": g("app", "app_id"),
        "install_id": g("identity", "install_id"),
        "seq": e["seq"],
        "event_name": e["event_name"],
        "spec_version": e["spec_version"],
        "client_ts": ts(g("time", "client_ts")),
        "server_ts": ts(g("time", "server_ts")),
        "session_id": g("identity", "session_id") or "",
        "user_id": g("identity", "user_id") or "",
        "run_id": g("identity", "run_id") or "",
        "attempt_id": g("identity", "attempt_id") or "",
        "app_version": g("app", "app_version"),
        "store": g("app", "store"),
        "platform": g("device", "platform"),
        "runtime": g("device", "runtime"),
        "country": g("geo", "country") or "",
        "audience": g("privacy", "audience"),
        "consent_analytics": g("privacy", "consent", "analytics"),
        "consent_ads": g("privacy", "consent", "ads"),
        "state_entitlements": g("state", "entitlements") or [],
        "state_player_level": g("state", "player_level"),
        "state_run_number": g("state", "run_number"),
        "state_spend_tier": g("state", "spend_tier") or "",
        "properties": canonical(e["properties"]),
        "raw": canonical(e),
    }


def _dig(obj, path):
    for k in path:
        if not isinstance(obj, dict):
            return None
        obj = obj.get(k)
    return obj


def load_duckdb(rows):
    import duckdb

    path = os.environ.get("ARIES_DUCKDB_PATH", str(ROOT / "dev.duckdb"))
    con = duckdb.connect(path)
    con.execute("CREATE SCHEMA IF NOT EXISTS aries")
    con.execute("""
        CREATE OR REPLACE TABLE aries.events (
            event_id UUID, app_id VARCHAR, install_id VARCHAR, seq UBIGINT, event_name VARCHAR,
            spec_version VARCHAR, client_ts TIMESTAMP(3), server_ts TIMESTAMP(3), session_id VARCHAR,
            user_id VARCHAR, run_id VARCHAR, attempt_id VARCHAR, app_version VARCHAR, store VARCHAR,
            platform VARCHAR, runtime VARCHAR, country VARCHAR, audience VARCHAR, consent_analytics BOOLEAN,
            consent_ads BOOLEAN, state_entitlements VARCHAR[], state_player_level UINTEGER,
            state_run_number UINTEGER, state_spend_tier VARCHAR, properties VARCHAR, raw VARCHAR
        )""")
    placeholders = ",".join("?" for _ in COLUMNS)
    con.executemany(f"INSERT INTO aries.events VALUES ({placeholders})", [[r[c] for c in COLUMNS] for r in rows])
    n = con.execute("SELECT count(*) FROM aries.events").fetchone()[0]
    con.close()
    print(f"loaded {n} events into {path}")


def clickhouse(sql, body=None, settings=None):
    base = os.environ.get("ARIES_CLICKHOUSE_URL", "http://localhost:8123").rstrip("/")
    params = dict(settings or {})
    data = sql.encode()
    if body is not None:
        params["query"] = sql
        data = body
    req = urllib.request.Request(f"{base}/?{urllib.parse.urlencode(params)}", data=data, method="POST")
    user = os.environ.get("ARIES_CLICKHOUSE_USER", "default")
    token = base64.b64encode(f"{user}:{os.environ.get('ARIES_CLICKHOUSE_PASSWORD', '')}".encode()).decode()
    req.add_header("Authorization", f"Basic {token}")
    with urllib.request.urlopen(req) as res:
        return res.read().decode()


def load_clickhouse(rows):
    if any(r["server_ts"] is None for r in rows):
        sys.exit("ClickHouse stores server_ts as non-null; load fixtures with missing server_ts into DuckDB only")
    # The collector's versioned migrations, in order (events, rejections, live counters).
    for migration in MIGRATIONS:
        text = "\n".join(l for l in migration.read_text().splitlines() if not l.strip().startswith("--"))
        for s in (s.strip() for s in text.split(";\n")):
            if s:
                clickhouse(s.rstrip(";"))
    for table in ("aries.events", "aries.live_event_counts", "aries.live_rejection_counts", "aries.rejected_events"):
        clickhouse(f"TRUNCATE TABLE {table}")
    body = "\n".join(json.dumps(r) for r in rows).encode()
    clickhouse("INSERT INTO aries.events FORMAT JSONEachRow", body, {"date_time_input_format": "best_effort"})
    # Rejected events (fixtures/rejected.jsonl), for rejections_daily. They are received now:
    # the table drops rows older than 30 days.
    rejected = ROOT / "fixtures" / "rejected.jsonl"
    if rejected.exists():
        now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S.000")
        lines = [json.dumps({**json.loads(l), "received_at": now}) for l in rejected.read_text().splitlines() if l.strip()]
        clickhouse("INSERT INTO aries.rejected_events FORMAT JSONEachRow", "\n".join(lines).encode(), {"date_time_input_format": "best_effort"})
    print(f"loaded {clickhouse('SELECT count() FROM aries.events FINAL').strip()} events into ClickHouse")


def main():
    if len(sys.argv) < 2 or sys.argv[1] not in ("duckdb", "clickhouse"):
        sys.exit(__doc__)
    path = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "fixtures" / "events.jsonl"
    rows = [to_row(json.loads(line)) for line in path.read_text().splitlines() if line.strip()]
    (load_duckdb if sys.argv[1] == "duckdb" else load_clickhouse)(rows)


if __name__ == "__main__":
    main()
