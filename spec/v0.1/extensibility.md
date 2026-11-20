# Aries v0.1: Extensibility

> Draft. Normative source: [`extensibility` requirements](../../openspec/changes/aries-event-spec-v0-1/specs/extensibility/spec.md).

The core is deliberately small. Games add their own data in two ways, without breaking conformance.

| Need | Mechanism |
|---|---|
| Describe the situation of a core event (level, mode, difficulty) | [`properties.context`](#context) |
| Record something the core does not model (merge details, prestige choices, social actions) | [`custom.*` events](#custom-events) |

## Context

Any core event MAY carry `properties.context`.

| Rule | Limit |
|---|---|
| Value types | string, number or boolean |
| Nesting | none: no objects or arrays |
| Number of keys | at most **20** |
| Key format | snake_case, at most **64** characters |

```json
"properties": {
  "context": { "level": 120, "mode": "ranked", "hard_mode": false }
}
```

## Custom events

A game names its own events `custom.<name>`, where `<name>` is snake_case and at most **64** characters.

- Custom events carry the full [envelope](envelope.md), including `privacy`. A custom event without it is rejected, exactly like a core event.
- All their data goes in `properties`. Values may be scalars, arrays of scalars or objects of scalars; deeper nesting is not allowed.

```json
{
  "event_name": "custom.prestige_upgrades_chosen",
  "properties": {
    "upgrades": ["recoil_up", "pushback_up"],
    "cost": { "currency_id": "prestige_points", "amount": 40 }
  }
}
```

## Reserved names

Games SHALL NOT emit events whose names:
- match a [core event name](core-events.md);
- start with `tech.` (optional modules);
- start with `aries.` (the specification itself);
- start with `profile.` (future genre profiles).

## Extensible enumerations

When a core enumeration includes `other`, use `other` together with the matching `*_detail` property instead of inventing a value.

| Allowed | Rejected |
|---|---|
| `"result": "other", "result_detail": "draw"` | `"result": "draw"` |

The enumerations with `other` in v0.1 are `app.store`, `device.platform`, `attempt_end.result`, ad `format` and `milestone.milestone_type`.

## No personal data

Producers SHALL NOT put personal data in `context` or `custom.*` events: names, email addresses, phone numbers, precise location or free text typed by the player (such as chat messages).

## Size limit

A serialized event SHALL NOT exceed **16 KB**. Receivers reject larger events as `oversized` and still accept the other events in the same batch.

## Validation and versions

| Rule | Applies |
|---|---|
| **Strict validation.** For a `spec_version` the receiver fully knows, unknown envelope fields and unknown core `properties` are rejected, so typos such as `reslt` are caught early. | All versions |
| **Forward compatibility.** Minor versions only add optional fields, events or enumeration values. Receivers accept events from a higher minor version of a supported major version and preserve unknown fields. | From 1.0 |
| **Draft status.** Minor versions may introduce breaking changes, each listed in the [changelog](../../CHANGELOG.md). | Before 1.0 |
