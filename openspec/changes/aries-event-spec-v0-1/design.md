# Design

## Context

See `proposal.md` (Why) for motivation. The repository holds no code yet; this change produces specification documents only. The first reference implementation is Duck vs Bread, an idle merge auto-shooter written in plain JavaScript with a custom WebGL renderer, packaged for Android with Capacitor (WebView runtime). It already integrates AppLovin MAX (with impression-level revenue), Google Play Billing, Google UMP consent and Firebase. Those integrations were used to check that every core field can actually be filled by a real game; they do not shape the core.

## Goals / Non-Goals

**Goals:**
- A core small enough to adopt in a day and stable enough to build metrics and models on.
- Every core primitive works for 7 reference genres without genre-specific required fields.
- Privacy and data-loss detection are part of the contract, not left to implementations.
- The spec is implementable by any SDK, collector or storage engine.

**Non-Goals:**
- Choosing serialization beyond the logical event document (JSON Schema files come with the tasks; binary encodings are out of scope).
- Batching, compression, retry and authentication of the transport.
- Metric definitions. The spec only guarantees that the facts needed to compute them exist.

## Glossary

| Term | Definition |
|---|---|
| **Producer** | Anything that creates Aries events: an SDK or a game's own code. |
| **Receiver** | Anything that accepts Aries events: a collector or an ingestion pipeline. |
| **Session** | A period of foreground use, ended by 30 minutes in the background by default. |
| **Attempt** | One bounded unit of play with a start and an end: a level, match, race, battle or timed round. |
| **Run** | Everything a player does between two prestige resets. |
| **Prestige** | A voluntary reset that ends a run and grants permanent progress. |
| **Currency** | Any fungible balance: soft or hard currency, lives, energy. |
| **Item** | Any discrete owned object: weapon, skin, card, booster. |

## Decisions

### D1. Specification first, implementations second
The standard is the event contract. SDKs, collectors and dashboards are reference implementations of it.
- *Alternative considered:* build a complete analytics platform first and extract a schema later. Rejected because the schema would inherit one platform's assumptions, which is the problem the proposal describes.

### D2. Genre-agnostic core validated against a genre matrix
Each primitive is checked against match-3/puzzle, idle, roguelike, multiplayer shooter/battle royale, RPG/gacha, racing and narrative/sandbox. Anything that fails the check moves to `context`, `custom.*` or a future genre profile.

| Primitive | Match-3 | Idle | Roguelike | Shooter/BR | RPG/Gacha | Racing | Sandbox |
|---|---|---|---|---|---|---|---|
| session | yes | yes | yes | yes | yes | yes | yes |
| attempt | level | timed round | run | match | battle | race | optional |
| economy | yes | yes | yes | yes | yes | yes | yes |
| ad | yes | yes | yes | partial | yes | yes | partial |
| purchase | yes | yes | yes | yes | yes | yes | yes |
| experiment_exposure | yes | yes | yes | yes | yes | yes | yes |
| milestone | yes | yes | yes | yes | yes | yes | yes |
| onboarding_step | yes | yes | yes | yes | yes | yes | yes |

- *Alternative considered:* design around Duck vs Bread and generalize later. Rejected because generalizing a core afterwards means breaking changes for every adopter.

### D3. Events are facts; metrics are derived
Stall, difficulty walls, ad saturation and churn risk are computed by the metrics layer from facts such as `attempt_end` history.
- *Why:* SDKs stay simple, thresholds can change without app updates, and historical data can be recomputed with new definitions.
- *Alternative considered:* producer-side flags such as `player_stalled`. Rejected because every game would define them differently.

### D4. Attempt outcomes plus performance
`result` alone carries little information in genres where most attempts end the same way, such as timed idle rounds. `completion`, `score` and `rank` capture how well the attempt went, so one primitive covers wins and losses, timed rounds and placements.

