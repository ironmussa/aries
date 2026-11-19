# Proposal

## Why

Every game analytics vendor (Firebase, GameAnalytics, ByteBrew, ThinkingData, Unity) ships its own event schema and its own definition of retention, LTV and progression. Studios cannot compare metrics across tools, cannot switch vendors without re-instrumenting, and cannot reuse models such as predictive LTV across games. There is no neutral, open, genre-agnostic standard for game telemetry. Aries v0.1 defines that standard as a specification first, with implementations following from it.

## What Changes

- Introduce the **Aries Event Specification v0.1**: a vendor-neutral, genre-agnostic contract for game telemetry events.
- Define a **common event envelope** carried by every event: identity, ordering, timing, app, device, privacy and a small player-state snapshot.
- Define **8 core event primitives** (session, attempt, economy, ad, purchase, experiment exposure, milestone, onboarding step), each validated against a matrix of 7 reference genres.
- Define an optional **`tech` module** for technical performance (load time, frame rate, memory).
- Define **extensibility rules**: per-game `context` properties, a reserved `custom.*` namespace and a future mechanism for genre profiles.
- Establish the principle that **events record facts and metrics are derived**: concepts such as "stall", "difficulty wall" or "ad saturation" belong to the metrics layer, never to events.
- Establish **Duck vs Bread** (idle merge auto-shooter, HTML5 in a Capacitor Android WebView) as the first reference implementation that validates the spec with production data. It does not shape the core.

Out of scope for v0.1:
- SDK, collector and storage implementations (the spec must remain implementable by any of them).
- The metrics layer (canonical retention, LTV, funnel and stall definitions), predictive models, decisioning, remote config and UA automation.
- Genre profiles (for example an `idle` profile for merge and prestige details).
- A wire-level transport protocol beyond the event document itself.

## Capabilities

### New Capabilities
- `event-envelope`: The common structure every Aries event carries: event identity and deduplication, per-install sequencing for loss detection, client and server time, identity scopes (install, user, session, run, attempt), app and device descriptors, mandatory privacy and audience declaration, and the bounded player-state snapshot.
- `core-events`: The 8 genre-agnostic event primitives and their required and optional properties, the canonical glossary (attempt, run, prestige, currency, item), the optional `tech` module, and the genre validation matrix each primitive must satisfy.
- `extensibility`: How games add their own data without breaking conformance: `context` properties on core events, the `custom.*` event namespace, naming rules, reserved prefixes and the forward-compatibility guarantees between spec versions.

### Modified Capabilities
<!-- None: the project has no existing specs. -->

## Impact

- **New repository content**: specification documents only. No runtime code, APIs or dependencies change in this proposal.
- **Downstream**: SDKs (JavaScript first, for HTML5 and WebView games), the collector, the metrics package and future modules (pLTV, decisioning, LiveOps, UA) will all depend on this contract.
- **Reference implementation**: Duck vs Bread will run Aries in shadow mode next to its existing Firebase and ByteBrew instrumentation, so the derived metrics can be compared with established tools.
- **Governance**: v0.1 is a draft. Breaking changes are allowed until v1.0, after which the forward-compatibility rules in `extensibility` apply.
