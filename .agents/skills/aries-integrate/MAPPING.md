# Mapping game events to Aries

Reference for step 5 of [SKILL.md](SKILL.md). Property names and allowed values are in [`spec/v0.1/core-events.md`](../../../spec/v0.1/core-events.md); the SDK method for each event is in the SDK README.

## Pick the Aries event

| The game event is about | Aries event | Notes |
|---|---|---|
| A level, round, fight or run that can be won or lost | `attempt_start` / `attempt_end` | `result`: `win`, `fail`, `timeout`, `quit` (switching away or returning counts as `quit`). `completion` is 0–1; `score` is whatever the game counts. |
| A soft or hard currency going up or down | `currency_change` | `direction` `gain`/`spend`; `balance_after` read from the wallet at that moment, never computed. |
| An item, unit or upgrade gained, consumed or merged | `item_change` | A merge is two consumes and one gain sharing a `transaction_id`. |
| A rebirth, prestige or new season | `milestone` with `milestone_type: "prestige"` | It also starts a new run. |
| A tutorial or first-session step | `onboarding_step` | Only steps the player finished or left. |
| A rewarded ad offered / rewarded | `ad_offer` (`accepted`) / `ad_reward` | |
| An ad shown with revenue | `ad_impression` | From the ad SDK's revenue callback (Capacitor: `AriesMax.adRevenue`), behind the game's existing revenue gate. |
| A purchase completed | `purchase` | Price and currency from the store; `validation` says how it was verified. Report it once: from JavaScript or from `AriesBilling`, never both. |
| An A/B test variant assigned | `experiment_exposure` | |
| Game loaded and playable | `tech` `phase: boot` (`tech.load`) | |
| Anything else | `custom.<event_name>` | Cleaned parameters; the name stays the game's own. |

Sessions (`session_start`, `session_pause`, `session_end`) and `install_attribution` come from the SDK and the bridge: map nothing for them.

## Rules

- **One fact, one event.** If the game reports a fact twice (for example a purchase from two places), pick one source.
- **Unavailable means absent.** A value the game cannot read is left out, never sent as `0` or `""`.
- **Ids, not names.** Send stable codes for items, currencies, placements and products; readable names go in the catalog CSV (step 8). When ids of different kinds overlap, prefix the kind (`guns:14`, `pets:14`).
- **Context for analysis.** Values worth slicing attempts by (loadout, power level, buffs) go in the attempt's `context`, read once at `attempt_start`.
- **Consent is the game's.** Gameplay events wait for analytics consent like the existing sink does; the SDK enforces the consent-exempt list (`session_start`, `session_pause`, `session_end`, `purchase`).
