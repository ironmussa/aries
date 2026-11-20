# Aries metrics

A dbt package that computes the canonical Aries metrics from raw events. The same models give identical results on **ClickHouse** (production) and **DuckDB** (local development, no server). See the [metrics-layer requirements](../openspec/changes/reference-implementation-architecture/specs/metrics-layer/spec.md).

## Metrics

| Model | Metric |
|---|---|
| `installs` | One row per install; `inferred` when the first-open event was lost |
| `daily_active_users` | DAU: installs with any event on the UTC day |
| `retention` | D1, D3, D7, D14, D30 by install cohort; empty until the day has ended |
| `sessions_daily` | Sessions per user; exact median session length (recovered sessions excluded) |
| `onboarding_funnel` | Share of each cohort that reached each step |
| `attempts_daily`, `attempt_results_daily` | Attempts per user; result distribution |
| `attempt_stall`, `stall_summary` | Installs stalled in a context (no improvement in their last N attempts) |
| `ads_daily`, `ad_placements_daily` | Impressions per user, ad revenue, per placement |
| `ad_fatigue` | Next-day churn by number of rewarded and interstitial impressions |
| `revenue_daily` | Ad and purchase revenue (USD), ARPDAU, payer conversion; `*_server` columns for server-validated purchases only |
| `event_loss_daily` | Share of events lost, from gaps in `seq` |
| `item_changes_daily` | Items gained and consumed |

Every model's description in [`models/core/schema.yml`](models/core/schema.yml) states its formula, and `meta.metrics` exposes the aggregations to Lightdash. Every table has a `refreshed_at` column.

## Configuration per game (seeds)

| Seed | Purpose |
|---|---|
| `catalog.csv` | Display names for codes (`item`, `currency`, `placement`, `product`, `offer`). Renaming an entry never splits history. |

**Game catalogs belong to each game.** A deployment adds its game's display names without changing this repository: set `ARIES_CATALOG_FILE`, or `ARIES_CATALOG_CSV` with the CSV itself (easier on platforms such as Railway). Either one uses the header `app_id,kind,code,display_name`. Before every refresh, the metrics job merges those rows into `catalog.csv`, replacing rows with the same `(app_id, kind, code)`. Invalid rows are skipped with a warning and never stop the refresh. Games should generate this file from their own content so it cannot drift.
| `game_config.csv` | `stall_attempts` per app (default 5, or the `stall_attempts` variable) |
| `exchange_rates.csv` | Daily USD rates for purchase currencies (USD is always 1) |

## Running

```sh
python -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt

# Local, no server: load the fixture into DuckDB and build
python tools/load_fixture.py duckdb
dbt build --profiles-dir . --vars '{as_of_date: "2026-11-12"}'

# Production: ClickHouse (run hourly)
ARIES_DBT_TARGET=clickhouse ARIES_CLICKHOUSE_HOST=... ARIES_CLICKHOUSE_USER=... ARIES_CLICKHOUSE_PASSWORD=... \
  dbt build --profiles-dir .
```

Data-quality tests (orphan `attempt_end`, retention out of range, missing `server_ts`, missing exchange rate) are warnings: they are reported without stopping the refresh.

## Verification

`tools/ci.sh` runs everything CI runs:

1. The fixture ([`fixtures/`](fixtures/)) conforms to the event schemas.
2. Every hand-computed value in `fixtures/expected.yml` matches, on both engines.
3. Every metric table is identical between DuckDB and ClickHouse (relative tolerance 1e-9).
4. A deliberately broken fixture reports data-quality warnings and the run still completes.
5. A catalog rename and a stall-threshold change are picked up without changing events.

dbt-core is pinned to 1.10 because dbt-clickhouse 1.10.3, the current release, supports that line. Upgrade both together when dbt-clickhouse supports a newer core.


## Live arrivals

`live_events` and `live_rejections` (ClickHouse only) are views over counters that ClickHouse updates on every insert:
- `aries.live_event_counts` and `aries.live_rejection_counts`, created by the collector's migration 0003.
- They count events and rejections per UTC minute, app and event name (or reason), for the last 24 hours.

They answer "is this build sending?" within seconds, without waiting for a refresh. They count arrivals, with duplicates included, so they are for monitoring, not metrics. They hold no identifiers, so the read-only `aries_reader` role may read them. The *Live events* chart on the overview dashboard and the MCP tool `live_events` use them.
