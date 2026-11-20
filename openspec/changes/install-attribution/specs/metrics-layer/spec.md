# Spec Delta

## MODIFIED Requirements

### Requirement: Canonical metric set
The metrics layer SHALL provide these v0.1 metrics: installs, daily active users, D1/D3/D7/D14/D30 retention, sessions per user per day, median session length, onboarding funnel conversion, attempts per user, attempt result distribution, attempt stall, ad impressions per user, ad fatigue, ad revenue, purchase revenue, ARPDAU, payer conversion and event loss rate. Installs, retention, ad revenue and purchase revenue SHALL also be available by acquisition source, network and campaign.

#### Scenario: Metrics available after a refresh
- **WHEN** the metrics layer has processed a day of events for a game
- **THEN** every metric in the canonical set can be queried for that day

#### Scenario: Retention by campaign
- **WHEN** a game designer asks for D7 retention of installs from campaign `launch_us`
- **THEN** the metrics layer answers from the installs whose attribution has that campaign

## ADDED Requirements

### Requirement: Install attribution definition
Every install SHALL have exactly one attribution, from its `install_attribution` events by source precedence: `mmp`, then `play_referrer`, then `other`, then `organic`. Within a source, the event with the earliest `server_ts` wins. An install with no `install_attribution` SHALL be attributed as `unknown`, separate from `organic`.

#### Scenario: MMP and store referrer disagree
- **WHEN** an install has a `play_referrer` event with network `google` and an `mmp` event with network `meta`
- **THEN** its attribution is network `meta` with source `mmp`

#### Scenario: No attribution
- **WHEN** an install has no `install_attribution` event
- **THEN** it is counted with source `unknown` and is not counted as organic

#### Scenario: Late attribution
- **WHEN** an install's `install_attribution` arrives three days after its install date
- **THEN** after the next refresh the install moves from `unknown` to that attribution, on its original install date

### Requirement: Attribution is a dimension, not a metric of matching
The metrics layer SHALL use attribution only to group installs and their later activity. It SHALL NOT infer attribution from other events, apply attribution windows or match ad impressions to installs.

#### Scenario: Ad impressions before install
- **WHEN** an install has no `install_attribution` but its first events include ads from network `unity`
- **THEN** its attribution stays `unknown`
