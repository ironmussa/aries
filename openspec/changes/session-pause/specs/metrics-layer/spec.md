# Spec Delta

## ADDED Requirements

### Requirement: Play time of sessions without an end
The play time of a session SHALL be the `duration_ms` of its `session_end`. Without one it SHALL be the largest `duration_ms` of its `session_pause` events, and without either an estimate, flagged as such. Pauses SHALL NOT be added up.

#### Scenario: Only pauses
- **WHEN** a session has pauses of 20 and 140 seconds and no `session_end`
- **THEN** its play time is 140 seconds and is not flagged as estimated

#### Scenario: Pause and end
- **WHEN** a session has a pause of 485 seconds and a `session_end` of 500 seconds
- **THEN** its play time is 500 seconds

### Requirement: Session pause is not a post-ad follow-up
A `session_pause` after an ad impression SHALL count neither as an exit nor as later activity.

#### Scenario: Only a pause after the ad
- **WHEN** the only event after an impression in its session is a `session_pause`
- **THEN** the follow-up of that impression is unknown
