# Duck vs Bread: mapping to Aries v0.1

> Draft. Duck vs Bread is the first reference implementation of Aries: an idle merge auto-shooter with prestige, written in plain JavaScript with a custom WebGL renderer and Planck.js physics, packaged for Android with Capacitor 8 (WebView runtime).
>
> **Status:** written from the game's description, without access to its repository. Every row marked **to confirm** needs its data source checked in the game code before task 5.1 can be closed.

## Envelope

| Field | Value or source | Status |
|---|---|---|
| `app.app_id` | `com.sixtysevenbits.duckvsbread` (`capacitor.config.json`) | known |
| `app.app_version`, `app.build` | Android `versionName` and `versionCode`, through the Capacitor App plugin | to confirm |
| `app.store` | `google_play` | known |
| `device.platform`, `device.runtime` | `android`, `webview` | known |
| `identity.install_id`, `seq` | Aries Capacitor bridge (SharedPreferences) | new: bridge |
| `identity.user_id` | Firebase Auth UID | to confirm: is every player signed in, or only some? |
| `identity.run_id`, `state.run_number` | Doomsday counter in the game's persistent state | to confirm |
| `privacy.consent` | Google UMP consent status, through the existing plugin | to confirm: mapping of UMP purposes to `analytics` and `ads` |
| `privacy.audience` | `general`, unless the game is in Google Play Families | open question |
| `device.ad_id` | Advertising ID, only with ad consent | to confirm |
| `state.entitlements` | Owned one-time products: `remove_ads`, `remove_ads_forced`, `auto_upgrade`, `permanent_buff` | to confirm: exact product IDs |
| `state.spend_tier` | Cumulative validated spend kept by the SDK | new: SDK |

## Game moments

| Game moment | Aries events | Key properties | Source | Status |
|---|---|---|---|---|
| App opened, sent to background, killed | `session_start`, `session_end` | `first_open`, `duration_ms`, `recovered` | SDK lifecycle handling | new: SDK |
| First-time experience | `onboarding_step` | `funnel_id` `tutorial`, `step_index`, `step_name` | Tutorial code | to confirm: does a tutorial exist, and what are its steps? |
| Timed round starts and ends | `attempt_start`, `attempt_end` | `result` `timeout` (or `quit`, `interrupted`), `duration_ms`, `completion`, `score`; `context.stage` | Round and timer logic | to confirm: what counts as `completion` (share of bread destroyed?) and `score` (gold earned?) |
| Upgrade bought (Power, Speed, Money) | `currency_change` | `direction` `spend`, `reason` `upgrade_power` / `upgrade_speed` / `upgrade_money` | Upgrade buttons | to confirm |
| Gold earned in a round | `currency_change` | `direction` `gain`, `reason` `round_reward` | Economy code | to confirm: per round or per kill? (prefer one summary per round) |
| Guns merged | `item_change` ×3 | two `consume`, one `gain`, shared `transaction_id`, `reason` `merge` | Inventory merge code | to confirm |
| Offline earnings claimed | `currency_change` | `reason` `offline_reward`; `context.offline_minutes`, `context.multiplier` | `src/core/player-journey.js` | to confirm |
| Offline earnings doubled by an ad | `ad_offer`, `ad_impression`, `ad_reward` | `placement` such as `offline_double` | Offline reward UI | to confirm: placement names in MAX |
| Doomsday / Rebirth | `milestone` | `milestone_type` `prestige`, `value` (prestige count), `name` `doomsday` | Prestige code | to confirm |
| Any rewarded, interstitial or banner shown | `ad_impression` | `format`, `placement`, `network`, `revenue`, `revenue_currency`, `revenue_precision` | AppLovin MAX `onAdRevenuePaid`, through the bridge | new: bridge |
| Rewarded ad reward granted | `ad_reward` | `verification` `client` (no server-to-server callback yet) | Rewarded ad plugin | to confirm |
| Store or offer displayed | `offer_shown` | `offer_id`, `product_ids`, `trigger` | Store UI | to confirm |
| Purchase completed | `purchase` | `product_id`, `product_type`, `price_micros`, `currency`, `transaction_ref`, `validation` `local` | Google Play Billing listener, through the bridge | new: bridge |
| Diamonds granted by a pack | `currency_change` | `currency_id` `diamonds`, `reason` `purchase` | Purchase fulfillment code | to confirm |
| Remote Config value applied | `experiment_exposure` | `experiment_id`, `variant_id`, `source` `firebase_remote_config` | Remote Config activation | to confirm: which keys are experiments? |
| Asset loading | `tech.load` | `phase` `boot` / `assets` | `src/render/webgl-context.js` and asset loader | to confirm |
| Frame rate | `tech.performance` | `fps_p50`, `fps_p5` over 60-second windows | Render loop | to confirm |

## Outside the core

These Duck vs Bread data points do not belong in the core. They use `context` keys or `custom.*` events, following the [extensibility rules](../../spec/v0.1/extensibility.md).

| Data | Mechanism | Name |
|---|---|---|
| Stage number of a round | `context` on attempt events | `stage` |
| Offline time and multiplier | `context` on `currency_change` | `offline_minutes`, `multiplier` |
| Permanent upgrades chosen at Doomsday (recoil, pushback, enemy hold) | custom event | `custom.prestige_upgrades_chosen` |
| Hero dragged to a new position, combos | custom summary event, one per round | `custom.round_interaction_summary` (`drags`, `combos`, `active_ms`) |
| Physics summary of a round (shots, hits, knockbacks, shatters) | custom summary event, one per round | `custom.round_physics_summary` |
| Weapon tier after a merge | `context` on `item_change` | `tier` |

Per-shot or per-hit events are never sent: they would exceed any reasonable volume. Summaries are accumulated in memory and sent once per round.

## Known gaps

- **Purchase validation is local.** Purchases arrive with `validation` `local` until `verifyPlayPurchase` is enabled on the server. Revenue metrics can be restricted to server-validated purchases (see `metrics-layer`).
- **Ad rewards are client-verified.** There is no server-to-server callback from AppLovin MAX yet.
- **Children.** If the game is enrolled in Google Play Families, `privacy.audience` must be `child` and no advertising identifier is sent.
