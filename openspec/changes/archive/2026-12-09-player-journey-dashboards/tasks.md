# Tasks

## 1. Journey funnels (dashboard 1)

- [x] 1.1 Add the `journey_steps` seed: one row per step condition, with `eq` and `gte` operators, and lookup in `properties` then in `properties.context`. Verify: the `journey_steps_valid` test passes on the seed and rejects a funnel with an unknown operator or a gap in step indexes, on both engines.
- [x] 1.2 Add the `journey_step_events`, `journey_progress` and `journey_funnel` models:
  - a closed, ordered chain by `seq` inside the first-open session, unrolled up to `journey_max_steps`;
  - follow-on steps in any order;
  - a row for every configured step, also when no install reached it.

  Verify with fixture cases for each situation: an out-of-order step, a step taken in a later session, an inferred install, follow-on steps, and median times. The expected values must match on DuckDB and ClickHouse.
- [x] 1.3 Add `journey_retention`: Dn retention by the furthest step reached. Verify: the fixture expects D1 by furthest step; values are empty until the day has ended.
- [x] 1.4 Add `docker/merge_journey.py`, which merges `ARIES_JOURNEY_CSV` / `ARIES_JOURNEY_FILE` by whole funnel and skips invalid funnels. Call it in `run.sh` before every refresh and in `setup`. Verify: `tools/test_merge_journey.py`, plus a scenario check in which a deployment's funnel is computed from the same events.

## 2. Encounter pacing and economy (dashboard 1)

- [x] 2.1 Add `game_config.encounter_key`, `stg_attempt_starts` and `encounter_pacing_daily`:
  - starts joined to ends by `attempt_id`;
  - unknown outcomes;
  - first-attempt clears;
  - median clear time and median completion at timeout.

  Verify: fixture expectations for both apps; a start without an end counts as unknown.
- [x] 2.2 Add `stg_currency_changes` and `economy_flows_daily`, with catalog names. Verify: fixture expectations for gold and gems.

## 3. Dashboard 1 in Lightdash

- [x] 3.1 Add metrics in `schema.yml`: the goal rate through `is_goal`-filtered sums, step conversion, and the clear, timeout and first-attempt rates, and spent / earned. Verify: `dbt parse`, and the MCP catalog is regenerated (`npm run lint -w mcp`).
- [x] 3.2 Add the dashboard *Opening loop and retention* and its six charts. It reuses *Cohort retention*. Verify: `tools/check_lightdash.py` (added to `ci.sh`) resolves every chart field against the models.
- [x] 3.3 Document everything:
  - the models and the seed format in `metrics/README.md`;
  - the scenario in `fixtures/README.md`;
  - `ARIES_JOURNEY_CSV` in the Railway variables;
  - the reference adopter's funnel (the adopter's `journey.csv` (in its own repository)) and its new gaps in the adopter's mapping document.
