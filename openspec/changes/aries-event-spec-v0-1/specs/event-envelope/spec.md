# Spec Delta

## Purpose

Defines the common envelope every Aries event carries, so that any conforming producer (an SDK or a game) and any conforming receiver (a collector or a pipeline) agree on event identity, ordering, time, identity scopes, app and device descriptors, privacy and the player-state snapshot.

## ADDED Requirements

### Requirement: Spec version declaration
Every event SHALL carry a `spec_version` field stating the Aries specification version it conforms to, as a `MAJOR.MINOR` string. A receiver SHALL reject events whose major version it does not support.

#### Scenario: Supported version
- **WHEN** a receiver that supports major version 0 gets an event with `spec_version` `"0.1"`
- **THEN** it accepts the event for validation

#### Scenario: Unsupported major version
- **WHEN** a receiver that supports only major version 0 gets an event with `spec_version` `"1.0"`
- **THEN** it rejects the event and reports the reason as an unsupported spec version

#### Scenario: Missing version
- **WHEN** an event has no `spec_version` field
- **THEN** the receiver rejects it as non-conforming

### Requirement: Event identity and deduplication
Every event SHALL carry an `event_id` that is a UUID version 7, generated once by the producer when the event is created and kept unchanged across retries. A receiver SHALL treat two events with the same `event_id` from the same install as one event.

#### Scenario: Retried batch
- **WHEN** a producer resends a batch after a network failure and the receiver already stored some of its events
- **THEN** the receiver stores each `event_id` only once

#### Scenario: Invalid identifier
- **WHEN** an event's `event_id` is not a valid UUID version 7
- **THEN** the receiver rejects the event as non-conforming

### Requirement: Event name
Every event SHALL carry an `event_name`. It SHALL be either the name of a core primitive defined in the `core-events` capability, the name of an optional module event, or a name in the `custom.*` namespace defined in the `extensibility` capability.

#### Scenario: Core event
- **WHEN** an event has `event_name` `attempt_end`
- **THEN** the receiver validates it against the `attempt_end` definition

#### Scenario: Unknown non-custom name
- **WHEN** an event has `event_name` `level_beaten`, which is neither a core, module nor `custom.*` name
- **THEN** the receiver rejects it as non-conforming

### Requirement: Per-install sequence number
Every event SHALL carry a `seq` integer that starts at 1 for the first event of an install and increases by exactly 1 for each subsequent event created on that install, including events that are later lost. Producers SHALL persist the counter across app restarts.

#### Scenario: Loss detection
- **WHEN** a receiver has stored events with `seq` 1840 and 1843 for an install and no events with `seq` 1841 or 1842
- **THEN** it can report two events as missing for that install

#### Scenario: App restart
- **WHEN** the app is killed after creating the event with `seq` 500 and is opened again
- **THEN** the next event created carries `seq` 501

### Requirement: Event time
Every event SHALL carry `time.client_ts`, the producer's clock at event creation, as Unix epoch milliseconds in UTC. A receiver SHALL set `time.server_ts` to its own clock, in the same unit, when it first receives the event, and SHALL ignore any `server_ts` value supplied by the producer.

#### Scenario: Receiver stamps time
- **WHEN** a receiver accepts an event
- **THEN** the stored event has `time.server_ts` set by the receiver and the producer's `client_ts` unchanged

#### Scenario: Producer-supplied server time
- **WHEN** an incoming event already contains a `time.server_ts` value
- **THEN** the receiver overwrites it with its own clock

### Requirement: Identity scopes
Every event SHALL carry `identity.install_id` and `identity.session_id`. `identity.user_id`, `identity.run_id` and `identity.attempt_id` SHALL be included when the game has that concept and it is active, and omitted otherwise. `install_id` SHALL be generated on first launch and persist until the app's data is cleared or it is reinstalled.

#### Scenario: Game without login
- **WHEN** a game has no account system
- **THEN** its events omit `identity.user_id` and remain conforming

#### Scenario: Event inside an attempt
- **WHEN** an `economy` event is created while an attempt is in progress
- **THEN** it carries the `attempt_id` of that attempt

#### Scenario: Missing install identifier
- **WHEN** an event has no `identity.install_id`
- **THEN** the receiver rejects it as non-conforming

