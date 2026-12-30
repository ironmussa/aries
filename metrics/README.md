# Aries metrics

A dbt package that computes the canonical Aries metrics from raw events. The same models give identical results on **ClickHouse** (production) and **DuckDB** (local development, no server). See the [metrics-layer requirements](../openspec/changes/reference-implementation-architecture/specs/metrics-layer/spec.md).

## Metrics

| Model | Metric |
|---|---|
| `installs` | One row per install; `inferred` when the first-open event was lost |
| `daily_active_users` | DAU: installs with any event on the UTC day |
| `player_days` | One row per install and active day with its country: active players, installs and D1 retention by country, for any date range |
| `retention` | D1, D3, D7, D14, D30 by install cohort; empty until the day has ended |
| `sessions_daily` | Sessions per user; exact median session length (recovered sessions excluded) |
| `onboarding_funnel` | Share of each cohort that reached each step |
| `attempts_daily`, `attempt_results_daily` | Attempts per user; result distribution |
| `attempt_stall`, `stall_summary` | Installs stalled in an encounter (no improvement in their last N attempts); the encounter is `encounter_key`, or the whole context |
| `ads_daily`, `ad_placements_daily` | Impressions per user, ad revenue, per placement |
| `ad_placement_funnel_daily` | Per placement: accepted offers, ads displayed and failed requests (when the game names them), impressions, verified rewards, rewards the game confirmed it gave (delivery rate), and post-ad exits (session ended within 60 s; unknown follow-ups apart) |
| `ad_failures_daily` | Failed ad requests by placement, reason and the ad network's error code (`game_config.ad_failure_event`) |
| `ad_failures_by_player_daily` | Ad requests, displays and failures per anonymized player, country and device model: whether `max_unreachable` and other failures concentrate in a few players, countries or phones |
| `offer_conversion_daily` | Real-money offers (`offer_shown`): viewers, buyers within 24 h, conversion and revenue per offer |
| `ad_fatigue` | Next-day churn by number of rewarded and interstitial impressions |
| `revenue_daily` | Ad and purchase revenue (USD), ARPDAU, payer conversion; `*_server` columns for server-validated purchases only |
| `event_loss_daily` | Share of events lost, from gaps in `seq` |
| `rejections_daily` | Events the collector rejected, by event name, version and validation detail (ClickHouse only) |
| `first_session_diagnostics` | New installs by first-session length, analytics consent (at first open and ever), furthest journey step, return, country, device model, version and acquisition source and network: why installs never reach game ready |
| `item_changes_daily` | Items gained and consumed |
| `journey_funnel`, `journey_progress` | Per-game ordered funnels in the first session (for example first open → … → second weapon equipped): installs per step, share of cohort and of the previous step, drop-off, median time between steps; follow-on milestones |
| `journey_follow_on` | Follow-on milestones (such as the first merge) reached in the first session, by the end of D0 and by the end of D1 in any session: for milestones that usually come after the first session |
| `playtime_reach` | Share of new installs whose foreground play reached 1, 2, 3, 5, 10 … 60 minutes in the first session, by D0 and by D1, and the median play time per cohort (`playtime_sessions` per session) |
| `journey_retention` | D1–D30 retention by the furthest funnel step reached in the first session |
| `journey_by_attribution` | First-session goal rate (new installs that reached the funnel's last step) by acquisition source, network, campaign and creative |
| `encounter_recovery` | Per encounter: installs that failed before ever winning, how many tried again and won afterwards, median attempts and minutes to recover, and retries before giving up |
| `encounter_pacing_daily` | Per encounter and segment (such as equipped weapons): attempts, first-attempt clear rate, wins, timeouts, exits, unknown outcomes, median clear time, median progress at timeout; excluded attempts (sweeps, resumed rounds) counted apart |
| `retention_by_version`, `journey_by_version`, `encounter_by_version` | Retention, the first-session journey funnel and encounter difficulty (win and first-attempt win rates) by app version, to compare releases |
| `version_installs_daily` | New installs per day and app version, flagged when the version is suspect: a fallback version (`game_config.fallback_versions`, or unknown), below `game_config.min_version`, or an older version that reappears after a gap (see "Fallback and stale versions") |
| `startup_errors_daily` | Errors the game reports (`game_config.error_event`) by code, version and day; `boot.<stage>.<reason>` codes split into stage and reason, with the players hit in their first session |
| `tech_daily` | Boot load time (median, p90) and frame rate (median, slowest frames, stutter windows) by version and day, from the `tech` module |
| `tech_by_device` | The same frame-rate figures by version, day, device model, OS version (from the session's `session_start`) and the window's context `scene` and `mode`: where stutter concentrates |
| `attribution_status` | Why installs are or are not attributed: the game's last attribution-lookup status per install, by cohort, version and assigned source |
| `acquisition_cohorts` | Installs, D1/D7/D30 retention and D7/D30 revenue by acquisition source, network, campaign and creative |
| `acquisition_spend_daily`, `acquisition_blended_daily` | Paid acquisition from the ad networks' spend exports: spend, network-reported installs, CPI, IPM and ROAS D7/D30 by network, campaign and creative where names match the attribution, and blended (all spend against all installs) |
| `telemetry_gaps_daily` | Telemetry gap alert: on each finished day with spend loaded, Aries installs against the installs the networks report. A day is a `telemetry_gap` when Aries saw less than `game_config.telemetry_gap_ratio` (default 0.5) of them and the networks report at least 5 (the `telemetry_gap_min_installs` variable): a build that stopped sending events shows up the next day instead of weeks later |
| `cohort_revenue` | Realized ad and purchase revenue per install through D1–D30, and payer conversion, by install cohort; empty until the day has ended |
| `campaign_funnel` | Live events (for example a weekly event): players per step (shown, opened, run, goal), share of the previous step and of active players, rewards paid |
| `economy_flows_daily` | Virtual currency earned and spent by currency and reason (sources and sinks) |

Every model's description in [`models/core/schema.yml`](models/core/schema.yml) states its formula, and `meta.metrics` exposes the aggregations to Lightdash. Every table has a `refreshed_at` column.

## Configuration per game (seeds)

| Seed | Purpose |
|---|---|
| `catalog.csv` | Display names for codes (`item`, `currency`, `placement`, `product`, `offer`). Renaming an entry never splits history. |

**Game catalogs belong to each game.** A deployment adds its game's display names without changing this repository: set `ARIES_CATALOG_FILE`, or `ARIES_CATALOG_CSV` with the CSV itself (easier on platforms such as Railway). Either one uses the header `app_id,kind,code,display_name`. Before every refresh, the metrics job merges those rows into `catalog.csv`, replacing rows with the same `(app_id, kind, code)`. Invalid rows are skipped with a warning and never stop the refresh. Games should generate this file from their own content so it cannot drift.
| `game_config.csv` | Per app:<br>• `stall_attempts` (default 5, or the `stall_attempts` variable).<br>• `encounter_key`: the `context` key that names an encounter for `encounter_pacing_daily` and `attempt_stall` (empty: the whole context).<br>• `segment_key`: a `context` key that splits encounter pacing, such as `equipped_count`, or two separated by `;` (`power_level;equipped_count` gives segments such as `3 / 2`).<br>• `pacing_exclude`: `key=value` pairs separated by `;` that leave attempts out of pacing, such as `entry_type=sweep;resumed=true` (if most first attempts of an encounter match, the `dq_first_attempts_excluded` test warns: check how the game marks its attempts).<br>• `campaign_key`: the property that names a live-event campaign (empty: `campaign_id`).<br>• `ad_grant_event` and `ad_grant_success`: the event a game sends when a rewarded ad's reward is actually given (with a `placement`), and its success condition, such as `success=1`.<br>• `ad_show_event` and `ad_failure_event`: the events a game sends when the ad network confirms an ad on screen, and when a request shows nothing or closes without a reward (with `placement`, `format` or `ad_format`, `failure_reason` and an optional `error_code`). They add displays and failures to `ad_placement_funnel_daily` and feed `ad_failures_daily`. <br>• `error_event`: the event a game sends when it reports an error, with an `error_code` (`boot.<stage>.<reason>` for start-up failures), for `startup_errors_daily`.<br>• `attribution_status_event`: the event a game sends after each install-attribution lookup, with a `status` (`tagged`, `organic`, `empty`, `timeout`…) and an optional `has_campaign`, for `attribution_status`.<br>• `telemetry_gap_ratio`: the share of the installs the ad networks report below which a day is flagged as a telemetry gap in `telemetry_gaps_daily` (above 0, at most 1; default 0.5, or the `telemetry_gap_ratio` variable).<br>• `fallback_versions`: the placeholder versions a build may send when it cannot read its own, such as `0.1.0;1.0` (up to 10, separated by `;`).<br>• `min_version`: the lowest version in production, `major.minor.patch` (such as `2.0.0`). New installs on either are flagged in `version_installs_daily`.<br>Headers that stop after `ad_grant_success`, `ad_failure_event`, `error_event`, `attribution_status_event` or `telemetry_gap_ratio` are still accepted.<br>Deployments pass their game's row with `ARIES_GAME_CONFIG_CSV` or `ARIES_GAME_CONFIG_FILE`. |
| `journey_steps.csv` | Journey funnels, one row per step condition (see below) |
| `ad_spend.csv` | Paid acquisition spend per day, network, campaign, ad group, creative and country, in the billing currency. Deployments read it from the Meta and Google Ads APIs on every refresh (see "Ad spend from the networks"), or pass it with `ARIES_AD_SPEND_CSV` or `ARIES_AD_SPEND_FILE`. The seed's example rows (`com.example.*`) are dropped in deployments. `tools/convert_ad_spend.py` converts Meta Ads Manager and Google Ads exports (English or Spanish) into this format. |
| `campaign_steps.csv` | Live-event steps per game, with the same matching rules as journey funnels (one event per step), and an optional `amount_property` to sum (for example the Diamonds a goal paid). Deployments pass theirs with `ARIES_CAMPAIGN_CSV` or `ARIES_CAMPAIGN_FILE`. |
| `countries.csv` | ISO 3166-1 countries: two-letter code (events), three-letter code (maps) and English name |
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

- Rows of a step that name the same event are one condition set (AND); rows naming different events are alternatives (OR). A CSV with one event per step needs no change.
- `property` is looked up at the top level of `properties` (where `custom.*` parameters are), then in `properties.context`.
- `eq` compares text; `gte` is a numeric minimum. A row with no `property` matches the event name alone.
- Main steps are numbered 1..n. Step k is the earliest matching event after step k−1 in the install's first-open session. Step 0, the first-open `session_start`, is implicit, and the cohort is the installs where it was observed.
- `follow_on` steps are milestones reached in the same session in any order, such as the first merge.
- The `journey_steps_valid` test rejects malformed funnels.

### Late consent

With a late consent prompt (shown after the game is ready), a player who grants analytics consent only then never sends `tech.load phase=boot`: it is not consent-exempt, so it is dropped before consent and has no meaning after it. Only the first-open `session_start` (exempt) arrives. To count those players at `game_ready`, the game sends a custom event once consent is granted, for example `custom.ready_after_consent`, and its funnel lists that event as an alternative of the step (the two rows above). The step is reached at the earliest of its events, so a game that sends both counts the player once.

We chose alternative events over a `late_consent` property on `tech.load`: core events cannot carry properties the spec does not list, a load sent after consent would report a duration and a time that did not happen, and the same mechanism serves any step that a game can reach in more than one way. The consent must still arrive in the first-open session: the step is a first-session step, and a player who grants consent only in a later session has no first-session events beyond `session_start`.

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

## Ad spend from the networks

On every refresh `docker/fetch_ad_spend.py` reads the spend of each configured ad account from
`ARIES_AD_SPEND_SINCE` (default: 180 days ago) to today, by day, campaign, ad group, ad and
country, and replaces that window in the `ad_spend` seed, so restated spend is picked up. An
account whose API call fails keeps its previous rows and the refresh goes on. A CSV in
`ARIES_AD_SPEND_CSV` is merged after it.

| Variable | |
|---|---|
| `ARIES_AD_SPEND_APP_ID` | The game's app_id in Aries, for accounts listed without one |
| `ARIES_AD_SPEND_SINCE` | First day to read, `YYYY-MM-DD` |
| `ARIES_META_ACCESS_TOKEN` | Meta: a system user token (Business settings → System users) with `ads_read` on the ad accounts |
| `ARIES_META_AD_ACCOUNTS` | Meta: ad account ids, comma-separated, each optionally `=app_id` (`act_123,act_456=com.other.game`) |
| `ARIES_META_NETWORK` | Meta: the network name installs are attributed to (default `facebook`) |
| `ARIES_GOOGLE_ADS_DEVELOPER_TOKEN` | Google Ads: the API developer token (API Center of a manager account) |
| `ARIES_GOOGLE_ADS_CLIENT_ID`, `ARIES_GOOGLE_ADS_CLIENT_SECRET`, `ARIES_GOOGLE_ADS_REFRESH_TOKEN` | Google Ads: OAuth client and the refresh token of a user with access to the accounts |
| `ARIES_GOOGLE_ADS_CUSTOMER_IDS` | Google Ads: customer ids, comma-separated, each optionally `=app_id` |
| `ARIES_GOOGLE_ADS_LOGIN_CUSTOMER_ID` | Google Ads: the manager account id, when access goes through one |
| `ARIES_GOOGLE_ADS_NETWORK` | Google Ads: the network name installs are attributed to (default `google`) |
| `ARIES_META_API_VERSION`, `ARIES_GOOGLE_ADS_API_VERSION` | API versions (defaults `v26.0`, `v26`); raise them before the networks retire them |

Meta reports installs as the `mobile_app_install` action. Google Ads has no ad-level creative for
App campaigns, so its rows have creative `(none)`, and its installs are the account's
conversions: keep installs as the only primary conversion of App campaigns. Spend that Google's
user-location report does not place in a country is kept with an empty country, so totals match
the account.

Per-campaign ROAS (`acquisition_spend_daily`) needs spend and installs to meet. Rows are matched
by ad id when the spend has one: `fetch_ad_spend` reads Meta's campaign, ad set and ad ids, and
the collector decrypts the same ids from the Meta Install Referrer when it has the app's key
(`ARIES_META_INSTALL_REFERRER_KEYS`, see the collector README). Rows without an ad id (Google
Ads, or a CSV without the `campaign_id,adgroup_id,creative_id` columns) are matched by campaign
and creative names, which must match those in `install_attribution`. Networks are normalized on
both sides: Meta's `apps.facebook.com`, `apps.instagram.com`, `apps.whatsapp.com`, `instagram`,
`meta`... are all `facebook`; `network_app` keeps which of Meta's apps the install came from. An
install whose ad id is not in the day's spend is matched by ad set id and ad name, when they name
exactly one ad.

## Fallback and stale versions

A release can reach players without Aries seeing it under its own version: its native bridge returns
no version name and the SDK sends a fallback one (such as `0.1.0`), or the build sends nothing at all.
Its installs then hide among those of real old versions, or are missing. `version_installs_daily`
counts new installs per day and version (`installs.app_version`) and sets `suspect_reason`:

| Reason | When |
|---|---|
| `fallback` | The version is one of the game's `fallback_versions`, or `(unknown)` |
| `below_minimum` | The version is below the game's `min_version` |
| `reappeared` | The version is older (by `major.minor.patch`, so `2.10.0` > `2.9.0`) than the latest version, which was first installed on an earlier day, and it had no new installs for at least `version_reappear_days` days (dbt variable, default 7), or never before |

The latest version of a day leaves out fallback and below-minimum versions. A steady trickle of
installs on an older version (players who cannot update) is not flagged, nor are the versions of a
game's first day of data. Without `game_config` settings only `reappeared` (and `(unknown)`) can
fire. The MCP tools `kpi_summary` (days in its range) and `live_events` (fallback and below-minimum
versions sending now) repeat the warning.

**With the network's installs.** A release that sends nothing leaves no row here; the ad network
still counts its installs. `telemetry_gaps_daily` flags the days when Aries saw far fewer installs
than the networks report (`gap_status` `gap`): that is the day of the hole, and this model gives its
version: either the suspect version that took those installs, or no row for the new release at
all. For example:

```sql
select g.spend_date, g.network_installs, g.installs, g.gap_status, v.app_version, v.installs as version_installs, v.suspect_reason
from telemetry_gaps_daily g
left join version_installs_daily v on v.app_id = g.app_id and v.install_date = g.spend_date
where g.app_id = 'com.game' and g.spend_date >= today() - 30
order by g.spend_date, v.app_version
```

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

Data-quality tests (orphan `attempt_end`, retention out of range, missing `server_ts`, missing exchange rate, an encounter with more than half of its first attempts excluded by `pacing_exclude`) are warnings: they are reported without stopping the refresh.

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
