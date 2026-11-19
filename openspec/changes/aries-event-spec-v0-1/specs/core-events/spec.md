# Spec Delta

## Purpose

Defines the genre-agnostic event primitives every game can emit, their required and optional properties, the canonical vocabulary they share (session, attempt, run, prestige, currency, item), and the optional `tech` module, so that metrics and models built on Aries work across genres.

## ADDED Requirements

### Requirement: Core primitive set
Version 0.1 SHALL define exactly 8 core primitives and their event names: session (`session_start`, `session_end`), attempt (`attempt_start`, `attempt_end`), economy (`currency_change`, `item_change`), ad (`ad_offer`, `ad_impression`, `ad_reward`), purchase (`offer_shown`, `purchase`), `experiment_exposure`, `milestone` and `onboarding_step`. Event-specific data SHALL be carried in `properties`.

#### Scenario: Recognised core event
- **WHEN** a receiver gets an event named `milestone`
- **THEN** it validates `properties` against the `milestone` definition

#### Scenario: Primitive not used by a game
- **WHEN** a sandbox game never emits `attempt_start` or `attempt_end`
- **THEN** its other events remain conforming

### Requirement: Primitives are genre-agnostic
A core primitive SHALL NOT require any property whose meaning exists only in one genre. Every core primitive SHALL be expressible by each reference genre: match-3/puzzle, idle, roguelike, multiplayer shooter/battle royale, RPG/gacha, racing and narrative/sandbox, or SHALL be explicitly optional for genres where it does not apply.

#### Scenario: Genre-specific concept
- **WHEN** a proposed required property only makes sense for merge games
- **THEN** it is rejected from the core and belongs in `context`, `custom.*` or a genre profile

### Requirement: Session start
A producer SHALL emit `session_start` when a new session begins. `properties.first_open` SHALL be `true` for the first session of an install and `false` otherwise; there is no separate install event.

#### Scenario: First launch after install
- **WHEN** a player opens the game for the first time
- **THEN** the producer emits `session_start` with `first_open` `true` and a new `session_id`

### Requirement: Session boundaries
A session SHALL end when the app has been in the background for longer than the inactivity timeout, which defaults to 30 minutes. A producer that uses a different timeout SHALL declare it in `properties.inactivity_timeout_s` of `session_start`.

#### Scenario: Short interruption
- **WHEN** a player switches to another app for 5 minutes and returns
- **THEN** the current session continues with the same `session_id`

#### Scenario: Long interruption
- **WHEN** a player returns after 45 minutes in the background with the default timeout
- **THEN** the producer emits `session_end` for the old session and `session_start` for a new one

### Requirement: Session end
`session_end` SHALL carry `properties.duration_ms` measuring foreground time only. If the app was killed before `session_end` could be emitted, the producer SHALL emit it on the next launch with `client_ts` set to the last recorded activity and `properties.recovered` `true`.

#### Scenario: App killed by the operating system
- **WHEN** Android kills the game in the background and the player opens it the next day
- **THEN** the producer first emits the missing `session_end` with `recovered` `true`, then a new `session_start`

### Requirement: Attempt lifecycle
An attempt is one bounded unit of play with a start and an end, such as a level, match, race, battle or timed round. `attempt_start` SHALL create a new `attempt_id`. Every `attempt_start` SHALL be followed by exactly one `attempt_end` with the same `attempt_id`.

#### Scenario: Attempt interrupted by app kill
- **WHEN** the app is killed during an attempt
- **THEN** on the next launch the producer emits `attempt_end` for it with `result` `interrupted`

#### Scenario: Context of the attempt
- **WHEN** a game starts level 4-3 in ranked mode
- **THEN** `attempt_start` carries the level and mode in `properties.context`

### Requirement: Attempt result
`attempt_end` SHALL carry `properties.result`, one of `win`, `fail`, `quit`, `timeout`, `interrupted` or `other`, and `properties.duration_ms`. When `result` is `other`, `properties.result_detail` SHALL name the game's own outcome.

