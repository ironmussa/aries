# Spec Delta

## MODIFIED Requirements

### Requirement: Canonical metric set
The metrics layer SHALL provide these v0.1 metrics:
- installs, daily active users, and D1/D3/D7/D14/D30 retention;
- sessions per user per day, and median session length;
- onboarding funnel conversion;
- attempts per user, attempt result distribution, and attempt stall;
- ad impressions per user, ad fatigue, ad revenue, purchase revenue, ARPDAU, and payer conversion;
- event loss rate;
- journey funnel conversion, retention by journey outcome, encounter pacing, and economy flows.

The journey goal rate SHALL also be available by acquisition source, network, campaign and creative.

Installs, retention, ad revenue and purchase revenue SHALL also be available by acquisition source, network and campaign.

#### Scenario: Metrics available after a refresh
- **WHEN** the metrics layer has processed a day of events for a game
- **THEN** every metric in the canonical set can be queried for that day

## ADDED Requirements

### Requirement: Journey funnel definition
A journey funnel SHALL be defined per game as data: ordered steps, each matching one event name and zero or more property conditions. A property is looked up in `properties`, then in `properties.context`. A condition is string equality or a numeric minimum.

For each install with an observed first-open `session_start`, a main step is reached by the earliest matching event in the first-open session whose `seq` is greater than the previous step's. The first-open `session_start` is step 0. A follow-on step is reached by any matching event in that session.

For each install cohort and step, the metrics layer SHALL report:
- installs that reached the step;
- the cohort size;
- the share of the cohort, and the share of the previous step;
- installs that dropped off;
- the median time from the previous step.

#### Scenario: Out-of-order step
- **WHEN** an install equips its second weapon before it opens the Guns screen, in its first session
- **THEN** the equip does not count; the install reaches "second weapon equipped" only with a later equip event

#### Scenario: Step after the first session
- **WHEN** an install first draws a gun in its second session
- **THEN** it has not reached "first draw" in the funnel

#### Scenario: Inferred install
- **WHEN** an install's first-open event was lost
- **THEN** it is not in the funnel cohort

#### Scenario: A game supplies its funnel
- **WHEN** a deployment passes funnel rows for its app id
- **THEN** after the next refresh the funnel is computed for that app, with no change to the repository

### Requirement: Encounter pacing definition
Attempts SHALL be grouped by encounter, the value of the game's configured context key (or the full context when none is configured), by an optional configured segment key, and by the UTC day of their start. Attempts matching the game's configured exclusions SHALL be left out of every pacing measure and counted separately.

An attempt whose `attempt_start` has no `attempt_end` SHALL be counted as an unknown outcome, never as a quit or a failure.

A first-attempt clear SHALL be an install whose earliest attempt at the encounter ended in `win`.

#### Scenario: Attempt never ended
- **WHEN** a player starts a Pick arena and the app is killed
- **THEN** the attempt counts as unknown outcome, not as a quit

#### Scenario: Instant sweep
- **WHEN** a game excludes `entry_type=sweep` from pacing and a player sweeps a cleared stage
- **THEN** the attempt is counted as excluded and does not change attempts, clear rate or median clear time

#### Scenario: Context differs between start and end
- **WHEN** `attempt_start` has context `{level, attempt}` and `attempt_end` has `{level}` and the encounter key is `level`
- **THEN** both count under the same encounter
