# Spec Delta

## Purpose

Defines the canonical metrics computed from Aries events and the guarantees around them, so that every game using Aries gets the same definitions of retention, funnels, attempt performance, ad fatigue and revenue, with identical results on every supported engine and safe read-only access for visualization tools.

## ADDED Requirements

### Requirement: Canonical metric set
The metrics layer SHALL provide these v0.1 metrics: installs, daily active users, D1/D3/D7/D14/D30 retention, sessions per user per day, median session length, onboarding funnel conversion, attempts per user, attempt result distribution, attempt stall, ad impressions per user, ad fatigue, ad revenue, purchase revenue, ARPDAU, payer conversion and event loss rate.

#### Scenario: Metrics available after a refresh
- **WHEN** the metrics layer has processed a day of events for a game
- **THEN** every metric in the canonical set can be queried for that day

### Requirement: Calendar days in UTC
Every metric that groups by day SHALL use calendar days in UTC, based on `time.server_ts`.

#### Scenario: Event near midnight
- **WHEN** an event has `server_ts` at 23:59:30 UTC on 1 November and `client_ts` at 00:00:10 on 2 November
- **THEN** it counts towards 1 November

### Requirement: Install definition
An install SHALL be counted once per `install_id`, on the UTC day of its `session_start` event with `first_open` `true`. Installs with no such event SHALL be dated by their earliest event and flagged as `inferred`.

#### Scenario: Missing first-open event
- **WHEN** an install's first-open event was lost but later events exist
- **THEN** the install is dated by its earliest stored event and flagged as `inferred`

### Requirement: Retention definition
Dn retention for an install cohort SHALL be the share of installs from that UTC install day that have at least one `session_start` on exactly the n-th UTC day after the install day. A cohort whose n-th day has not ended SHALL report no value for Dn.

#### Scenario: D1 retention
- **WHEN** 1000 installs happen on 1 November and 380 of them start a session on 2 November
- **THEN** D1 retention for the 1 November cohort is 38.0%

#### Scenario: Incomplete cohort
- **WHEN** the current UTC day is 5 November
- **THEN** the 1 November cohort reports no D7 value

### Requirement: Session length definition
Session length SHALL be measured from `session_end.duration_ms`. Sessions whose `session_end` has `recovered` `true` SHALL be excluded from session length metrics and still counted in session counts.

#### Scenario: Recovered session
- **WHEN** a session's `session_end` was recovered after the app was killed
- **THEN** the session counts towards sessions per user but not towards median session length

### Requirement: Onboarding funnel definition
For each `funnel_id`, the onboarding funnel SHALL report, per `step_index`, the share of installs that reached that step with `status` `complete` or `skip`, relative to the installs in the same cohort.

#### Scenario: Drop-off step
- **WHEN** 100% of a cohort reach step 2 and 52% reach step 3
- **THEN** the funnel reports 52% at step 3 and identifies step 2 to 3 as the largest drop

### Requirement: Attempt stall definition
An install SHALL be counted as stalled when its last N consecutive `attempt_end` events with the same `context` show no increase in `completion` or `score` over its previous best. N SHALL default to 5 and SHALL be configurable per game without changing events.

#### Scenario: Stalled player
- **WHEN** a player's last 5 timed rounds at the same level end with `completion` no higher than their earlier best
- **THEN** the player counts as stalled at that level

#### Scenario: Threshold changed
- **WHEN** a game configures N as 8
- **THEN** stall metrics, including historical ones, are recomputed with the new threshold on the next refresh

### Requirement: Ad fatigue definition
Ad fatigue SHALL report, for each value k of a player's daily rewarded or interstitial impression count, the share of players with at least k impressions that day who did not start a session on the following UTC day.

#### Scenario: Saturation after the fourth ad
- **WHEN** next-day churn is 2-4% for players with 1 to 3 impressions and 11% for players with at least 4
- **THEN** the ad fatigue metric shows a jump at k = 4

### Requirement: Revenue definitions
Ad revenue SHALL sum `ad_impression.revenue`. Purchase revenue SHALL sum `purchase` prices converted to USD with the daily exchange rate of the purchase's UTC day, counting `validation` `server` and `local` and excluding `none`. Every revenue metric SHALL also be available restricted to `validation` `server`.

#### Scenario: Unvalidated purchase
- **WHEN** a purchase has `validation` `none`
- **THEN** it is excluded from purchase revenue, ARPDAU and payer conversion

#### Scenario: Strict revenue view
- **WHEN** a designer selects server-validated revenue only
- **THEN** purchases with `validation` `local` are excluded

### Requirement: Event loss rate
The metrics layer SHALL report event loss rate per day and app version as the share of missing `seq` values among the sequence numbers expected for each install.

#### Scenario: Gaps in sequence
- **WHEN** an install's stored events for a day have `seq` from 100 to 199 with 3 values missing
- **THEN** that install contributes a loss of 3 out of 100 expected events

### Requirement: Engine-independent results
Every canonical metric SHALL produce identical results on ClickHouse and DuckDB for the same input events, within a relative tolerance of 1e-9 for non-integer values. A shared fixture of events SHALL be used to check this.

#### Scenario: Cross-engine check
- **WHEN** the metrics are computed from the shared fixture on ClickHouse and on DuckDB
- **THEN** every metric value matches between the two engines

### Requirement: Data quality checks
Each refresh SHALL run data quality checks and report failures without stopping the refresh. At minimum: every `attempt_end` has a matching `attempt_start`, retention values are between 0 and 1, and no stored event lacks `server_ts`.

#### Scenario: Orphan attempt end
- **WHEN** an `attempt_end` has no matching `attempt_start`
- **THEN** the refresh completes and reports the orphan in the data quality results

### Requirement: Catalogs of display names
Each game MAY provide catalog files that map `item_id`, `currency_id`, `placement`, `product_id` and `offer_id` values to display names. Metrics SHALL show the display name when a mapping exists and the raw code otherwise. Renaming an entry SHALL NOT split historical data.

#### Scenario: Item renamed
- **WHEN** the catalog changes `gun_t4` from "Shotgun T4" to "Heavy Shotgun"
- **THEN** all historical and new data for `gun_t4` appears under "Heavy Shotgun"

#### Scenario: Code without mapping
- **WHEN** a placement has no catalog entry
- **THEN** metrics show its raw code

### Requirement: Documented metrics
Every canonical metric SHALL have a human-readable description and formula, available to visualization tools alongside the metric itself.

#### Scenario: Designer checks a definition
- **WHEN** a designer views D1 retention in the visualization tool
- **THEN** its description and formula are shown next to it

### Requirement: Read-only access for visualization
Visualization tools SHALL connect with credentials that can read metric tables and cannot modify or delete any data.

#### Scenario: Write attempt from a dashboard tool
- **WHEN** the visualization tool's connection attempts to insert, update or delete data
- **THEN** the storage engine refuses the operation

### Requirement: Freshness
Metrics SHALL be refreshed at least once per hour, and each metric table SHALL expose the time of its last successful refresh.

#### Scenario: Stale data indicator
- **WHEN** the last successful refresh was 3 hours ago
- **THEN** the visualization tool can show the 3-hour-old refresh time to its users