#### Scenario: Match-3 level failed
- **WHEN** a player runs out of moves in a match-3 level
- **THEN** the producer emits `attempt_end` with `result` `fail`

#### Scenario: Timed idle round
- **WHEN** an idle game's round ends because its timer expires
- **THEN** the producer emits `attempt_end` with `result` `timeout`

#### Scenario: Roguelike run abandoned
- **WHEN** a player abandons a roguelike run from the pause menu
- **THEN** the producer emits `attempt_end` with `result` `quit`

### Requirement: Attempt performance
`attempt_end` MAY carry `properties.completion`, `properties.score` and `properties.rank` with `properties.rank_total`. When present, `completion` SHALL be a number from 0 to 1 for the fraction of the attempt's objective achieved, `score` SHALL be a number, and `rank` and `rank_total` SHALL be integers where 1 is best.

#### Scenario: Battle royale placement
- **WHEN** a player finishes 7th of 100 in a battle royale match
- **THEN** `attempt_end` carries `rank` 7 and `rank_total` 100

#### Scenario: Out-of-range completion
- **WHEN** an `attempt_end` carries `completion` 1.4
- **THEN** the receiver rejects the event as non-conforming

### Requirement: Runs and prestige
A run is everything a player does between two prestige resets. When a game has prestige, `identity.run_id` SHALL change when a prestige completes, and the producer SHALL emit `milestone` with `milestone_type` `prestige` before any event of the new run.

#### Scenario: Prestige reset
- **WHEN** a player triggers a prestige reset
- **THEN** a `milestone` event with `milestone_type` `prestige` is emitted, and all later events carry a new `run_id` and an incremented `state.run_number`

### Requirement: Currency changes
`currency_change` SHALL be emitted when a fungible balance changes. It SHALL carry `currency_id`, `direction` (`gain` or `spend`), a positive `amount`, `balance_after` and `reason`. Currencies include soft and hard currency, lives, energy and any other fungible resource.

#### Scenario: Gold spent on an upgrade
- **WHEN** a player spends 500 gold on a power upgrade, leaving 1200
- **THEN** the producer emits `currency_change` with `direction` `spend`, `amount` 500, `balance_after` 1200 and a `reason` naming the upgrade

#### Scenario: Negative amount
- **WHEN** a `currency_change` carries `amount` -500
- **THEN** the receiver rejects the event as non-conforming

### Requirement: Item changes
`item_change` SHALL be emitted when a discrete item is gained or consumed. It SHALL carry `item_id`, `item_type`, `direction` (`gain` or `consume`), `quantity` and `reason`. Changes produced by one player action SHALL share a `transaction_id`.

#### Scenario: Merge of two weapons
- **WHEN** a player merges two tier-3 guns into one tier-4 gun
- **THEN** the producer emits two `consume` changes and one `gain` change, all sharing one `transaction_id`

#### Scenario: Cosmetic skin
- **WHEN** a shooter player unlocks a skin
- **THEN** the producer emits `item_change` with `direction` `gain` and an `item_type` naming the skin category

### Requirement: Ad offers
`ad_offer` SHALL be emitted when the player is shown an opt-in prompt for an ad, such as a rewarded video. It SHALL carry `placement`, `format` and `accepted` (boolean).

#### Scenario: Player declines a rewarded ad
- **WHEN** a player dismisses a "watch an ad to double your reward" prompt
- **THEN** the producer emits `ad_offer` with `accepted` `false`

### Requirement: Ad impressions
`ad_impression` SHALL be emitted when an ad is displayed. It SHALL carry `format` (`rewarded`, `interstitial`, `banner`, `native`, `app_open` or `other`), `placement` and `network`, and SHALL carry `revenue`, `revenue_currency` and `revenue_precision` (`exact`, `estimated`, `publisher_defined` or `unknown`) when the mediation layer reports them.

#### Scenario: Impression-level revenue available
- **WHEN** the mediation SDK reports 0.012 USD estimated revenue for a rewarded impression
- **THEN** `ad_impression` carries `revenue` 0.012, `revenue_currency` `USD` and `revenue_precision` `estimated`

