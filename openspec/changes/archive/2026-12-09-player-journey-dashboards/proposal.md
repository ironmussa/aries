# Proposal

## Why

The starter dashboard answers generic questions: retention, tutorial steps, stalls, ad fatigue and revenue. A studio iterating on a live game asks five more specific ones:

1. Are players getting stuck?
2. What is a player worth over time?
3. Do ads and offers work?
4. Did the live event reach players?
5. Is paid acquisition paying back?

For the reference adopter (an idle/merge shooter), the first and most useful question is about the opening loop: **how many new players equip their second weapon in their first session, and where do the rest drop off?** The game's measurement contract (its own analytics design document) defines that funnel:

first open → game ready → first Power upgrade → Pick entry → Pick clear → Guns opened → first draw → second weapon equipped

The first successful merge is a follow-on milestone. The `onboarding_step` funnel cannot answer this question:
- it counts tutorial screens, not the game actions behind them;
- it is not ordered;
- it has no time window or time between steps.

So design has no specific place to investigate when retention changes.

## What Changes

- **Configurable journey funnels.** A per-game seed, `journey_steps`, defines ordered funnels as event names plus property conditions. A condition checks a property of the event or of its `context`, as string equality or a numeric minimum. The metrics layer computes them as closed, ordered funnels inside the install's first session. Each step reports:
  - the count of installs that reached it;
  - the share of the cohort and of the previous step;
  - the drop-off;
  - the median time from the previous step.

  Follow-on milestones are measured in the same window, without order. Like catalogs, a deployment supplies its game's funnels without changing this repository.
- **Retention by journey outcome.** D1/D7/D30 split by how far each install got in the funnel. This links a drop-off to the retention it costs.
- **Encounter pacing.** Per encounter (a configurable `context` key, `level` for the reference adopter) and day:
  - attempts and distinct players;
  - first-attempt clear rate;
  - wins, fails, timeouts and quits;
  - attempts with an unknown outcome (started, never ended);
  - median clear time;
  - median progress at timeout.
- **Economy flows.** Currency earned and spent by currency, direction and reason (source or sink), with the spent ÷ earned ratio per currency.
- **Dashboard 1, "Opening loop and retention"**, in Lightdash as code, built from the above plus the existing retention models.
- **Dashboards 2 to 5** (player value, ads and offers, LiveOps and remote config, acquisition and creatives): their metric definitions are specified here. They are built in follow-up tasks, as each one's data becomes available (see `design.md`, "Data readiness").

## Capabilities

### Modified Capabilities

- `metrics-layer`:
  - "Canonical metric set" adds journey funnels, retention by journey outcome, encounter pacing and economy flows.
  - New requirements: the journey funnel definition and its per-game configuration, and the encounter pacing definition.

The capability comes from the in-progress change `reference-implementation-architecture`. Archive that change before this one.

## Impact

- **Metrics (dbt):**
  - New seed `journey_steps`, and a new `encounter_key` column in `game_config`.
  - New staging models `stg_currency_changes` and `stg_attempt_starts`.
  - New models `journey_progress`, `journey_funnel`, `journey_retention`, `encounter_pacing_daily` and `economy_flows_daily`.
  - The fixture is extended, with hand-computed expected values.
- **Deployment:** `ARIES_JOURNEY_CSV` / `ARIES_JOURNEY_FILE` merge a game's funnels into the seed before every refresh, like `ARIES_CATALOG_CSV`.
- **Lightdash:** a new dashboard and seven charts in the starter space.
- **the reference adopter:** no code change for dashboard 1; its funnel lives in a CSV the deployment passes. Instrumentation gaps that limit the other dashboards are listed in `design.md`.
- **Spec and collector:** no change. Every input is a v0.1 core event or a `custom.*` event already sent.
- **Out of scope:**
  - Predicted D90 value, until enough mature cohorts exist to measure forecast error.
  - Experiment lift, until randomized assignment is instrumented.
  - Ingestion of ad spend from networks, which is needed for CPI and ROAS and is a separate change.
