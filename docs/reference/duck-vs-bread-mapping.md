# Duck vs Bread: mapping to Aries v0.1

How the first reference adopter, Duck vs Bread (an HTML5 idle/merge shooter packaged with Capacitor for Android), produces Aries events. It runs in **shadow mode**: every event still goes to Firebase and ByteBrew first, and the same event, with the same consent, is translated to Aries.

- **Game code** (repository `67Bits/GZ-10-26`, branch `pixijs-migration`, where `aries-shadow` was merged):
  - `src/platform/aries-telemetry.js` is the translator and installer.
  - `src/platform/game-event-schema.js` is the game's own event vocabulary.
  - `docs/aries-integration.md` is the developer guide.
  - `docs/aries-catalog.csv` holds the display names.
- **Aries side:** the [TypeScript SDK](../../sdk/typescript/) and the [Capacitor bridge](../../bridge/capacitor/), both vendored in the game.

This page describes the implementation as built. Each row names the source of every required field.

## Envelope

| Field | Source |
|---|---|
| `app.app_id` | `com.sixtysevenbits.duckvsbread` (`services.json` `aries.appId`, default) |
| `app.app_version` | `services.json` `aries.appVersion`, set by the build |
| `app.store` | `google_play` |
| `device.platform`, `device.runtime` | Detected by the SDK: `android`, `webview` |
| `identity.install_id`, `seq`, session | SDK, persisted by the bridge in SharedPreferences. They are migrated once from WebView `localStorage`, so installs that started before the bridge keep their identity. |
| `identity.run_id`, `state.run_number` | SDK prestige tracking. It starts at the save's rebirth count + 1 (`attachGame` reads `meta.state.rebirths`). |
| `identity.attempt_id` | SDK, between `attempt_start` and `attempt_end` |
| `privacy.audience` | `services.json` `aries.audience`, default `general` |
| `privacy.consent.analytics` | The game's own analytics consent, the same as Firebase's. The tee sink reads it from the native telemetry sink and follows its changes. |
| `privacy.consent.ads` | Always `false`: the game never declares ad consent to Aries. As a result, `device.ad_id`, the raw install referrer and `gclid` are never sent. |
| `state.spend_tier` | SDK, from validated purchases (USD, or `usdValue`) |
| `time.client_ts` | SDK clock. `server_ts` is set by the collector. |

## Game moments

