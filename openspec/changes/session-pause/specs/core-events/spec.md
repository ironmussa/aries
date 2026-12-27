# Spec Delta

## ADDED Requirements

### Requirement: Session pause
A producer SHALL emit `session_pause` every time the app goes from the foreground to the background, exactly once per move, with `properties.duration_ms` measuring the foreground time of the session so far. It SHALL carry the `session_id` of the session, which continues if the player returns within the inactivity timeout. It SHALL NOT replace `session_end`. The event belongs to the session primitive and adds no core primitive.

#### Scenario: Player never returns
- **WHEN** a player plays for 90 seconds, leaves the app and never opens it again
- **THEN** the producer has emitted a `session_pause` with `duration_ms` 90000

#### Scenario: Player returns within the timeout
- **WHEN** a player plays 60 seconds, leaves for 10 minutes, plays 30 more seconds and leaves again
- **THEN** the producer emits two `session_pause` events with the same `session_id` and `duration_ms` 60000 and 90000

#### Scenario: Platform signals the same move twice
- **WHEN** a browser fires both `visibilitychange` and `pagehide` as the page closes
- **THEN** the producer emits one `session_pause`
