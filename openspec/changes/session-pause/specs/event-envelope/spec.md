# Spec Delta

## MODIFIED Requirements

### Requirement: Analytics consent
When `consent.analytics` is `false`, a producer SHALL send only the events and fields that the specification marks as consent-exempt, and a receiver SHALL drop any other event carrying `consent.analytics` `false`. In v0.1 the consent-exempt events are `session_start`, `session_pause`, `session_end` and `purchase`.

#### Scenario: Analytics consent refused
- **WHEN** a receiver gets an `attempt_end` event with `consent.analytics` `false`
- **THEN** it drops the event

#### Scenario: Exempt event without consent
- **WHEN** a receiver gets a `purchase` event with `consent.analytics` `false`
- **THEN** it accepts and stores the event

#### Scenario: Session pause without consent
- **WHEN** a receiver gets a `session_pause` event with `consent.analytics` `false`
- **THEN** it accepts and stores the event