### Requirement: App descriptor
Every event SHALL carry an `app` object with `app_id` (the store package or bundle identifier), `app_version`, `store`, and `sdk.name` and `sdk.version` identifying the producer. `build` is optional.

#### Scenario: Version segmentation
- **WHEN** an analyst groups events by `app.app_version`
- **THEN** every conforming event falls into exactly one version group

### Requirement: Device descriptor
Every event SHALL carry a `device` object with `platform` (`android`, `ios`, `web`, `windows`, `macos`, `linux`, `console` or `other`) and `runtime` (`native`, `webview` or `browser`). `os_version`, `model` and `locale` (BCP 47) are optional.

#### Scenario: HTML5 game in an Android wrapper
- **WHEN** an HTML5 game runs inside an Android WebView
- **THEN** its events carry `device.platform` `android` and `device.runtime` `webview`

### Requirement: No network addresses or precise location in events
Events SHALL NOT contain IP addresses or precise geolocation. A receiver MAY derive a country code from the connection's IP address, SHALL store only that country code, and SHALL NOT persist the IP address.

#### Scenario: Country derivation
- **WHEN** a receiver accepts a batch from an IP address located in Colombia
- **THEN** the stored events carry country `CO` and no stored record contains the IP address

### Requirement: Mandatory privacy declaration
Every event SHALL carry a `privacy` object with `audience` (`general`, `mixed` or `child`) and `consent.analytics` and `consent.ads` booleans reflecting the player's current choices. Events without a valid `privacy` object SHALL be rejected.

#### Scenario: Missing privacy object
- **WHEN** an event has no `privacy` object
- **THEN** the receiver rejects it as non-conforming

#### Scenario: Consent changes mid-session
- **WHEN** a player withdraws ad consent
- **THEN** every event created afterwards carries `consent.ads` `false`

### Requirement: Advertising identifiers
An advertising identifier SHALL appear only in `device.ad_id` and only when `consent.ads` is `true` and `audience` is `general`. A receiver SHALL remove `device.ad_id` from any event that does not meet both conditions before storing it.

#### Scenario: Ad consent withheld
- **WHEN** an event with `consent.ads` `false` carries a `device.ad_id`
- **THEN** the receiver stores the event without `device.ad_id`

#### Scenario: Child audience
- **WHEN** an event with `audience` `child` carries a `device.ad_id`
- **THEN** the receiver stores the event without `device.ad_id`, regardless of the consent values

### Requirement: Analytics consent
When `consent.analytics` is `false`, a producer SHALL send only the events and fields that the specification marks as consent-exempt, and a receiver SHALL drop any other event carrying `consent.analytics` `false`. In v0.1 the consent-exempt events are `session_start`, `session_end` and `purchase`.

#### Scenario: Analytics consent refused
- **WHEN** a receiver gets an `attempt_end` event with `consent.analytics` `false`
- **THEN** it drops the event

#### Scenario: Exempt event without consent
- **WHEN** a receiver gets a `purchase` event with `consent.analytics` `false`
- **THEN** it accepts and stores the event

### Requirement: Player-state snapshot
Events MAY carry a `state` object. It SHALL contain only these standard keys: `entitlements` (array of strings), `player_level` (integer), `run_number` (integer) and `spend_tier`. Currency balances and inventory SHALL NOT appear in `state`; they are reported by `core-events`.

#### Scenario: Non-standard key in state
- **WHEN** an event's `state` contains a key `gold_balance`
- **THEN** the receiver rejects the event as non-conforming

#### Scenario: Segmenting by entitlement
- **WHEN** an analyst compares ad revenue between players with and without the `remove_ads` entitlement
- **THEN** the comparison uses `state.entitlements` on `ad_impression` events without joining other tables

### Requirement: Spend tier buckets
`state.spend_tier` SHALL be one of `none`, `low`, `mid`, `high` or `top`, based on the player's cumulative validated spend in USD: `none` is 0, `low` is above 0 and below 5, `mid` is 5 to below 50, `high` is 50 to below 500, and `top` is 500 or more.

#### Scenario: First purchase
- **WHEN** a player with no prior spend completes a validated purchase worth 0.99 USD
- **THEN** subsequent events carry `state.spend_tier` `low`

#### Scenario: Unvalidated purchase
- **WHEN** a purchase has `validation` `none`
- **THEN** it does not count towards `spend_tier`
