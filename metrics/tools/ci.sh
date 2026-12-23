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
# Seeds are recreated first, as docker/run.sh does, so a database from an older version still builds.
ARIES_DBT_TARGET=duckdb dbt seed --full-refresh --profiles-dir . --quiet
ARIES_DBT_TARGET=duckdb dbt build --profiles-dir . --vars "$VARS" --quiet
python tools/check_metrics.py expected duckdb

echo "== ClickHouse"
python tools/load_fixture.py clickhouse
# Seeds are recreated first, as docker/run.sh does, so a database from an older version still builds.
ARIES_DBT_TARGET=clickhouse dbt seed --full-refresh --profiles-dir . --quiet
ARIES_DBT_TARGET=clickhouse dbt build --profiles-dir . --vars "$VARS" --quiet
python tools/check_metrics.py expected clickhouse

echo "== Engines agree"
python tools/check_metrics.py engines

echo "== Broken fixture reports data-quality warnings without failing"
ARIES_DUCKDB_PATH=ci_broken.duckdb python tools/load_fixture.py duckdb fixtures/events_broken.jsonl
ARIES_DUCKDB_PATH=ci_broken.duckdb ARIES_DBT_TARGET=duckdb dbt seed --full-refresh --profiles-dir . --quiet
out=$(ARIES_DUCKDB_PATH=ci_broken.duckdb ARIES_DBT_TARGET=duckdb dbt build --profiles-dir . --vars "$VARS")
echo "$out" | grep -q "WARN=3" || { echo "$out" | tail -5; echo "expected 3 data-quality warnings"; exit 1; }
echo "ok   3 warnings, run completed"

echo "== Deployment catalog and journey merge"
python tools/test_merge_catalog.py
python tools/test_merge_journey.py
python tools/test_merge_game_config.py
python tools/test_merge_campaign.py
python tools/test_fetch_exchange_rates.py
python tools/test_ad_spend.py
python tools/test_fetch_ad_spend.py

echo "== Lightdash admin claim"
python tools/test_lightdash_claim.py

echo "== Lightdash charts use existing fields"
python tools/check_lightdash.py

echo "== Config scenarios"
python tools/scenario_checks.py