| Game moment | Game event(s) | Aries event | Required fields and their source |
|---|---|---|---|
| App opened, backgrounded, killed | — | `session_start`, `session_end` | SDK, driven by Android `onResume`/`onPause` through the bridge. `first_open` comes from whether an `install_id` existed; `duration_ms` is foreground time. A killed session is recovered on the next launch (`recovered: true`). |
| Boot finished | `game_ready` | `tech.load` | `phase: boot`, `duration_ms` = `load_ms` |
| Tutorial step completed | `tutorial_step` with `step_phase: exited` | `onboarding_step` | `funnel_id: tutorial`, `step_index` = `step_index + 1`, `step_name` = `step_id`, `status: complete` |
| Timed round starts | `level_start` | `attempt_start` | `context`: `level`, `mode`, `stage`, `area`, `attempt`, `entry_type` (`normal` or `sweep`), `resumed`, `equipped_count` (read from the save when the round starts), and `campaign_id`/`campaign_week` during a live event |
| Timed round ends | `level_end` | `attempt_end` | `result` from `outcome`: `success`→`win`, `timeout`→`timeout`, `failure`→`fail`, `switch`/`return`/`quit`→`quit`, anything else→`other` + `result_detail`. `duration_ms` from `active_seconds` (or measured by the SDK). `completion` from `progress_pct` / 100. `score` from `kills`. `context` repeats the start's encounter fields; `resumed` and `equipped_count` are the values at the start. |
| Money or Diamonds earned or spent (run upgrades, rewards, draws) | `earn_virtual_currency`, `spend_virtual_currency` (aggregated by the game per currency, source and direction) | `currency_change` | `currency_id` = `virtual_currency_name` (`gold`, `gems`, `rebirth`, `petCoins`, …). `direction`. `amount` = `value` or the scientific mantissa/exponent. `balance_after` from the attached wallet. `reason` = `source`. A change whose balance cannot be read is sent as `custom.<event>` instead. |
| Guns, pets or fish merged | `item_merge` (`merge_type: direct`) | `item_change` ×3 | Two `consume` (from, to) and one `gain`, with a shared `transaction_id`, `reason: merge`, `item_type` = `item_kind`. **`item_id` is `<kind>:<catalogId>`** (`guns:14`), because catalog ids overlap across kinds. `context.grade`, `context.slot`. |
| Rebirth (prestige) | `rebirth_complete` | `milestone` + `custom.rebirth_complete` | `milestone_type: prestige`, `value` = `rebirth_count`, `name: rebirth`. It closes the run, so the SDK starts a new `run_id`. The rewards go in the custom event. |
| Rewarded ad offered and accepted | `ad_request` for a rewarded format | `ad_offer` | `placement`, `format: rewarded`, `accepted: true`. The game only requests a rewarded ad after the player accepts. |
| Ad shown and paid (any format) | — (native) | `ad_impression` | `FirebaseTelemetry` passes each impression accepted by `AdRevenueGate` to `AriesMax.adRevenue(MaxAd)`, so Aries counts exactly what Firebase counts. `format` comes from the MAX label. `placement` is the MAX placement or the ad unit. `network`, `revenue` (USD), `revenue_currency: USD`, `revenue_precision`. |
| Rewarded ad reward granted | `ad_result` with `verified: 1` | `ad_reward` | `placement`, `verification: client` (there is no server-to-server callback) |
| Purchase completed | Billing host `purchase()` resolves `purchased` | `purchase` | The host wrap supplies `product_id`, `product_type` (from the product catalog), `price_micros` and `currency` (store product details), `transaction_ref` (`play:` + SHA-256 of the token), and `validation` (`local`, or `server` when `purchaseValidation: server`). |
| Install source | — (native) | `install_attribution` | The bridge reads the Play Install Referrer once per install. UTM parameters map to `network`, `campaign`, `adgroup` and `creative`. The source is `organic` only on `utm_medium=organic`; with no referrer, nothing is sent (`unknown`). |
| Anything else in the game's vocabulary | e.g. `item_draw`, `trip_claim`, `relic_draw`, `permanent_upgrade` | `custom.<game event name>` | The game's scalar parameters as properties |

Events the translator skips on purpose:
- Derived elsewhere: `game_background` and `game_foreground` (sessions), `ad_show` (impressions come from MAX), and `purchase_attempt` and `purchase_result` (the purchase comes from the billing host).
- Redundant with `tutorial_step`: `tutorial_begin`, `tutorial_complete`.
- Too noisy: `game_action`.

## Outside the core

| Data | Mechanism | Name |
|---|---|---|
| Round level, mode, stage, area, attempt number, sweep or normal play, resumed, equipped gunners, live event | `context` on attempt events | `level`, `mode`, `stage`, `area`, `attempt`, `entry_type`, `resumed`, `equipped_count`, `campaign_id`, `campaign_week` |
| Aggregation detail of a currency change | `context` on `currency_change` | `transactions`, `amount_mantissa`, `amount_exponent` |
| Grade and slot of a merged item | `context` on `item_change` | `grade`, `slot` |
| Rebirth rewards, draws, trips, relics, equipment, skins, vault | custom events | `custom.rebirth_complete`, `custom.item_draw`, `custom.trip_claim`, … (one per game event name) |

Every name follows the extensibility rules: lowercase `snake_case`, at most 64 characters, `context` flat with scalar values, at most 20 keys.

