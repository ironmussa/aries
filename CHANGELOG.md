# Changelog

All notable changes to the Aries specification are recorded here. Versions before 1.0 are drafts and may contain breaking changes; every breaking change is listed explicitly.

## [0.1] - Unreleased (draft)

First draft of the Aries Event Specification. Introduced by change [`aries-event-spec-v0-1`](openspec/changes/aries-event-spec-v0-1/).

### Added

- **[Event envelope](openspec/changes/aries-event-spec-v0-1/specs/event-envelope/spec.md):** common fields carried by every event: `spec_version`, UUIDv7 `event_id`, per-install `seq` for loss detection, client and server time, identity scopes, app and device descriptors, mandatory privacy and audience declaration, and the bounded player-state snapshot.
- **[Core events](openspec/changes/aries-event-spec-v0-1/specs/core-events/spec.md):** 8 genre-agnostic primitives (session, attempt, economy, ad, purchase, experiment exposure, milestone, onboarding step) and the optional `tech` module.
- **[Acquisition](openspec/changes/install-attribution/specs/core-events/spec.md):** the `install_attribution` event (the 9th core primitive): where an install came from per provider (Play Install Referrer, MMP, organic), with an MMP-neutral field mapping. Raw referrer and click ids need ad consent. Introduced by change [`install-attribution`](openspec/changes/install-attribution/).
- **[Meta Install Referrer](openspec/changes/meta-install-referrer/specs/core-events/spec.md):** a receiver with the app's decryption key MAY fill `campaign`, `adgroup` and `creative` and their ids from Meta's encrypted `utm_content`, with the documented mapping. Introduced by change [`meta-install-referrer`](openspec/changes/meta-install-referrer/).
- **[Session pause](openspec/changes/session-pause/specs/core-events/spec.md):** the `session_pause` event, sent every time the app goes to the background with the session's foreground time so far, so the length of a session is known even when the player never returns. Consent-exempt. Receivers must accept it before producers send it. Introduced by change [`session-pause`](openspec/changes/session-pause/).
- **[Extensibility](openspec/changes/aries-event-spec-v0-1/specs/extensibility/spec.md):** `context` properties, the `custom.*` namespace, reserved names, size limits and version compatibility rules.

### Breaking changes

None (first version).