- [x] 3.4 Deployed to the reference adopter's environment (Railway project the production project, 9 December 2026):
  - `ARIES_JOURNEY_CSV`, `ARIES_GAME_CONFIG_CSV` and `ARIES_CAMPAIGN_CSV` are set on `metrics`, and the service was redeployed;
  - the first run merged all three and built 54 nodes with no errors (2 data-quality warnings);
  - the 12 new charts and 3 dashboards were uploaded, and each chart's query runs against production;
  - Aries is turned on in the game (the game's development branch, `services.json`) with the production collector and the registered app key.

  Still open:
  - a signed release build (no upload keystore on the build machine);
  - `dq_purchase_fx_available` reported a purchase without a USD rate: the seed only held the fixture's BRL rate. Fixed by task 4.4.
- [x] 3.5 the reference adopter (the game's development branch): the Aries translator adds `entry_type`, `resumed`, `equipped_count` and `campaign_id`/`campaign_week` to the attempt context. `attempt_stall` groups by `encounter_key`, so these keys do not split an encounter. Verify: the game's `tests/aries-telemetry.test.mjs` checks the context and conformance; a fixture install with different weapon counts keeps one stall context.
- [x] 3.6 Pacing segments and exclusions: `game_config.segment_key` splits `encounter_pacing_daily` (by equipped weapons), and `pacing_exclude` leaves out matching attempts (sweeps, resumed rounds) and counts them in `excluded_attempts`. `ARIES_GAME_CONFIG_CSV` passes a game's settings, and seeds are recreated on every refresh so new columns never break an existing deployment. Chart *Clear rate by equipped weapons*. Verify: fixture cases for segments and both exclusions, `tools/test_merge_game_config.py`, a scenario check that sets the stall threshold through the variable, and the full CI on a database from the previous version.

## 4. Dashboard 2: player value

- [x] 4.1 `cohort_revenue`: realized ad and purchase revenue per install through D1–D30 / original cohort size, empty until the day has ended; payer conversion (local and server-validated); ad revenue per daily active player in `revenue_daily`. Dashboard *Player value*. Verify: fixture expectations on both engines.
- [x] 4.2 Switch the payer-conversion view to server-validated purchases once the reference adopter sends `purchaseValidation: server` (the `payers_server` column is ready).
  Closed: the game's owner chose app-side purchase verification for the first version, so `local` revenue is the intended source. `payers_server` stays ready for a later switch.
- [ ] 4.3 Predicted D90 value, once enough mature cohorts exist to report its error against actuals.

- [x] 4.4 Exchange rates: the metrics job refreshes `exchange_rates` with the ECB reference rates before every run (plus `ARIES_EXCHANGE_RATES_CSV`), and purchases use the latest rate on or before their day. Verify: `tools/test_fetch_exchange_rates.py` offline, and a fixture purchase dated after its only rate.

## 5. Dashboard 3: ads and offers

- [x] 5.0 `ad_placement_funnel_daily`: accepted offers, impressions and verified rewards per placement, and the 60-second post-ad exit rate (exited / (exited + stayed); unknown follow-ups reported apart). Dashboard *Ads and offers*, with ad fatigue. Verify: fixture expectations for each follow-up outcome on both engines.
- [x] 5.1 Map MAX placements to the game's placements (catalog `kind` `placement`), so requests (`ad_offer`), impressions and verified rewards (`ad_reward`) can join per placement.
  Closed, not needed: the game passes its own placement to MAX, so offers, impressions and rewards already share placement names. Only banners report their ad unit id.
- [x] 5.2 Count rewards granted: either send `reward_claim` as `ad_reward` with a grant outcome (a spec change), or map `custom.reward_claim` by placement. Then reward delivery rate = granted / verified.
  Done: `game_config.ad_grant_event` and `ad_grant_success` name the game's grant event and success condition. `ad_placement_funnel_daily.rewards_granted` and the reward delivery rate (granted / verified) are in *Ads and offers*.
- [x] 5.4 Offer conversion (unique buyers / unique eligible viewers): needs `offer_shown` for real-money offers. The reference adopter shows them in the store panels and the VIP pass popup (`showOffer`), which emit no telemetry today. A new game event also reaches Firebase and ByteBrew (native allowlist), so it needs the owner's approval. `item_draw_offer` is a virtual-currency offer, not an `offer_shown`.
  Done: the reference adopter sends `offer_view` (store panels and the VIP pass popup), translated to the core `offer_shown`. `offer_conversion_daily` gives viewers, buyers within `offer_window_hours` (24), conversion and revenue per offer; chart *Offer conversion* in *Ads and offers*.

## 6. Dashboard 4: LiveOps and remote config

- [x] 6.1 Live events: the reference adopter already sends `campaign_shown`, `campaign_open` and `event_goal_complete` (as `custom.*`, with `campaign_id`). Still missing: a reward-claim event per campaign, and `experiment_exposure` from Remote Config activation.
  Closed: live-event goals are paid when the run is claimed, so a completed goal is a paid reward and claim rate does not apply. No A/B tests are planned, so `experiment_exposure` is not needed now.
- [x] 6.2 `campaign_funnel` (seed `campaign_steps`, `ARIES_CAMPAIGN_CSV`): reach (share of active players), entry, runs, goal completion and rewards paid per campaign; dashboard *Live events*. Claim rate and config adoption remain open: they need a reward-claim event and the active config version.

## 7. Dashboard 5: acquisition and creatives

- [x] 7.0 `acquisition_cohorts`: installs, D1/D7/D30 retention and D7/D30 revenue by source, network, campaign and creative; dashboard *Acquisition and creatives*, with the first-session goal rate by campaign. Verify: fixture expectations equal to `retention_by_attribution` and `cohort_revenue` on both engines.
- [x] 7.1 `journey_by_attribution`: first-session goal rate by source, network, campaign and creative, and the chart *First-session goal rate by campaign and creative*. Verify: the fixture expects the rate per creative; summed over attribution, the rows equal the funnel cohort.
- [x] 7.2 Ad spend ingestion (separate change): spend, ad impressions, CPI, IPM and D7/D30 ROAS by network, campaign, country and creative.
  Done with file ingestion, no ad network API: `ad_spend` seed (`ARIES_AD_SPEND_CSV`), `tools/convert_ad_spend.py` for Meta Ads Manager and Google Ads exports (English or Spanish), `acquisition_spend_daily` (spend, network CPI, IPM, attributed installs, ROAS D7/D30 where names match the attribution) and `acquisition_blended_daily` (all spend against all installs). Charts in *Acquisition and creatives*. Per-campaign ROAS depends on the install referrer carrying campaign names; check it once real installs arrive.
