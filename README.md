# Aries

**An open, genre-agnostic standard for game telemetry.**

> **Status: draft (v0.1).** The specification is under active design. Breaking changes are allowed until v1.0.

Every game analytics vendor defines its own event schema and its own meaning of retention, LTV and progression. Studios cannot compare metrics across tools, cannot switch vendors without re-instrumenting their games, and cannot reuse models across titles.

Aries defines a neutral contract for game telemetry that any engine, SDK, collector or warehouse can implement:

- **Event specification.** A common envelope and 8 core event primitives (session, attempt, economy, ad, purchase, experiment exposure, milestone, onboarding step), validated against 7 reference genres.
- **Ingestion protocol.** How SDKs deliver events to collectors.
- **Metrics layer.** Canonical definitions of retention, funnels, attempt performance, ad fatigue and revenue.

## Principles

- **Specification first.** Implementations follow the contract, never the other way round.
- **Genre-agnostic core.** Game-specific data goes in `context` properties or `custom.*` events.
- **Events are facts, metrics are derived.** Concepts such as "stall" or "ad saturation" are computed from events, not emitted by games.
- **Privacy in the contract.** Audience and consent travel with every event and are enforced by receivers.

## Repository layout

| Path | Contents |
|---|---|
| `spec/` | The human-readable specification, JSON Schemas and examples |
| `openspec/` | Change proposals, designs and requirement specs ([OpenSpec](https://github.com/Fission-AI/OpenSpec)) |

## Reference implementation

The first reference implementation is being built for an HTML5 game packaged with Capacitor for Android: a TypeScript SDK, a Go collector, ClickHouse storage, a dbt metrics package and Lightdash dashboards. See `openspec/changes/reference-implementation-architecture/`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[Apache License 2.0](LICENSE).
