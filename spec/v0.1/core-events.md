# Aries v0.1: Core events

> Draft. Normative source: [`core-events` requirements](../../openspec/changes/aries-event-spec-v0-1/specs/core-events/spec.md). Machine-readable form: [`schema/events/`](schema/events/).

Version 0.1 defines 9 genre-agnostic primitives and an optional `tech` module. Every event carries the [envelope](envelope.md); this document describes the contents of its `properties` object. Terms are defined in the [glossary](glossary.md).

| Primitive | Events |
|---|---|
| [Session](#session) | `session_start`, `session_pause`, `session_end` |
| [Attempt](#attempt) | `attempt_start`, `attempt_end` |
| [Economy](#economy) | `currency_change`, `item_change` |
| [Ad](#ad) | `ad_offer`, `ad_impression`, `ad_reward` |
| [Purchase](#purchase) | `offer_shown`, `purchase` |
| [Experiment exposure](#experiment-exposure) | `experiment_exposure` |
| [Milestone](#milestone) | `milestone` |
| [Onboarding step](#onboarding-step) | `onboarding_step` |
| [Acquisition](#acquisition) | `install_attribution` |
| [Tech module](#tech-module-optional) (optional) | `tech.load`, `tech.performance` |

General rules:
- Every core event MAY carry `properties.context`, a small flat object of game-defined attributes (see [extensibility.md](extensibility.md#context)). It is omitted from the tables below.
- `properties` of core events SHALL NOT contain any key not listed here.
- Where an enumeration includes `other`, the matching `*_detail` string property is required with it.
- A game that does not use a primitive (for example a sandbox game with no attempts) simply never emits its events.
- Events record facts. Derived concepts such as stall, difficulty wall, ad saturation or churn risk are never events; they belong to the metrics layer.

## Session

A session is a period of foreground use. It ends when the app has been in the background longer than the inactivity timeout, which defaults to **30 minutes**.

### `session_start`

| Property | Type | Required | Description |
|---|---|---|---|
| `first_open` | boolean | yes | `true` only for the first session of an install. There is no separate install event. |
| `inactivity_timeout_s` | integer ≥ 1 | no | Declares a non-default inactivity timeout in seconds. |

### `session_pause`

Emitted every time the app goes from the foreground to the background, before the operating system can kill it. It is not the end of the session: a player who returns within the inactivity timeout continues the same session, which can have several pauses. Consent-exempt.

| Property | Type | Required | Description |
|---|---|---|---|
| `duration_ms` | integer ≥ 0 | yes | Foreground time of the session so far, not since the previous pause. |

- A producer emits one `session_pause` per move to the background, even when the platform signals it more than once.
- It SHOULD try to deliver the event at once, ahead of older queued events when the delivery is limited in size (such as a browser beacon): it may be the last chance to send anything.
- `session_end` is emitted as before, whether or not a pause came first.
- A metrics layer takes a session's length from `session_end`. Without one, it takes the largest `duration_ms` of the session's pauses. It never adds them up, and never reads a pause as the player leaving.

### `session_end`

| Property | Type | Required | Description |
|---|---|---|---|
| `duration_ms` | integer ≥ 0 | yes | Foreground time only. |
| `recovered` | boolean | no | `true` when emitted on the next launch because the app was killed before it could be sent. `client_ts` is then the last recorded activity. |

## Attempt

An attempt is one bounded unit of play with a start and an end: a level, match, race, battle or timed round. Both attempt events require `identity.attempt_id`. Every `attempt_start` is followed by exactly one `attempt_end` with the same `attempt_id`. If the app is killed mid-attempt, the producer emits the `attempt_end` on the next launch with `result` `interrupted`.

### `attempt_start`

Only `context` (for example the level or mode).

### `attempt_end`

| Property | Type | Required | Description |
|---|---|---|---|
| `result` | enum | yes | `win`, `fail`, `quit`, `timeout`, `interrupted`, `other` |
| `result_detail` | string | when `result` is `other` | The game's own outcome, such as `draw`. |
| `duration_ms` | integer ≥ 0 | yes | Length of the attempt. |
| `completion` | number, 0–1 | no | Fraction of the attempt's objective achieved. |
| `score` | number | no | The game's own score. |
| `rank` | integer ≥ 1 | with `rank_total` | Placement, where 1 is best. |
| `rank_total` | integer ≥ 1 | with `rank` | Number of participants. |

| Genre | Typical `attempt_end` |
|---|---|
| Match-3 / puzzle | `result` `win` or `fail` |
| Idle (timed round) | `result` `timeout`, with `completion` and `score` |
| Roguelike | `result` `win`, `fail` or `quit` for the whole run |
| Battle royale | `result` `win` or `fail`, with `rank` 7 and `rank_total` 100 |
| RPG / gacha | `result` `win`, `fail` or `quit` for a battle |
| Racing | `rank` and `score` (lap time) |
| Narrative / sandbox | Usually not used |

## Runs and prestige

A run is everything a player does between two prestige resets. When a game has prestige, it emits `milestone` with `milestone_type` `prestige` before any event of the new run; from then on, events carry a new `identity.run_id` and an incremented `state.run_number`.

## Economy

### `currency_change`

Emitted when a fungible balance changes: soft or hard currency, lives, energy or any other fungible resource.

| Property | Type | Required | Description |
|---|---|---|---|
| `currency_id` | string | yes | Code of the currency, such as `gold`. |
| `direction` | enum | yes | `gain`, `spend` |
| `amount` | number > 0 | yes | Always positive; `direction` gives the sign. |
| `balance_after` | number | yes | Balance after the change. |
| `reason` | string | yes | What caused the change, such as `upgrade_power`. |
| `transaction_id` | string | no | Shared by all changes produced by one player action. |

### `item_change`

Emitted when a discrete item is gained or consumed: weapons, skins, cards, boosters.

| Property | Type | Required | Description |
|---|---|---|---|
| `item_id` | string | yes | Code of the item, such as `gun_t4`. |
| `item_type` | string | yes | Category, such as `weapon` or `skin`. |
| `direction` | enum | yes | `gain`, `consume` |
| `quantity` | integer ≥ 1 | yes | |
| `reason` | string | yes | Such as `merge`, `drop` or `purchase`. |
| `transaction_id` | string | no | Required in practice when one action produces several changes. |

Example: merging two tier-3 guns into one tier-4 gun produces two `consume` changes and one `gain` change sharing one `transaction_id`.

## Ad

Shared enumeration `format`: `rewarded`, `interstitial`, `banner`, `native`, `app_open`, `other` (then `format_detail`).

### `ad_offer`

Emitted when the player is shown an opt-in prompt for an ad, such as "watch an ad to double your reward".

| Property | Type | Required | Description |
|---|---|---|---|
| `placement` | string | yes | Where in the game the offer appears. |
| `format` | enum | yes | See above. |
| `accepted` | boolean | yes | Whether the player accepted. |

### `ad_impression`

Emitted when an ad is displayed.

| Property | Type | Required | Description |
|---|---|---|---|
| `format` | enum | yes | See above. |
| `placement` | string | yes | |
| `network` | string | yes | The ad network that served the ad. |
| `revenue` | number ≥ 0 | when reported | Impression revenue reported by the mediation layer. |
| `revenue_currency` | string | with `revenue` | ISO 4217 code, such as `USD`. |
| `revenue_precision` | enum | with `revenue` | `exact`, `estimated`, `publisher_defined`, `unknown` |

### `ad_reward`

Emitted when a reward is granted for an ad.

| Property | Type | Required | Description |
|---|---|---|---|
| `placement` | string | yes | |
| `verification` | enum | yes | `server` when confirmed by a server-to-server callback, otherwise `client`. |

## Purchase

### `offer_shown`

Emitted when a paid offer is displayed.

| Property | Type | Required | Description |
|---|---|---|---|
| `offer_id` | string | yes | |
| `product_ids` | array of strings, ≥ 1 | yes | Store products in the offer. |
| `trigger` | enum | yes | `player` (the player opened the store) or `system` (the game surfaced the offer). |

### `purchase`

Emitted when a real-money purchase completes. Consent-exempt.

| Property | Type | Required | Description |
|---|---|---|---|
| `product_id` | string | yes | Store product identifier. |
| `product_type` | enum | yes | `consumable`, `non_consumable`, `subscription` |
| `price_micros` | integer ≥ 0 | yes | Price in millionths of the currency unit: 4.99 is `4990000`. |
| `currency` | string | yes | ISO 4217 code. |
| `transaction_ref` | string | yes | Opaque store transaction reference. Receivers count revenue once per `transaction_ref` and app. |
| `validation` | enum | yes | `server`, `local`, `none` |

## Experiment exposure

### `experiment_exposure`

Emitted the first time in a session that a player is exposed to a variant of an experiment or remote-config test, before or with the first affected event.

| Property | Type | Required | Description |
|---|---|---|---|
| `experiment_id` | string | yes | |
| `variant_id` | string | yes | |
| `source` | string | yes | The system that assigned the variant, such as `firebase_remote_config`. |

## Milestone

### `milestone`

Emitted when a player makes permanent progress.

| Property | Type | Required | Description |
|---|---|---|---|
| `milestone_type` | enum | yes | `player_level`, `content_unlock`, `chapter_complete`, `prestige`, `other` |
| `milestone_type_detail` | string | when `other` | |
| `value` | integer or string | yes | Such as level `10` or chapter `"forest"`. |
| `name` | string | no | Human-readable label. |

## Onboarding step

### `onboarding_step`

Emitted when a player completes or skips a step of a first-time experience.

| Property | Type | Required | Description |
|---|---|---|---|
| `funnel_id` | string | yes | Identifies the funnel, such as `tutorial`. |
| `step_index` | integer ≥ 1 | yes | Position in the funnel. |
| `step_name` | string | yes | |
| `status` | enum | yes | `complete`, `skip` |

## Acquisition

Where an install came from. Aries records what an attribution provider reports and leaves matching ad touches to installs, attribution windows and postbacks to ad networks to the store or to an MMP. The metrics layer picks one attribution per install (see the metrics layer's install attribution definition).

### `install_attribution`

Sent **at most once per `source` and `provider`** for an install, as soon as the data is available and consent allows it, which may be later than the first session. A producer keeps attribution obtained without analytics consent and sends it once consent is granted. An install can have several: for example one from the Play referrer and one from an MMP.

| Property | Type | Required | Description |
|---|---|---|---|
| `source` | enum | yes | `play_referrer`, `mmp`, `organic`, `other` |
| `source_detail` | string | when `source` is `other` | Such as `landing_page_utm`. |
| `provider` | string | when `source` is `mmp` | The MMP, such as `appsflyer`, `adjust`, `singular`, `branch`. |
| `network` | string | no | The ad network or traffic source. |
| `campaign`, `campaign_id` | string | no | |
| `adgroup`, `adgroup_id` | string | no | Ad set or ad group. |
| `creative`, `creative_id` | string | no | The ad. |
| `medium` | string | no | Such as `cpc` or `cpi`. |
| `touch_type` | enum | no | `click`, `view`, `unknown` |
| `touch_ts` | integer (Unix ms) | no | Time of the attributed click or view. |
| `install_begin_ts` | integer (Unix ms) | no | Time the store install began. |
| `referrer` | string, ≤ 2048 chars | no | The provider's raw payload. **Only with ad consent and a `general` audience**; receivers remove it otherwise. |
| `click_id` | string | no | A click identifier such as `gclid`. **Only with ad consent and a `general` audience**; receivers remove it otherwise. |

`install_attribution` is not consent-exempt. Values are stored as the provider sends them, with no case or spelling normalization. The one exception is a payload that only the receiver can read (the Meta Install Referrer, below).

**Organic.** Use `source` `organic` only when the provider says the install was organic:
- the Play referrer reads `utm_medium=organic` (usually `utm_source=google-play&utm_medium=organic`);
- AppsFlyer reports `af_status` `Organic`;
- Adjust reports the network `Organic`.

When attribution could not be obtained (the referrer service is unavailable, or the referrer is empty), send nothing: the install is then counted as `unknown`, never as organic.

**Mapping.** The same fields for every provider, so a metric never depends on which MMP a studio uses:

| Aries | Play Install Referrer | Meta Install Referrer (decrypted) | AppsFlyer conversion data | Adjust attribution |
|---|---|---|---|---|
| `network` | `utm_source` | `utm_source` (`apps.facebook.com`, `apps.instagram.com`) | `media_source` | `network` |
| `campaign` | `utm_campaign` | `campaign_group_name` | `campaign` | `campaign` |
| `campaign_id` | — | `campaign_group_id` | `campaign_id` | — |
| `adgroup` | `utm_term` | `campaign_name` (the ad set) | `adset` | `adgroup` |
| `adgroup_id` | — | `campaign_id` (the ad set) | `adset_id` | — |
| `creative` | `utm_content` | `adgroup_name` (the ad) | `ad` | `creative` |
| `creative_id` | — | `adgroup_id` (the ad) | `ad_id` | — |
| `medium` | `utm_medium` | — | — | — |
| `touch_ts` | `referrer_click_timestamp_seconds` × 1000 | as Play | `click_time` | `click_time` |
| `install_begin_ts` | `install_begin_timestamp_seconds` × 1000 | as Play | `install_time` | `install_begin_time` |
| `click_id` | `gclid` | — | — | — |
| `referrer` | the whole referrer string | the whole referrer string | the conversion data as JSON | the attribution as JSON |

**Meta Install Referrer.** For installs from Meta ads, the Play referrer reads `utm_source=apps.facebook.com` (or `apps.instagram.com`) and `utm_campaign=fb4a`. The campaign, ad set and ad are encrypted (AES-256-GCM) in `utm_content`, a JSON object whose `source` holds `data` and `nonce`. The key is the app's *Install Referrer Decryption Key* in Meta's App Dashboard, so it never ships with the game:
- A producer sends the referrer as usual. It does not report the encrypted `utm_content` as `creative`, and it MAY shorten a referrer over 2048 characters to its `utm_*` parameters.
- A receiver that holds the app's key MAY decrypt it on ingest, before the ad consent rule removes `referrer`. It then sets `campaign`, `campaign_id`, `adgroup`, `adgroup_id`, `creative` and `creative_id` from the decrypted payload, as in the table above. The payload uses Meta's legacy object names: the campaign group is the campaign, the campaign is the ad set, and the adgroup is the ad. The payload also has an `ad_id`, which is not the ad's id in Meta's Marketing API: do not use it.
- The receiver keeps nothing else from the payload and leaves `network` and `source` as sent. When the payload does not decrypt, it stores the event unchanged.

`touch_type` is `click` for a Play referrer with a click timestamp, and comes from AppsFlyer's `af_click_lookback` or `af_viewthrough_lookback` (or Adjust's click and impression times) otherwise.

## Tech module (optional)

Games MAY omit the whole module and remain conforming.

### `tech.load`

| Property | Type | Required | Description |
|---|---|---|---|
| `phase` | string | yes | What was loaded, such as `boot`, `assets` or `level`. |
| `duration_ms` | integer ≥ 0 | yes | |

`tech.load` is not consent-exempt. A load that finishes while analytics consent is refused is not sent. A game that shows its consent prompt after it is ready MAY send a custom event once the player grants consent, such as `custom.ready_after_consent`; a metrics layer can count it as an alternative way to reach the same journey step (see "Late consent" in `metrics/README.md`).

### `tech.performance`

| Property | Type | Required | Description |
|---|---|---|---|
| `window_ms` | integer ≥ 1 | yes | Length of the sampling window. |
| `fps_p50` | number ≥ 0 | yes | Median frame rate in the window. |
| `fps_p5` | number ≥ 0 | yes | 5th-percentile frame rate (the slowest frames). |
| `memory_mb` | number ≥ 0 | no | Memory in use at the end of the window. |
