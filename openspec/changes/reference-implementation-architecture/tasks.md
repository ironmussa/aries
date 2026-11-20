# Tasks

Prerequisite: group 3 (machine-readable schemas) of change `aries-event-spec-v0-1` must be complete. The SDK types, the collector validation and the metrics fixtures are all generated from or checked against those schemas.

## 1. Monorepo scaffolding

- [x] 1.1 Create the top-level layout `sdk/typescript/`, `bridge/capacitor/`, `collector/`, `metrics/` and `deploy/`, each with a short README, and verify the layout matches the root README
- [x] 1.2 Set up an npm workspace for the TypeScript packages and a Go module for the collector, and verify `npm install` and `go build ./...` succeed from a clean checkout
- [x] 1.3 Add a GitHub Actions workflow that runs lint and tests for every package on pull requests, and verify it passes on the scaffold

## 2. Code generation from schemas

- [x] 2.1 Generate TypeScript types and runtime validators from `spec/v0.1/schema/` into the SDK, and verify the generated code compiles
- [x] 2.2 Add a CI check that fails when generated code is out of date with the schemas, and verify it fails after a deliberate schema edit

## 3. TypeScript SDK core

- [x] 3.1 Implement the envelope builder (UUIDv7 `event_id`, persisted `seq`, identity scopes, `state`, `privacy`) and verify unit tests cover every `event-envelope` scenario that applies to producers
- [x] 3.2 Implement automatic session management (start, 30-minute background timeout, recovered `session_end` on next launch) and verify tests for the session scenarios in `core-events`
- [x] 3.3 Implement one typed public function per core primitive and `tech.*` event, plus `custom.*` events, and verify each emits schema-valid events
- [x] 3.4 Implement the IndexedDB queue and verify with tests that queued events survive a simulated app restart
- [x] 3.5 Implement transport (batching within limits, gzip where available, beacon flush with query-parameter app key, retry rules per response status) and verify tests for every producer scenario in `ingestion-protocol`
- [x] 3.6 Implement development-mode validation that reports violations and rejection reasons in the console, and verify it is excluded from the production build
- [x] 3.7 Add a bundle-size check of 15 KB gzipped to CI and verify the SDK passes it
- [x] 3.8 Document installation and usage in `sdk/typescript/README.md` and verify the quick-start example runs in a browser against the local stack

## 4. Conformance suite

- [x] 4.1 Write language-neutral conformance vectors (inputs and expected events and requests) under `spec/v0.1/conformance/` and verify the TypeScript SDK passes all of them
- [x] 4.2 Document how another SDK runs the suite and verify the instructions work for the TypeScript SDK

## 5. ClickHouse storage

- [x] 5.1 Write versioned migrations for the raw events table, the dead-letter table and a read-only role, and verify they apply cleanly to an empty ClickHouse
- [x] 5.2 Verify that duplicate `event_id` values collapse to one row and that the read-only role cannot insert, update or delete

## 6. Go collector

- [x] 6.1 Implement `POST /v1/batch` with body parsing, gzip, batch limits and CORS, and verify tests for the corresponding `ingestion-protocol` scenarios
- [x] 6.2 Implement app keys (header and query parameter) and pluggable attestation with a Firebase App Check verifier, and verify tests for the authentication scenarios
- [x] 6.3 Implement per-event validation against the schemas, with the specified rejection reasons, and verify tests for the per-event result scenarios
- [x] 6.4 Implement enrichment (`server_ts`, country from IP with the IP discarded) and privacy enforcement (`ad_id` removal, consent rules), and verify tests for the envelope's receiver scenarios
- [x] 6.5 Implement deduplication, asynchronous inserts into ClickHouse and dead-letter writes, and verify an integration test against a ClickHouse container
- [x] 6.6 Package the collector as a minimal container image with configuration through environment variables, and document it in `collector/README.md`

## 7. Capacitor native bridge

- [x] 7.1 Implement durable `install_id` and `seq` storage in SharedPreferences and expose them to the SDK, and verify with unit tests
- [x] 7.2 Implement lifecycle signals, UMP consent state, Install Referrer and the App Check token, and verify with unit tests. UMP consent is read through IAB TCF v2 publisher purposes, so it works with any TCF CMP (`bridge/capacitor`, JVM and TypeScript tests)
- [x] 7.3 Implement adapters that turn AppLovin MAX revenue callbacks into `ad_impression` and Play Billing purchases into `purchase`, and verify the produced events are schema-valid (`AriesMax`, `AriesBilling`; compileOnly, validated with the spec's validator)
- [x] 7.4 Document integration steps for an existing Capacitor app in `bridge/capacitor/README.md`

## 8. Metrics layer (dbt)

- [x] 8.1 Create the dbt project with ClickHouse and DuckDB profiles and staging models over raw events, and verify `dbt build` succeeds on both engines with the shared fixture
- [x] 8.2 Implement the canonical metrics from `metrics-layer`, each with a YAML description and formula, and verify each against hand-computed expected values from the fixture
- [x] 8.3 Implement catalogs as dbt seeds and verify display names apply, raw codes appear when unmapped, and a rename does not split history
- [x] 8.4 Implement the data quality tests and freshness timestamps, and verify a deliberately broken fixture reports failures without stopping the run
- [x] 8.5 Add a CI job that compares every metric between ClickHouse and DuckDB and verify it passes

## 9. Lightdash

- [x] 9.1 Review which Lightdash features live under `packages/backend/src/ee/` and record which ones the reference deployment must not use, in `deploy/lightdash/LICENSING.md`
- [x] 9.2 Verify whether funnel charts and custom visualizations are available in the MIT core, and record the result in the same document
- [x] 9.3 Configure Lightdash to read the dbt project through the read-only ClickHouse role, and verify a designer can open D1 retention with its description without writing SQL
- [x] 9.4 Build starter dashboards (cohort retention pivot with color scale, onboarding funnel, attempt performance and stall, ad fatigue, revenue) and verify they render with fixture data

## 10. Deployment

- [x] 10.1 Write `deploy/docker-compose.yml` with collector, ClickHouse, dbt job, Lightdash and Postgres, and verify an end-to-end smoke test: a batch sent to the collector appears in a Lightdash dashboard after a dbt run
- [x] 10.2 Create the Railway template (5 services, private networking, ClickHouse volume with scheduled backups) and verify a fresh deployment passes the same smoke test. Template `ETgrmx` (`deploy/railway/template.md`); a fresh deployment from it came up with no manual step (bootstrap, Lightdash admin, project and dashboard created by themselves) and passed the smoke test: 155 events accepted, all six starter charts answer
- [x] 10.3 Document backup and restore for ClickHouse and verify a restore into a fresh volume

## 11. Duck vs Bread integration

- [ ] 11.1 Integrate the SDK and bridge into Duck vs Bread in shadow mode next to Firebase and ByteBrew, and verify events from a debug build reach the Railway deployment (requires access to the game repository)
- [ ] 11.2 Map Duck vs Bread codes in catalog files and verify dashboards show readable names
- [ ] 11.3 After two weeks of production data, compare retention, sessions and revenue with Firebase, and record differences and their causes in `docs/reference/duck-vs-bread-shadow-report.md`

## Workflow follow-up

- Archive this change after `aries-event-spec-v0-1` is archived and the shadow comparison is reviewed.
