# Aries

**An open, genre-agnostic standard for game telemetry.**

> **Status: draft (v0.1).** The specification is under active design. Breaking changes are allowed until v1.0.

Every game analytics vendor defines its own event schema and its own meaning of retention, LTV and progression. Studios cannot compare metrics across tools, cannot switch vendors without re-instrumenting their games, and cannot reuse models across titles.

Aries defines a neutral contract for game telemetry that any engine, SDK, collector or warehouse can implement:

- **Event specification.** A common envelope and 9 core event primitives (session, attempt, economy, ad, purchase, experiment exposure, milestone, onboarding step, acquisition), validated against 7 reference genres.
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
| `spec/v0.1/` | The human-readable specification ([envelope](spec/v0.1/envelope.md), [core events](spec/v0.1/core-events.md), [extensibility](spec/v0.1/extensibility.md), [glossary](spec/v0.1/glossary.md)), JSON Schemas and example events |
| `sdk/typescript/` | TypeScript SDK for HTML5 games (browsers and WebViews) |
| `sdk/unity/` | Unity SDK (UPM package, C#, zero external dependencies) |
| `bridge/capacitor/` | Optional Capacitor plugin (Android) that feeds native data to the SDK |
| `collector/` | Go collector implementing the ingestion protocol |
| `metrics/` | dbt package with the canonical metrics |
| `deploy/` | `docker-compose` and Railway deployment |
| `docs/` | Reference implementation notes |
| `openspec/` | Change proposals, designs and requirement specs ([OpenSpec](https://github.com/Fission-AI/OpenSpec)) |

## Validating events

The JSON Schemas in `spec/v0.1/schema/` are the machine-readable form of the specification. Validate any event against `spec/v0.1/schema/event.json`, which dispatches to the schema for its `event_name`.

To run the schema test suite (Node.js 20 or later):

```sh
cd spec && npm install && npm test
```

The suite checks that every example in `spec/v0.1/examples/valid/` passes, that the 7 reference-genre sequences in `spec/v0.1/examples/genres/` are valid and well ordered, that every case in `spec/v0.1/examples/invalid/` (a valid event plus an RFC 6902 JSON Patch) is rejected, and that every event schema has at least one valid example.

Schemas cover structure only. Receiver behaviors such as deduplication, setting `server_ts`, removing `device.ad_id` and dropping events without consent are tested in the collector.

## Reference implementation

The first reference implementation is being built for an HTML5 game packaged with Capacitor for Android: a TypeScript SDK, a Go collector, ClickHouse storage, a dbt metrics package and Lightdash dashboards. See `openspec/changes/reference-implementation-architecture/`.

### Deploy

[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/new/template/ETgrmx)

The template deploys the whole stack with no manual step; it asks only for the dashboard admin's email. Edit `ARIES_APPS` on the `collector` service to register your game's app id. What it contains: [deploy/railway/template.md](deploy/railway/template.md). To run the same stack anywhere with Docker: [deploy/](deploy/).

## Skills for AI agents

Skills for Claude Code (and other agents that read `SKILL.md`) live in [`.agents/skills/`](.agents/skills/):

| Skill | What it does |
|---|---|
| [`aries-integrate`](.agents/skills/aries-integrate/SKILL.md) | Adds Aries to a game (HTML5/Capacitor or Unity): installs the SDK from GitHub Releases, registers the app in the collector, maps the game's events, tests them against the schemas and verifies they arrive. Also updates a game to a new release. |
| [`aries-player-report`](.agents/skills/aries-player-report/SKILL.md) | Writes a player behavior report from a game's Aries metrics (needs the `aries` MCP server). |

They load automatically when Claude Code runs in this repository. To use one in a game's repository, copy it into the game's `.claude/skills/`:

```sh
npx degit ironmussa/aries/.agents/skills/aries-integrate .claude/skills/aries-integrate
```

Then ask, for example, "integrate Aries into this game".

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[Apache License 2.0](LICENSE).
