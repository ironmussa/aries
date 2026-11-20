# Tasks

## 1. Repository and governance

- [x] 1.1 Add an Apache 2.0 `LICENSE` and a `README.md` stating the project's purpose and draft status, and verify both files exist at the repository root
- [x] 1.2 Write `CONTRIBUTING.md` describing the RFC process for spec changes (proposal through OpenSpec, public review, versioned release) and verify it references this change as the first example
- [x] 1.3 Create `CHANGELOG.md` with a v0.1 entry and verify it links to the three capabilities

## 2. Human-readable specification

- [x] 2.1 Publish `spec/v0.1/envelope.md` from the `event-envelope` capability, with one complete annotated example event, and verify every requirement in the capability is represented
- [x] 2.2 Publish `spec/v0.1/core-events.md` from the `core-events` capability, with a property table per event (name, type, required or optional, allowed values), and verify every event name in the core primitive set appears
- [x] 2.3 Publish `spec/v0.1/extensibility.md` from the `extensibility` capability and verify the reserved names and limits match the spec exactly
- [x] 2.4 Publish `spec/v0.1/glossary.md` from the design glossary and verify every term used in 2.1–2.3 is defined

## 3. Machine-readable schemas

- [x] 3.1 Write JSON Schema (draft 2020-12) for the envelope in `spec/v0.1/schema/envelope.json` and verify it rejects the non-conforming cases listed in the `event-envelope` scenarios
- [x] 3.2 Write one JSON Schema per core event and per `tech.*` event under `spec/v0.1/schema/events/` and verify each accepts its positive scenario examples and rejects its negative ones
- [x] 3.3 Add a schema test suite of valid and invalid example events under `spec/v0.1/examples/` and verify it runs with a single command documented in the README

## 4. Genre conformance

- [x] 4.1 Write one example event sequence per reference genre (match-3, idle, roguelike, battle royale, RPG/gacha, racing, sandbox) under `spec/v0.1/examples/genres/` and verify every sequence passes the schema suite from 3.3
- [x] 4.2 Record any genre where a primitive needed a workaround in `spec/v0.1/genre-matrix.md` and verify each workaround is either resolved in the spec or logged as an open item for v0.2

## 5. Reference implementation mapping

- [x] 5.1 Write `docs/reference/duck-vs-bread-mapping.md` mapping each Duck vs Bread game moment (timed round, upgrade, merge, Doomsday, offline reward, rewarded ad, purchase, remote-config test) to Aries events, and verify every required field has an identified data source in the game or its native plugins
- [x] 5.2 List Duck vs Bread data that falls outside the core in the mapping document as `context` keys or `custom.*` events and verify each name follows the extensibility rules

## 6. Review

- [ ] 6.1 Review the proposed defaults listed in design D13 (session timeout, consent-exempt events, spend tiers, size limits) and verify each is either confirmed or changed in the specs before release. Reviewed in `docs/reference/defaults-review.md`: timeout, spend tiers and limits confirmed; consent-exempt events await a legal decision
- [x] 6.2 Run `openspec validate aries-event-spec-v0-1 --strict` and verify it reports the change as valid

## Workflow follow-up

- Archive the change after review, so the three capabilities move to `openspec/specs/`.
- Tag the repository as `spec-v0.1-draft` once archived.
