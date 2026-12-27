# Proposal

## Why

`session_end` is sent only when the app comes back to the foreground after the inactivity timeout, or on the next launch. A player who leaves and never returns never sends it, so the length of the most interesting sessions, the last ones, is a guess: the metrics layer counts from `session_start` to the last event, which misses the time after that event and includes short background periods (issue #43).

## What Changes

- **New event `session_pause`.** A producer emits it every time the app goes to the background, with the session's foreground time so far. The session goes on if the player returns in time, and `session_end` does not change.
- **Delivery.** The TypeScript SDK puts it first in the page-hide beacon, whose size is limited. The Unity SDK tries to send its queue when the app goes to the background.
- **Consent.** `session_pause` joins the consent-exempt events, with the same data as `session_end`.
- **Play time.** `playtime_sessions` uses `session_end`, then the largest `session_pause` of the session, then the old estimate.
- **Post-ad exits.** `ad_placement_funnel_daily` ignores `session_pause`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `core-events`: the session primitive gains `session_pause`.
- `event-envelope`: `session_pause` is consent-exempt.
- `metrics-layer`: how play time and post-ad exits treat a pause.

## Impact

- **Spec:** schema, example, conformance vectors 022 to 025, and vectors 003, 004 and 012, which now expect the pause.
- **SDKs, collector and metrics:** as above. No storage migration.
- **Roll-out order:** collector first, then the SDK release, then the game. A collector without this change rejects the event as unknown.
- **Volume:** one more small event per move to the background.
- **Privacy:** no new kind of data, but the exempt list is still waiting for a legal decision (`docs/reference/defaults-review.md`).
