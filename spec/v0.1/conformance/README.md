# Aries v0.1: Producer conformance suite

> Draft. Any Aries SDK, in any language, proves it conforms to the producer requirements by passing every vector in [`vectors/`](vectors/). The TypeScript SDK runs them in [`sdk/typescript/test/conformance.test.ts`](../../../sdk/typescript/test/conformance.test.ts).

Each vector is a JSON file describing a situation (configuration, scripted steps and collector responses) and what the producer must emit.

## Running the suite for a new SDK

1. Build a test harness for your SDK with four controllable parts:
   - a **clock** that only moves when told to;
   - a **lifecycle** source you can switch between foreground and background;
   - **persistent storage** that survives a simulated restart;
   - a **fake collector** that records HTTP requests and answers with the vector's responses.
2. For every vector, create a producer with the default configuration below plus the vector's `config`, run its `steps` in order, then compare the result with `expect`.
3. Also validate every emitted event against [`../schema/event.json`](../schema/event.json).

The TypeScript runner is about 150 lines and can serve as a template.

## Default configuration

| Setting | Value |
|---|---|
| Clock at start | `1763580000000` (Unix ms) |
| `endpoint` | `https://collector.test` |
| App key | `conformance-key` (bound to `$app_key`) |
| `app` | `{ "app_id": "com.example.conformance", "app_version": "1.0.0", "store": "google_play" }` |
| `device` | `{ "platform": "android", "runtime": "webview" }` |
| `audience` | `general` |
| `consent` | `{ "analytics": true, "ads": true }` |
| Session timeout | 30 minutes |
| Automatic delivery | off: events are sent only by the `flush` step |

A vector's `config` may override `consent`, `audience` and `prestige` (`{ "initial_run_number": n }`, which enables run tracking).

## Collector responses

By default the fake collector answers every request with `200` and accepts all events. `responses` lists answers for the first requests, in order:

| Entry | Meaning |
|---|---|
| `{ "status": 401 }` | Answer with that status (also `400`, `413`, `429`, `5xx`). |
| `{ "status": 429, "headers": { "Retry-After": "60" } }` | Status with response headers. |
| `{ "status": 200, "reject_first": "schema_violation" }` | `200`, listing the first event of the batch as rejected with that reason. |

## Steps

| Step | Meaning |
|---|---|
| `{ "op": "advance", "ms": n }` | Move the clock forward. |
| `{ "op": "background" }` / `{ "op": "foreground" }` | Change the lifecycle state. |
| `{ "op": "relaunch", "after_ms": n }` | The operating system kills the app (no events are emitted), the clock moves forward, and a new producer starts with the same persistent storage. |
| `{ "op": "flush" }` | Ask the producer to deliver queued events now. |
| `{ "op": "repeat", "times": n, "step": { … } }` | Run a step `n` times. |
| `{ "op": "<event>", "props": { … } }` | Record a core event: `attempt_start`, `attempt_end`, `currency_change`, `item_change`, `ad_offer`, `ad_impression`, `ad_reward`, `offer_shown`, `purchase` (optional `usd_value`), `experiment_exposure`, `milestone`, `onboarding_step`, `tech_load`, `tech_performance`. |
| `{ "op": "install_attribution", "props": { … } }` | Report an install's attribution (the producer decides when to send it, and drops repeats). |
| `{ "op": "custom", "name": "custom.x", "props": { … } }` | Record a custom event. |
| `{ "op": "set_consent" \| "set_user_id" \| "set_ad_id" \| "set_entitlements" \| "set_player_level" \| "set_run_number", "value": … }` | Change player state. |

Producer behaviors the vectors rely on:
- `attempt_start` accepts an optional `context`; `attempt_end` without `duration_ms` measures the time since `attempt_start`.
- `session_start`, `session_pause` and `session_end` are emitted automatically.

## Expectations

| Key | Meaning |
|---|---|
| `events` | The complete, ordered list of events created (delivered and still queued, ordered by `seq`). Each entry is a **partial match**: only the listed fields are checked. |
| `requests` | The complete, ordered list of HTTP requests. Entries may check `path`, `headers` (subset), `event_count` and the `status` the collector returned. |
| `queued_after` | Number of events still queued after the last step. |

Matching rules inside an entry:
- A string starting with `$` is a **binding**. The first time it appears it captures the actual value; every later use must be equal, and two different bindings must hold different values. Example: `"session_id": "$s1"` in two events means both belong to the same session.
- `{ "$offset": "$t0", "ms": n }` must equal the value bound to `$t0` plus `n`.
- `"absent": ["device.ad_id"]` lists dotted paths that must not exist.
- Any other value must be equal (arrays and scalars compare exactly; objects compare field by field).

## Vectors

| Vector | Requirement |
|---|---|
| `001-first-launch` | First session has `first_open` true and `seq` 1 |
| `002-sequence-across-restart` | `seq` is continuous across restarts; `install_id` is stable |
| `003-short-interruption` | A short background period keeps the session |
| `004-long-interruption` | A long background period ends the session at the time it was hidden |
| `005-recovered-session-end` | `session_end` is recovered after the app is killed |
| `006-attempt-interrupted` | An attempt left open by a kill ends as `interrupted` |
| `007-attempt-scope` | `attempt_id` appears exactly on events created during an attempt |
| `008-consent-exempt` | Without analytics consent only exempt events are created |
| `009-ad-id-general` | The advertising ID requires ad consent |
| `010-ad-id-child` | A child audience never sends the advertising ID |
| `011-prestige-run` | Prestige belongs to the old run; a new run follows |
| `012-experiment-once-per-session` | One exposure per variant per session |
| `013-spend-tier` | Only validated purchases move the spend tier |
| `014-batch-limit` | At most 500 events per request, sent to `/v1/batch` with the app key |
| `015-rejected-not-resent` | Rejected events are never resent |
| `016-unauthorized-pause` | A 401 pauses delivery for at least one hour |
| `017-retry-after` | `Retry-After` is respected |
| `018-split-on-413` | A 413 splits the batch |
| `019-attribution-after-consent` | Attribution waits for analytics consent, then is sent |
| `020-attribution-once-per-source` | One `install_attribution` per source and provider, across restarts |
| `021-attribution-raw-needs-ad-consent` | Raw referrer and click id need ad consent |
| `022-session-pause-no-return` | Going to the background emits `session_pause` at once |
| `023-session-pause-accumulates` | Pauses carry the session's accumulated foreground time |
| `024-session-pause-consent-exempt` | `session_pause` needs no analytics consent |
| `025-session-pause-then-killed` | `session_end` is still recovered after a pause |
