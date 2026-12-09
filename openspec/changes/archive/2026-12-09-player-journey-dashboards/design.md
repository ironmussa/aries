# Design

## Context

- The metrics layer (`metrics/`) is a dbt package that gives identical results on ClickHouse and DuckDB. Each model's formula is in `models/core/schema.yml`, and Lightdash content ships as code in `metrics/lightdash/`.
- Per-game behaviour already comes from seeds that deployments extend: `catalog` (through `ARIES_CATALOG_CSV`) and `game_config`.
- **What the reference adopter sends today** (the adopter's mapping document, in its own repository):
  - core events for sessions, boot, attempts, currency, merges, ads and purchases;
  - every other game event as `custom.<name>`, with its scalar parameters at the top level of `properties`. This includes `screen_view`, `run_upgrade`, `item_draw` and `item_equip`.
- **Sessions:** the SDK ends a session after 30 minutes in the background, so a fullscreen ad does not split it. The first session is the session of the `first_open` `session_start`.

## Goals / Non-Goals

**Goals:**
- Answer "how many new players equip their second weapon in their first session, and where do the rest drop off" with:
  - counts, shares and time between steps;
  - per install cohort;
  - with no game-specific logic in this repository.
- Tie the funnel to retention, so a retention change can be traced to a step.
- Give designers encounter and economy views that separate onboarding, pacing, upgrade cost and collection problems.

**Non-Goals:**
- Open (unordered) funnels, or windows other than the first session. Both can be added as a seed column later.
- Statistical testing in dashboards. Shares carry their counts, so a reader can judge sample size.

## Decisions

**1. Funnels are data, not models.**
The `journey_steps` seed has one row per step condition:

```
app_id,funnel_id,step_index,step_name,event_name,property,operator,value,follow_on
```

- A step matches an event with that `event_name` when **all** its rows' conditions hold.
- A row with an empty `property` adds no condition.
- `property` is looked up first at the top level of `properties`, then in `properties.context`. This covers `custom.*` parameters as well as core `context`.
- `operator` is `eq` (string equality) or `gte` (numeric minimum).

Alternatives:
- One model per game: rejected, because Aries is genre-agnostic.
- A SQL expression column: rejected, because it is not portable between engines and is unsafe in a deployment variable.

**2. The anchor is built in.**
Step 0 is always the install's first-open `session_start`. The cohort is the installs with that event: "new players with an observed first session". Installs inferred from a later event are not counted, because their first session is unknown.

**3. Closed, ordered, earliest match, by `seq`.**
Step *k* is the earliest event matching step *k* with a `seq` greater than step *k−1*'s, in the first session. `seq` orders events within an install without depending on the device clock. `client_ts` gives the time between steps.

Without recursive CTEs (not portable between engines), the chain is unrolled in Jinja up to `journey_max_steps` (default 15). A data test fails if a funnel has more main steps than that, or if step indexes are not contiguous from 1.

**4. Follow-on milestones.**
A step with `follow_on` true is reached when any matching event occurs in the first session after first open. It is reported with its time from first open, and it does not break the chain.

**5. Encounters are grouped by a configured context key.**
The reference adopter's `attempt_start` context includes a process-local `attempt` counter that `attempt_end` does not have. Grouping by the full context JSON would split an encounter in two.
- `game_config.encounter_key` names the key that identifies an encounter (`level` for the reference adopter).
- When it is empty, the full context JSON is used, as `stall_summary` already does.
- Attempts are joined from start to end by `attempt_id`. A start with no end has an **unknown** outcome: it is right-censored, never counted as a quit or a failure.

**6. Medians are daily.**
Like `sessions_daily`, the median clear time and the median time between steps are computed per day or cohort. Over several days, Lightdash shows their average. Counts and shares are always computed from summed numerators and denominators.

## The reference adopter's funnel

This is the CSV that the reference adopter's deployment passes as `ARIES_JOURNEY_CSV`. A copy is kept in the adopter's `journey.csv` (in its own repository).

| # | Step | Aries event | Conditions |
|---|---|---|---|
| 1 | game ready | `tech.load` | `phase` eq `boot` |
| 2 | first Power upgrade | `custom.run_upgrade` | `upgrade_type` eq `power` |
| 3 | Pick entry | `attempt_start` | `mode` eq `pick` |
| 4 | Pick clear | `attempt_end` | `mode` eq `pick`, `result` eq `win` |
| 5 | Guns opened | `custom.screen_view` | `screen_name` eq `guns` |
| 6 | first draw | `custom.item_draw` | `item_kind` eq `guns` |
| 7 | second weapon equipped | `custom.item_equip` | `item_kind` eq `guns`, `equipped_count` gte 2 |
| follow-on | first merge | `item_change` | `reason` eq `merge`, `item_type` eq `guns` |

## Data readiness for the five views

| View | Buildable now | Blocked on | Unblocked by |
|---|---|---|---|
| 1. Gameplay and retention | Funnel, retention by outcome, encounter pacing, economy flows | Clear rate by equipped weapon count: `equipped_count` is not on attempt events | The reference adopter adds `equipped_count` to the `level_start`/`level_end` context |
| 2. Player value | Ad revenue per DAU, D7/D30 realized revenue per install (ads and purchases) | Payer conversion: purchases are validated locally and not reconciled; predicted D90 | `purchaseValidation: server`; enough mature cohorts |
| 3. Ads and offers | Requests (`ad_offer`), impressions and verified rewards (`ad_reward`) per placement; impressions per DAU | Rewards granted: `reward_claim` arrives as `custom.reward_claim` with no shared placement key. Impression placements are MAX placements, not the game's. Post-ad exit rate. Offer conversion: no `offer_shown` | Map MAX placements to game placements in the catalog; send `offer_shown` from `item_draw_offer` and store screens |
| 4. LiveOps and remote config | — | No event exposure, entry or goal events; no `experiment_exposure`; no config version | Game events for event view, entry and goal; `experiment_exposure` from Remote Config activation |
| 5. Acquisition and creatives | Installs, retention, revenue and second-weapon rate by network and campaign (attribution exists) | Spend, ad impressions, CPI, IPM and ROAS: no cost data | A separate ad-spend ingestion change |

## Risks / Trade-offs

- **[Consent bias]** Only installs with analytics consent are observed, as in Firebase. → Dashboard descriptions say "consented installs".
- **[A seed that does not match the game]** A wrong event or property name gives a funnel that silently stops at that step. → Each step shows its count. `journey_steps` rows are validated: known operator, contiguous indexes, consistent names. The the reference adopter CSV is reviewed against the game's event schema.
- **[Steps whose `context` is not on the event]** the reference adopter puts `mode` in the attempt context, so Pick steps work. A game that omits it gets 0 at that step, which is visible.
- **[Daily medians]** An average of daily medians is not an exact multi-day median. → The per-install `journey_progress` table keeps the exact values for ad-hoc queries.
