#!/usr/bin/env bash
# Builds the metrics on DuckDB and ClickHouse from the shared fixture and checks them:
# expected values, cross-engine equality, data-quality warnings and config scenarios.
# Needs ClickHouse at ARIES_CLICKHOUSE_URL (default http://localhost:8123).
set -euo pipefail
cd "$(dirname "$0")/.."
export ARIES_CLICKHOUSE_URL="${ARIES_CLICKHOUSE_URL:-http://localhost:8123}"
host_port="${ARIES_CLICKHOUSE_URL#*://}"
export ARIES_CLICKHOUSE_HOST="${host_port%%:*}"
export ARIES_CLICKHOUSE_PORT="${host_port##*:}"
VARS='{as_of_date: "2026-11-12"}'
export ARIES_DUCKDB_PATH="${ARIES_DUCKDB_PATH:-ci.duckdb}"

echo "== Fixture conforms to the spec"
node ../spec/tools/validate.mjs v0.1 --file fixtures/events.jsonl

echo "== DuckDB"
python tools/load_fixture.py duckdb
ARIES_DBT_TARGET=duckdb dbt build --profiles-dir . --vars "$VARS" --quiet
python tools/check_metrics.py expected duckdb

echo "== ClickHouse"
python tools/load_fixture.py clickhouse
ARIES_DBT_TARGET=clickhouse dbt build --profiles-dir . --vars "$VARS" --quiet
python tools/check_metrics.py expected clickhouse

echo "== Engines agree"
python tools/check_metrics.py engines

echo "== Broken fixture reports data-quality warnings without failing"
ARIES_DUCKDB_PATH=ci_broken.duckdb python tools/load_fixture.py duckdb fixtures/events_broken.jsonl
out=$(ARIES_DUCKDB_PATH=ci_broken.duckdb ARIES_DBT_TARGET=duckdb dbt build --profiles-dir . --vars "$VARS")
echo "$out" | grep -q "WARN=2" || { echo "$out" | tail -5; echo "expected 2 data-quality warnings"; exit 1; }
echo "ok   2 warnings, run completed"

echo "== Deployment catalog merge"
python tools/test_merge_catalog.py

echo "== Config scenarios"
python tools/scenario_checks.py
