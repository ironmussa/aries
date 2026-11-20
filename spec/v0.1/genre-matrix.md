# Aries v0.1: Genre matrix

> Draft. Each core primitive was exercised by an example sequence for every reference genre in [`examples/genres/`](examples/genres/). All sequences pass the schema suite and the sequence checks (`cd spec && npm test`).

## Coverage

| Primitive | Match-3 | Idle | Roguelike | Battle royale | RPG / gacha | Racing | Sandbox |
|---|---|---|---|---|---|---|---|
| session | yes | yes | yes | yes | yes | yes | yes |
| attempt | level | timed round | whole run | match | battle | race | not used |
| economy: currency | coins, lives | gold | — | — | gems | — | — |
| economy: item | — | merge | relic | skin | hero (gacha) | — | — |
| ad | rewarded extra moves | rewarded offline bonus | — | — | — | — | — |
| purchase | — | — | — | skin pack | gem pack | — | — |
| experiment_exposure | — | — | — | matchmaking test | — | — | — |
| milestone | content unlock | prestige | content unlock | — | player level | — | chapter complete |
| onboarding_step | tutorial | — | — | — | — | — | first day (with a skip) |
| install_attribution | yes | yes | yes | yes | yes | yes | yes |
| tech module | — | — | — | — | — | load, performance | load |
| custom events | — | prestige choices | card choice | — | — | — | structure built |

A dash means the example sequence does not use the primitive, not that the genre cannot. Every primitive is used by at least one genre, and no genre needed a core property that only makes sense for it.

## How genre-specific concepts were expressed

| Concept | Genre | Expressed as |
|---|---|---|
| Timed round with no win or loss | Idle | `attempt_end.result` `timeout` with `completion` and `score` |
| Merge of items | Idle | Two `item_change` `consume` and one `gain` sharing a `transaction_id` |
| Offline earnings doubled by an ad | Idle | `ad_offer`, `ad_impression`, `ad_reward`, then `currency_change` with reason `offline_reward`; offline time in `context` |
| Prestige | Idle | `milestone` `prestige`, then a new `run_id` and `state.run_number` |
| Card draft | Roguelike | `custom.card_chosen` |
| Placement | Battle royale | `rank` and `rank_total` |
| Gacha pull | RPG / gacha | `currency_change` spend and `item_change` gain sharing a `transaction_id`; rarity in `context` |
| Progress without attempts | Sandbox | `milestone` and `custom.*` events |

## Open items for v0.2

These needed a workaround or showed an ambiguity. None blocks v0.1, but each should be resolved in the next version.

1. **Score direction is undefined.** Racing puts lap time in `score`, where lower is better, while most genres treat higher as better. A metrics layer cannot tell which direction is an improvement, and the stall metric depends on it. *Proposal:* add an optional `score_order` (`higher_is_better` or `lower_is_better`) to `attempt_end`, or declare it once per game in metric configuration.
2. **"Run" means two different things.** In roguelikes, players call one attempt a "run", while Aries uses "run" for everything between two prestige resets. The roguelike example is correct (one run is one attempt), but the vocabulary will confuse implementers. *Proposal:* keep the definitions and add an explicit note to the glossary, or rename the prestige concept to `cycle`.
3. **Second place is a `fail`.** In battle royale and racing, only first place is a `win`, so 2nd of 100 counts as a `fail`. `rank` keeps the real outcome, but metrics based on win rate could mislead. *Proposal:* document that ranked games should be analyzed by `rank`, or add a `placed` result.
4. **No standard place for attempt mode or difficulty.** Level, mode, track and difficulty all went into free-form `context`, so cross-game metrics cannot group by them. *Proposal:* reserve a few optional `context` keys (`level`, `mode`, `difficulty`) with fixed meanings.
5. **Amounts larger than a JSON number.** Idle games track currencies in scientific notation (mantissa and exponent) that can exceed what a double holds (about 1e308). The Duck vs Bread integration sends the number and puts the mantissa and exponent in `context`, which works today but is not portable. *Proposal:* allow an optional `{ "mantissa", "exponent" }` form for `amount` and `balance_after` in `currency_change`.
