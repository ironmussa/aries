# Spec Delta

## Purpose

Defines how games add their own data to Aries without breaking conformance, and how the specification evolves between versions, so that the core stays small and genre-agnostic while every game can still capture what makes it unique.

## ADDED Requirements

### Requirement: Game context on core events
Any core event MAY carry `properties.context`, an object of game-defined keys whose values are strings, numbers or booleans. Keys SHALL be snake_case and at most 64 characters. A `context` object SHALL contain at most 20 keys and no nested objects or arrays.

#### Scenario: Level identifier
- **WHEN** a match-3 game starts level 120
- **THEN** `attempt_start` carries `properties.context.level` 120

#### Scenario: Nested context
- **WHEN** an event's `context` contains an object value
- **THEN** the receiver rejects the event as non-conforming

### Requirement: Custom event namespace
A game SHALL name its own events `custom.<name>`, where `<name>` is snake_case and at most 64 characters. Custom events SHALL carry the full common envelope and put all their data in `properties`, which SHALL contain no nested objects deeper than one level.

#### Scenario: Merge-specific event
- **WHEN** an idle merge game wants to record which permanent upgrades a player chose at prestige
- **THEN** it emits `custom.prestige_upgrades_chosen` alongside the core `milestone` event

#### Scenario: Custom event without envelope fields
- **WHEN** a `custom.*` event has no `privacy` object
- **THEN** the receiver rejects it, exactly as for a core event

### Requirement: Reserved names
Games SHALL NOT emit events whose names match a core event name, start with `tech.`, start with `aries.`, or start with `profile.`. These names are reserved for the specification, its optional modules and future genre profiles.

#### Scenario: Reserved prefix
- **WHEN** a game emits an event named `aries.debug`
- **THEN** the receiver rejects it as non-conforming

### Requirement: Extensible enumerations
Where a core enumeration includes the value `other`, a producer SHALL use `other` together with the matching `*_detail` property for values the specification does not list, instead of inventing a new enumeration value.

#### Scenario: Unlisted attempt outcome
- **WHEN** a game's attempt ends in a draw
- **THEN** `attempt_end` carries `result` `other` and `result_detail` `draw`

#### Scenario: Invented value
- **WHEN** an `attempt_end` carries `result` `draw`
- **THEN** the receiver rejects the event as non-conforming

### Requirement: No personal data in extensions
Producers SHALL NOT place personal data, such as names, email addresses, phone numbers, precise location or free text typed by the player, in `context` or in `custom.*` events.

#### Scenario: Chat message
- **WHEN** a game wants to log a player's chat message
- **THEN** it does not include the message text in any Aries event

### Requirement: Event size limit
A single serialized event SHALL NOT exceed 16 KB. A receiver SHALL reject larger events and report them as oversized.

#### Scenario: Oversized custom event
- **WHEN** a `custom.*` event serializes to 40 KB
- **THEN** the receiver rejects it as oversized and accepts the other events in the same batch

### Requirement: Strict validation within a known version
For events whose `spec_version` the receiver fully knows, the receiver SHALL reject envelope fields and core `properties` that the specification does not define, so that typos are caught early.

#### Scenario: Misspelled property
- **WHEN** a receiver that knows version 0.1 gets a 0.1 `attempt_end` with `properties.reslt`
- **THEN** it rejects the event and names the unknown property

### Requirement: Forward compatibility across minor versions
From version 1.0 onwards, a minor version SHALL only add optional fields, events or enumeration values. A receiver SHALL accept events from a higher minor version of a supported major version and SHALL preserve fields it does not know instead of dropping them.

#### Scenario: Newer producer, older receiver
- **WHEN** a receiver that knows version 1.2 gets a 1.3 event with a new optional field
- **THEN** it accepts the event and stores the unknown field unchanged

### Requirement: Draft status of version 0.x
Before version 1.0, a minor version MAY introduce breaking changes. Every breaking change SHALL be listed in the release notes of the version that introduces it.

#### Scenario: Breaking change in a draft version
- **WHEN** version 0.2 renames a core property
- **THEN** the 0.2 release notes list the rename and the property it replaces
