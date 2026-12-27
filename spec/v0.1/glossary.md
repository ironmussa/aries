# Aries v0.1: Glossary

> Draft. These terms have the same meaning in every Aries document.

| Term | Definition |
|---|---|
| **Attribution** | Where an install came from (store referrer, MMP or organic), recorded by `install_attribution`. The metrics layer picks one per install; installs without any are `unknown`. |
| **Attempt** | One bounded unit of play with a start and an end: a level, match, race, battle or timed round. Recorded by `attempt_start` and `attempt_end`. |
| **Audience** | Who a game is directed at: `general`, `mixed` (children among others) or `child`. Declared in every event's `privacy` object. |
| **Consent** | The player's current choices for analytics and advertising, carried in `privacy.consent`. |
| **Consent-exempt event** | An event a producer may send when analytics consent is not granted: `session_start`, `session_pause`, `session_end` and `purchase`. |
| **Context** | A small, flat object of game-defined attributes on a core event, in `properties.context`. |
| **Core event** | One of the events defined by the 9 core primitives in [core-events.md](core-events.md). |
| **Currency** | Any fungible balance: soft or hard currency, lives, energy. Changes are recorded by `currency_change`. |
| **Custom event** | A game-defined event named `custom.<name>`. |
| **Entitlement** | A permanent right a player holds, such as `remove_ads`. Listed in `state.entitlements`. |
| **Envelope** | The fields every event carries, described in [envelope.md](envelope.md). |
| **Event** | One JSON object describing one fact that happened in a game. |
| **Install** | One installation of a game on one device, identified by `install_id`. |
| **Item** | Any discrete owned object: weapon, skin, card, booster. Changes are recorded by `item_change`. |
| **Metrics layer** | The component that computes derived metrics, such as retention or stall, from events. Not part of this document set. |
| **Milestone** | Permanent progress, such as a player level, a content unlock, a completed chapter or a prestige. |
| **Module** | An optional group of events with a reserved prefix. Version 0.1 defines the `tech` module. |
| **Prestige** | A voluntary reset that ends a run and grants permanent progress. |
| **Primitive** | A genre-agnostic concept of the core, such as session or attempt, expressed by one or more core events. |
| **Producer** | Anything that creates Aries events: an SDK or a game's own code. |
| **Receiver** | Anything that accepts Aries events: a collector or an ingestion pipeline. |
| **Reference genres** | The genres every core primitive is checked against: match-3/puzzle, idle, roguelike, multiplayer shooter/battle royale, RPG/gacha, racing, narrative/sandbox. |
| **Run** | Everything a player does between two prestige resets, identified by `run_id`. |
| **Sequence number (`seq`)** | A per-install counter that increases by 1 for every event created, used to detect lost events. |
| **Session** | A period of foreground use, ended by 30 minutes in the background by default. Shorter stays in the background are pauses (`session_pause`) of the same session. |
| **Spend tier** | A bucket of a player's cumulative validated spend in USD: `none`, `low`, `mid`, `high`, `top`. |
| **State snapshot** | The small, fixed `state` object carried by events: entitlements, player level, run number and spend tier. |
| **Transaction** | A group of economy changes caused by one player action, linked by `transaction_id`. |
| **UUIDv7** | A time-ordered UUID format (RFC 9562) used for `event_id`. |
| **Validation (purchase)** | How a purchase was verified: `server`, `local` (on the device) or `none`. |