## Display names

`docs/aries-catalog.csv` in the game repository has 172 rows: 48 products, 10 currencies, 17 ad placements, and 97 guns, pets and fish. It is generated from the game's content modules, and a test fails if it goes stale. Deployments pass it to the metrics job as `ARIES_CATALOG_CSV` (see [metrics/README.md](../../metrics/README.md)).

## Journey funnel (opening loop)

The first-session funnel from the game's measurement contract (`design/analytics/player-journey.md`) is defined as data, in [`duck-vs-bread-journey.csv`](duck-vs-bread-journey.csv). The deployment passes it as `ARIES_JOURNEY_CSV` (see [metrics/README.md](../../metrics/README.md#journey-funnels)). Every step uses events the game already sends:

| # | Step | Aries event and conditions |
|---|---|---|
| 0 | first open | `session_start` with `first_open` (implicit) |
| 1 | game ready | `tech.load`, `phase` = `boot` |
| 2 | first Power upgrade | `custom.run_upgrade`, `upgrade_type` = `power` |
| 3 | Pick entry | `attempt_start`, context `mode` = `pick` |
| 4 | Pick clear | `attempt_end`, context `mode` = `pick`, `result` = `win` |
| 5 | Guns opened | `custom.screen_view`, `screen_name` = `guns` |
| 6 | first draw | `custom.item_draw`, `item_kind` = `guns` |
| 7 | second gunner equipped | `custom.item_equip`, `item_kind` = `guns`, `equipped_count` ≥ 2 |
| follow-on | first merge | `item_change`, `reason` = `merge`, `item_type` = `guns` |

The game's settings ([`duck-vs-bread-game-config.csv`](duck-vs-bread-game-config.csv), passed as `ARIES_GAME_CONFIG_CSV`):
- `encounter_key` is `level`: encounter pacing and stall detection group attempts by `adventure_3_2`, `pick_2_1` and so on. Other context keys (gunners, sweep, live event) do not split an encounter.
- `segment_key` is `equipped_count`: pacing is split by equipped gunners.
- `pacing_exclude` is `entry_type=sweep;resumed=true`: instant sweeps and resumed rounds are left out of pacing, as the game's measurement contract asks, and counted as excluded attempts.

Live events (Crystal Rush) arrive as `custom.campaign_shown`, `custom.campaign_open` and `custom.crystal_rush_goal_complete`, with `campaign_id`. Mine attempts during the event carry `campaign_id` and `campaign_week`. The steps in [`duck-vs-bread-campaign.csv`](duck-vs-bread-campaign.csv) (passed as `ARIES_CAMPAIGN_CSV`) turn them into `campaign_funnel`:
- shown;
- opened;
- Mine run started;
- Mine run completed;
- goal completed, with the Diamonds paid.

Not yet measurable: reward claims (no event), and eligibility (players who could see the event; reach uses active players instead).

## Known gaps

| Gap | Effect | Source when added |
|---|---|---|
| No `offer_shown` | Store and offer funnels cannot be measured | `screen_view` of store screens, and `item_draw_offer` already sent by `game-telemetry.js` |
| No `experiment_exposure` | Remote Config tests cannot be split | Firebase Remote Config activation (`src/platform/firebase-provider.js`, `src/content/reference-remote.js`) |
| No `tech.performance` | No FPS distribution | The render loop |
| `state.entitlements` not set | Ad revenue cannot be segmented by ad removal | `operations.has('remove_all_ads')` / `has('remove_forced_ads')` in the game's operations |
| `identity.user_id` not set | No cross-device identity | Not needed in shadow mode |
| Ad consent always `false` | No advertising identifier or raw referrer, even where allowed | The bridge's TCF consent (`attach(aries, { tcf: true })`), once the game's CMP asks for publisher purposes |
| Purchases validated locally | Revenue is `local`, not `server` | `purchaseValidation: "server"` once server verification is on |
