# Tasks

## 1. Spec

- [x] 1.1 Add `session_pause` to the schema, with a valid example. Verify: `npm test -w spec`.
- [x] 1.2 Add conformance vectors 022 to 025 and update 003, 004 and 012. Document the event in `core-events.md`, `envelope.md`, `glossary.md` and `docs/reference/defaults-review.md`.

## 2. SDKs

- [x] 2.1 TypeScript: emit it, put it first in the beacon and make it consent-exempt. Verify: the SDK and bridge tests.
- [x] 2.2 Unity: emit it and try to flush. Verify: `dotnet test`.

## 3. Collector

- [x] 3.1 Accept the event, also without analytics consent. Verify: `go test ./...`.

## 4. Metrics

- [x] 4.1 Use it in `playtime_sessions` and ignore it in `ad_placement_funnel_daily`. Verify: `metrics/tools/ci.sh`.

## 5. Roll-out

- [ ] 5.1 Deploy the collector, then the metrics.
- [ ] 5.2 Release the SDKs and the bridge, then update the games.