### D5. UUIDv7 event identifiers and a per-install sequence
UUIDv7 is time-ordered and allows deduplication when a producer retries. `seq` lets a receiver count lost events per install. That matters most for WebView games, where the operating system can kill the app without warning. No mainstream vendor exposes event loss today.
- *Alternative considered:* random UUIDv4 with no sequence. Rejected because it gives deduplication but no way to detect loss.

### D6. Dual timestamps
The producer's clock is kept for ordering within a device. The receiver's clock is authoritative for time-based metrics. The receiver always overwrites `server_ts`.

### D7. Privacy as a mandatory envelope field
`audience` and consent travel with every event, so a receiver can enforce them even when a producer is buggy. `child` audience always removes advertising identifiers. Including `audience` in v0.1 avoids a breaking change later for studios in child-directed programmes.

### D8. Country derived by the receiver; no IP storage
Producers never send location. Receivers may derive a country from the IP address and must discard the IP.

### D9. Hybrid player state
A small, fixed `state` snapshot travels with every event (`entitlements`, `player_level`, `run_number`, `spend_tier`). Full balances and inventories are reported only when they change, through `currency_change` and `item_change`.
- *Alternative A considered:* full state on every event. Rejected because it adds 100–300 bytes per event and makes the core unbounded.
- *Alternative B considered:* state only through change events. Rejected because the most common questions, such as ad revenue for players without `remove_ads`, would need as-of joins.

### D10. Economy split into currency and item
Fungible balances and discrete objects behave differently: amounts and balances versus quantities and identity. Merges, crafting and gacha pulls are expressed as several `item_change` events that share a `transaction_id`, so no genre-specific events are needed.

### D11. Two-level extensibility
`properties.context` carries small, flat, per-game attributes on core events. `custom.*` carries whole game-specific events. `tech.`, `aries.` and `profile.` are reserved.

### D12. Strict validation now, forward compatibility from 1.0
Rejecting unknown fields within a known version catches instrumentation mistakes early. Preserving unknown fields from newer minor versions, from 1.0 onwards, lets producers upgrade before receivers.

### D13. Proposed defaults to review before 1.0
These values were chosen as starting points during drafting and still need review with production data:
- Session inactivity timeout: 30 minutes.
- Consent-exempt events: `session_start`, `session_end`, `purchase`.
- Spend tier thresholds: 0, 5, 50 and 500 USD.
- Limits: 16 KB per event; 20 keys per `context`; 64 characters per name.

## Risks / Trade-offs

- [Core too generic to be useful] → Every primitive has concrete scenarios per genre, and the Duck vs Bread shadow run must reproduce Firebase's D1 and D7 retention and revenue within an agreed tolerance.
- [Strict validation drops data from buggy producers] → Receivers report rejection reasons per event. A dead-letter store is recommended for implementations.
- [`spend_tier` requires USD conversion on the device] → Producers use the store's price or an approximate rate. The metrics layer computes exact revenue from `purchase` events, and `spend_tier` is only used for segmentation.
- [Recovered `session_end` and `interrupted` attempts have approximate timestamps] → They are flagged (`recovered`, `interrupted`), so metrics can exclude or weight them.
- [Consent-exempt list may not satisfy every jurisdiction] → It is a proposed default (D13). It needs legal review before 1.0.
- [Duck vs Bread runs with local-only purchase validation] → `validation` is recorded per purchase, so unvalidated revenue can be excluded from LTV training.

## Migration Plan

There is nothing to migrate in this repository. For the reference implementation:
1. Duck vs Bread runs Aries in shadow mode next to Firebase and ByteBrew, without removing either.
2. Retention, session and revenue figures derived from Aries are compared with Firebase for at least two weeks.
3. Gaps found in the comparison feed back into v0.2 of the spec.

Rollback means removing the Aries producer. The existing analytics stays untouched throughout.

## Open Questions

- Is Duck vs Bread enrolled in Google Play Families, or does its target audience include children? This only changes the value Duck vs Bread sends in `privacy.audience`. The spec already covers both cases.
- Where will the reference collector run: Cloud Run on the existing GCP project, or a self-managed server? This is an implementation choice and does not affect the contract.
