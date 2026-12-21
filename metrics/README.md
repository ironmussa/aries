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
| `attempt_stall`, `stall_summary` | Installs stalled in an encounter (no improvement in their last N attempts); the encounter is `encounter_key`, or the whole context |
| `ads_daily`, `ad_placements_daily` | Impressions per user, ad revenue, per placement |
| `ad_placement_funnel_daily` | Per placement: accepted offers, ads displayed and failed requests (when the game names them), impressions, verified rewards, rewards the game confirmed it gave (delivery rate), and post-ad exits (session ended within 60 s; unknown follow-ups apart) |
| `ad_failures_daily` | Failed ad requests by placement, reason and the ad network's error code (`game_config.ad_failure_event`) |
| `offer_conversion_daily` | Real-money offers (`offer_shown`): viewers, buyers within 24 h, conversion and revenue per offer |
| `ad_fatigue` | Next-day churn by number of rewarded and interstitial impressions |
| `revenue_daily` | Ad and purchase revenue (USD), ARPDAU, payer conversion; `*_server` columns for server-validated purchases only |
| `event_loss_daily` | Share of events lost, from gaps in `seq` |
| `rejections_daily` | Events the collector rejected, by event name, version and validation detail (ClickHouse only) |
| `first_session_diagnostics` | New installs by first-session length, analytics consent (at first open and ever), furthest journey step, return, country, device model and version: why installs never reach game ready |
| `item_changes_daily` | Items gained and consumed |
| `journey_funnel`, `journey_progress` | Per-game ordered funnels in the first session (for example first open → … → second weapon equipped): installs per step, share of cohort and of the previous step, drop-off, median time between steps; follow-on milestones |
| `journey_follow_on` | Follow-on milestones (such as the first merge) reached in the first session, by the end of D0 and by the end of D1 in any session: for milestones that usually come after the first session |
| `playtime_reach` | Share of new installs whose foreground play reached 1, 2, 3, 5, 10 … 60 minutes in the first session, by D0 and by D1, and the median play time per cohort (`playtime_sessions` per session) |
| `journey_retention` | D1–D30 retention by the furthest funnel step reached in the first session |
| `journey_by_attribution` | First-session goal rate (new installs that reached the funnel's last step) by acquisition source, network, campaign and creative |
| `encounter_recovery` | Per encounter: installs that failed before ever winning, how many tried again and won afterwards, median attempts and minutes to recover, and retries before giving up |
| `encounter_pacing_daily` | Per encounter and segment (such as equipped weapons): attempts, first-attempt clear rate, wins, timeouts, exits, unknown outcomes, median clear time, median progress at timeout; excluded attempts (sweeps, resumed rounds) counted apart |
| `retention_by_version`, `journey_by_version`, `encounter_by_version` | Retention, the first-session journey funnel and encounter difficulty (win and first-attempt win rates) by app version, to compare releases |
| `startup_errors_daily` | Errors the game reports (`game_config.error_event`) by code, version and day; `boot.<stage>.<reason>` codes split into stage and reason, with the players hit in their first session |
| `tech_daily` | Boot load time (median, p90) and frame rate (median, slowest frames, stutter windows) by version and day, from the `tech` module |
| `attribution_status` | Why installs are or are not attributed: the game's last attribution-lookup status per install, by cohort, version and assigned source |
| `acquisition_cohorts` | Installs, D1/D7/D30 retention and D7/D30 revenue by acquisition source, network, campaign and creative |
| `acquisition_spend_daily`, `acquisition_blended_daily` | Paid acquisition from the ad networks' spend exports: spend, network-reported installs, CPI, IPM and ROAS D7/D30 by network, campaign and creative where names match the attribution, and blended (all spend against all installs) |
| `cohort_revenue` | Realized ad and purchase revenue per install through D1–D30, and payer conversion, by install cohort; empty until the day has ended |
| `campaign_funnel` | Live events (for example a weekly event): players per step (shown, opened, run, goal), share of the previous step and of active players, rewards paid |
| `economy_flows_daily` | Virtual currency earned and spent by currency and reason (sources and sinks) |

Every model's description in [`models/core/schema.yml`](models/core/schema.yml) states its formula, and `meta.metrics` exposes the aggregations to Lightdash. Every table has a `refreshed_at` column.

## Configuration per game (seeds)

| Seed | Purpose |
|---|---|
| `catalog.csv` | Display names for codes (`item`, `currency`, `placement`, `product`, `offer`). Renaming an entry never splits history. |

**Game catalogs belong to each game.** A deployment adds its game's display names without changing this repository: set `ARIES_CATALOG_FILE`, or `ARIES_CATALOG_CSV` with the CSV itself (easier on platforms such as Railway). Either one uses the header `app_id,kind,code,display_name`. Before every refresh, the metrics job merges those rows into `catalog.csv`, replacing rows with the same `(app_id, kind, code)`. Invalid rows are skipped with a warning and never stop the refresh. Games should generate this file from their own content so it cannot drift.
| `game_config.csv` | Per app:<br>• `stall_attempts` (default 5, or the `stall_attempts` variable).<br>• `encounter_key`: the `context` key that names an encounter for `encounter_pacing_daily` and `attempt_stall` (empty: the whole context).<br>• `segment_key`: a `context` key that splits encounter pacing, such as `equipped_count`, or two separated by `;` (`power_level;equipped_count` gives segments such as `3 / 2`).<br>• `pacing_exclude`: `key=value` pairs separated by `;` that leave attempts out of pacing, such as `entry_type=sweep;resumed=true`.<br>• `campaign_key`: the property that names a live-event campaign (empty: `campaign_id`).<br>• `ad_grant_event` and `ad_grant_success`: the event a game sends when a rewarded ad's reward is actually given (with a `placement`), and its success condition, such as `success=1`.<br>• `ad_show_event` and `ad_failure_event`: the events a game sends when the ad network confirms an ad on screen, and when a request shows nothing or closes without a reward (with `placement`, `format` or `ad_format`, `failure_reason` and an optional `error_code`). They add displays and failures to `ad_placement_funnel_daily` and feed `ad_failures_daily`. <br>• `error_event`: the event a game sends when it reports an error, with an `error_code` (`boot.<stage>.<reason>` for start-up failures), for `startup_errors_daily`.<br>• `attribution_status_event`: the event a game sends after each install-attribution lookup, with a `status` (`tagged`, `organic`, `empty`, `timeout`…) and an optional `has_campaign`, for `attribution_status`.<br>Headers that stop after `ad_grant_success`, `ad_failure_event` or `error_event` are still accepted.<br>Deployments pass their game's row with `ARIES_GAME_CONFIG_CSV` or `ARIES_GAME_CONFIG_FILE`. |
| `journey_steps.csv` | Journey funnels, one row per step condition (see below) |
| `ad_spend.csv` | Paid acquisition spend per day, network, campaign, ad group, creative and country, in the billing currency. Deployments pass theirs with `ARIES_AD_SPEND_CSV` or `ARIES_AD_SPEND_FILE`. `tools/convert_ad_spend.py` converts Meta Ads Manager and Google Ads exports (English or Spanish) into this format. |
| `campaign_steps.csv` | Live-event steps per game, with the same matching rules as journey funnels (one event per step), and an optional `amount_property` to sum (for example the Diamonds a goal paid). Deployments pass theirs with `ARIES_CAMPAIGN_CSV` or `ARIES_CAMPAIGN_FILE`. |
| `exchange_rates.csv` | Daily USD rates for purchase currencies (USD is always 1). Before every run the job refreshes it with the ECB's reference rates (about 30 currencies, last 400 days), plus the deployment's own rates for other currencies from `ARIES_EXCHANGE_RATES_CSV` or `ARIES_EXCHANGE_RATES_FILE` (`rate_date,currency,usd_rate`). A purchase uses the latest rate on or before its day. Without network the previous rates are kept. |

## Journey funnels

A journey funnel answers "how many new players reach X in their first session, and where do the rest drop off?". Each game defines its own funnels in `journey_steps.csv`, one row per step condition:

```
app_id,funnel_id,step_index,step_name,event_name,property,operator,value,follow_on
com.game,opening_loop,4,second_weapon,custom.item_equip,item_kind,eq,guns,false
com.game,opening_loop,4,second_weapon,custom.item_equip,equipped_count,gte,2,false
```

- A step matches an event named `event_name` when **all** of its rows' conditions for that event hold.
- A step can list several events: they are alternatives, and the earliest one whose conditions hold reaches the step. For example, a game that is ready either with a measured load or once the player grants analytics consent:

```
com.game,opening_loop,1,game_ready,tech.load,phase,eq,boot,false
com.game,opening_loop,1,game_ready,custom.ready_after_consent,,,,false
```

- `property` is looked up at the top level of `properties` (where `custom.*` parameters are), then in `properties.context`.
- `eq` compares text; `gte` is a numeric minimum. A row with no `property` matches the event name alone.
- Main steps are numbered 1..n. Step k is the earliest matching event after step k−1 in the install's first-open session. Step 0, the first-open `session_start`, is implicit, and the cohort is the installs where it was observed.
- `follow_on` steps are milestones reached in the same session in any order, such as the first merge.
- The `journey_steps_valid` test rejects malformed funnels.

Seeds are recreated on every refresh (`dbt seed --full-refresh`, in `docker/run.sh` and CI), so a new setting column never meets a table created by an older version.

Like catalogs, funnels belong to each game. A deployment passes its own with `ARIES_JOURNEY_FILE`, or with `ARIES_JOURNEY_CSV` holding the CSV itself, using the same header. Before every refresh, each funnel there replaces the seed's rows of the same `(app_id, funnel_id)`. A funnel with an invalid row is skipped with a warning, and the seed keeps its previous version. Each game keeps its funnels, settings and live-event steps in its own repository, and its deployment passes them as `ARIES_JOURNEY_CSV`, `ARIES_GAME_CONFIG_CSV` and `ARIES_CAMPAIGN_CSV`.

Two more dashboards use the same configuration: *Player value* (revenue per install by cohort, ads versus purchases, payer conversion, ad revenue per active player) and *Live events* (reach and participation per campaign).

The dashboard *Opening loop and retention* shows:
- the funnel;
- the first-session goal rate by cohort;
- retention by how far players got;
- encounter pacing, also by equipped weapons;
- the currency economy;
- the first-session goal rate by campaign and creative.

The metrics job uploads dashboards only when it creates the Lightdash project, so edits made in Lightdash are never overwritten. An existing project gets the new dashboard once you run `lightdash upload --project <uuid>` from `metrics/`.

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
5. A catalog rename, a stall-threshold change and a deployment's journey funnel are picked up without changing events.
6. Every field a Lightdash chart uses exists in the models (`tools/check_lightdash.py`).

dbt-core is pinned to 1.10 because dbt-clickhouse 1.10.3, the current release, supports that line. Upgrade both together when dbt-clickhouse supports a newer core.


## Live arrivals

`live_events` and `live_rejections` (ClickHouse only) are views over counters that ClickHouse updates on every insert:
- `aries.live_event_counts` and `aries.live_rejection_counts`, created by the collector's migration 0003.
- They count events and rejections per UTC minute, app and event name (or reason), for the last 24 hours.

They answer "is this build sending?" within seconds, without waiting for a refresh. They count arrivals, with duplicates included, so they are for monitoring, not metrics. They hold no identifiers, so the read-only `aries_reader` role may read them. The *Live events* chart on the overview dashboard and the MCP tool `live_events` use them.
