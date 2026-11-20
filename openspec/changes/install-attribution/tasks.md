# Tasks

## 1. Spec and schema

- [x] 1.1 Add `spec/v0.1/schema/events/install_attribution.json`:
  - `source` enum with `source_detail` required for `other`, and `provider` required for `mmp`.
  - The normalized fields, `touch_type` enum, `touch_ts` and `install_begin_ts`, `referrer` (≤ 2048 characters), `click_id` and `context`. No other keys are allowed.
  - Verify: `npm test` passes the existing suite.
- [x] 1.2 Add examples and conformance vectors:
  - Valid: play referrer, MMP, organic and other.
  - Invalid: `mmp` without `provider`, `other` without `source_detail`, an unknown key, and a `referrer` over 2048 characters.
  - Verify: `npm test` accepts every valid example and rejects every invalid one.
- [x] 1.3 Update `spec/v0.1/core-events.md` (new Acquisition section, mapping table, organic detection), `glossary.md` and `genre-matrix.md`, and change the primitive count from 8 to 9 wherever it is stated. Verify: `npm run lint` passes, and `grep -rn "8 core\|8 genre-agnostic primitives" spec/` returns nothing.
- [x] 1.4 Add the `referrer` and `click_id` removal rule to the privacy rules and receiver obligations in `spec/v0.1/envelope.md`, next to `device.ad_id`. Verify: the doc lists the rule, and `npm run lint` passes.

## 2. TypeScript SDK

- [x] 2.1 Regenerate `sdk/typescript/src/generated/` from the schema. Verify: `npm test` in `sdk/typescript`, including `generated.test.ts`, passes, and `InstallAttributionProperties` is exported.
- [x] 2.2 Add `installAttribution(props)`:
  - Persist emitted `source` and `provider` pairs in the `KeyValueStore`.
  - Queue the event while `consent.analytics` is `false` and send it once consent is granted.
  - Drop `referrer` and `click_id` client-side when ad consent or the audience does not allow them.
  - Verify with unit tests: at most once per pair across a simulated restart; sent after consent changes from `false` to `true`; raw fields absent without ad consent.
- [x] 2.3 Document the method in `sdk/typescript/README.md`, with the Play referrer, AppsFlyer and Adjust mapping examples. Verify: the README examples type-check (`npm run lint`).

## 3. Collector

- [x] 3.1 Sync the schemas (`go generate ./internal/validate`) and add a validation test for `install_attribution`. Verify: `go test ./internal/validate`.
- [x] 3.2 Remove `properties.referrer` and `properties.click_id` from `install_attribution` without ad consent or outside the `general` audience, where `device.ad_id` is removed in `internal/ingest/ingest.go`. Verify with handler tests (in-memory store, like the `device.ad_id` test) for both conditions and for allowed consent, plus the full collector suite against the local ClickHouse used by CI.

## 4. Metrics layer

- [x] 4.1 Add `stg_install_attributions` and the `install_attribution` model: one row per install, with source precedence `mmp` > `play_referrer` > `other` > `organic` and the earliest `server_ts` within a source. Verify: `dbt build` on DuckDB and ClickHouse, with a uniqueness test on `(app_id, install_id)`.
- [x] 4.2 Add `attribution_source`, `network` and `campaign` to `installs`, with `unknown` for installs without attribution, and add `retention_by_attribution` and `revenue_by_attribution` (the split; `retention` and `revenue_daily` keep their grain, see design decision 7). Verify: the existing hand-computed fixture values are unchanged, and the split values sum to them.
- [x] 4.3 Extend `metrics/fixtures/events.jsonl` with installs for each source, for `unknown`, for an MMP and Play disagreement, and for a late attribution. Add hand-computed expected values. Verify: the fixture test passes, and both engines give identical results.
- [x] 4.4 Document the new columns and the precedence rule in `metrics/models/core/schema.yml`, including that recent days' split is provisional. Verify: `dbt docs generate` succeeds and Lightdash compiles and deploys the explores (`lightdash deploy` in the smoke test).
- [x] 4.5 Add an "Installs and D7 retention by campaign" chart to the *Aries overview* dashboard. Verify: `deploy/smoke_test.py` passes, with the new chart returning rows for the fixture.

## 5. Capacitor bridge (task 7.2 of `reference-implementation-architecture`)

- [ ] 5.1 Read the Google Play Install Referrer once per install, persist the response (referrer, click and install-begin timestamps), and expose it to the SDK until acknowledged. Retry a bounded number of times on later launches when the service is unavailable. Verify on a developer machine, since the Android build is blocked here:
  - Unit tests of the parsing and persistence.
  - An install from a Play internal testing link with a `referrer` parameter produces one event. The legacy `INSTALL_REFERRER` broadcast does not reach the Install Referrer API.

## 6. Duck vs Bread (`67Bits/GZ-10-26`, branch `aries-shadow`; ask before writing)

- [ ] 6.1 In `GameTelemetryPlugin.java`, add `getInstallReferrer()`, which reads the Install Referrer once with the library already declared in `build.gradle`, keeps the answer, and returns it on every launch. It is a method JavaScript calls, rather than a notification, so an answer is not lost when JavaScript is not listening yet; the SDK deduplicates. Verify: the app compiles, and a debug build logs `install referrer resolved` once, not again after a restart (developer machine).
- [x] 6.2 Map the notification in `src/platform/aries-telemetry.js` to `installAttribution()` (Play referrer UTM parsing, `organic` only on `utm_medium=organic`). Verify: a new case in `tests/aries-telemetry.test.mjs` passes.
- [ ] 6.3 Device check: install through a Play internal testing link with a `referrer` (see `docs/aries-integration.md`) and confirm that `install_attribution` reaches the Railway collector with the expected `network` and `campaign`, and without `referrer` or `click_id` (the game sends `consent.ads` `false`). Evidence: a ClickHouse query result in `production/qa/evidence/`.

## Workflow follow-up

- Archive `aries-event-spec-v0-1` and `reference-implementation-architecture` before archiving this change: its deltas modify `core-events` and `metrics-layer`, which those changes create.
- Then mark task 7.2 of `reference-implementation-architecture` as covered by group 5, for its Install Referrer part.