#### Scenario: Revenue not reported
- **WHEN** the mediation layer gives no revenue for an impression
- **THEN** `ad_impression` omits the revenue fields and remains conforming

### Requirement: Ad rewards
`ad_reward` SHALL be emitted when a reward is granted for an ad. It SHALL carry `placement` and `verification` (`server` when confirmed by a server-to-server callback, otherwise `client`).

#### Scenario: Reward verified by callback
- **WHEN** the game server receives the ad network's server-to-server callback and grants the reward
- **THEN** `ad_reward` carries `verification` `server`

### Requirement: Store offers
`offer_shown` SHALL be emitted when a paid offer is displayed to the player. It SHALL carry `offer_id`, `product_ids` and `trigger` (`player`, when the player opened the store, or `system`, when the game surfaced the offer).

#### Scenario: Offer surfaced by the game
- **WHEN** the game shows a flash bundle after a failed attempt
- **THEN** `offer_shown` carries `trigger` `system`

### Requirement: Purchases
`purchase` SHALL be emitted when a real-money purchase completes. It SHALL carry `product_id`, `product_type` (`consumable`, `non_consumable` or `subscription`), `price_micros` (integer), `currency` (ISO 4217), `transaction_ref` (an opaque store transaction reference) and `validation` (`server`, `local` or `none`).

#### Scenario: Server-validated purchase
- **WHEN** a 4.99 USD purchase is verified by the studio's server with the store
- **THEN** `purchase` carries `price_micros` 4990000, `currency` `USD` and `validation` `server`

#### Scenario: Duplicate transaction
- **WHEN** a receiver gets two `purchase` events with the same `transaction_ref` for one app
- **THEN** it counts the revenue once

### Requirement: Experiment exposure
`experiment_exposure` SHALL be emitted the first time in a session that a player is exposed to a variant of an experiment or remote-config test. It SHALL carry `experiment_id`, `variant_id` and `source` naming the system that assigned the variant.

#### Scenario: Remote config test
- **WHEN** a player first sees a battle pass priced by a remote-config variant
- **THEN** the producer emits `experiment_exposure` with that experiment's id and variant before or with the first affected event

### Requirement: Milestones
`milestone` SHALL be emitted when a player makes permanent progress. It SHALL carry `milestone_type` (`player_level`, `content_unlock`, `chapter_complete`, `prestige` or `other`) and `value` (integer or string), and MAY carry `name`.

#### Scenario: Player level up
- **WHEN** a player reaches level 10
- **THEN** the producer emits `milestone` with `milestone_type` `player_level` and `value` 10

### Requirement: Onboarding steps
`onboarding_step` SHALL be emitted when a player completes or skips a step of a first-time experience. It SHALL carry `funnel_id`, `step_index` (integer, starting at 1), `step_name` and `status` (`complete` or `skip`).

#### Scenario: Tutorial drop-off analysis
- **WHEN** many installs have `onboarding_step` up to `step_index` 3 and none at 4
- **THEN** the metrics layer can identify step 3 as the drop-off point without game-specific logic

### Requirement: Events are facts
Core events SHALL describe what happened, not interpretations of it. Derived concepts such as stall, difficulty wall, ad saturation or churn risk SHALL NOT be core events or core properties; they belong to the metrics layer.

#### Scenario: Proposed stall event
- **WHEN** a contributor proposes a core `player_stalled` event
- **THEN** it is rejected, because stall is derivable from `attempt_end` history

### Requirement: Optional tech module
Version 0.1 SHALL define an optional `tech` module with `tech.load` (carrying `phase` and `duration_ms`) and `tech.performance` (carrying a sampling window with frame-rate percentiles and optional memory). Games MAY omit the module entirely and remain conforming.

#### Scenario: WebView cold start
- **WHEN** an HTML5 game finishes loading its assets inside a WebView
- **THEN** it can emit `tech.load` with `phase` `assets` and the elapsed `duration_ms`

#### Scenario: Module not implemented
- **WHEN** a game never emits `tech.*` events
- **THEN** it remains fully conforming
