# Aries TypeScript SDK

The reference Aries producer for HTML5 games, running in browsers and in WebViews (Capacitor, Cordova). It has no runtime dependencies and weighs about 6 KB gzipped.

It takes care of everything the game should not have to build by hand:

- **Envelope:** UUIDv7 `event_id`, the per-install `seq`, identity scopes, the `state` snapshot and the `privacy` block.
- **Sessions:** `session_start` and `session_end` are automatic, including the 30-minute background timeout and recovery after the operating system kills the app.
- **Attempts and runs:** `attempt_id` and `run_id` are attached to every event while active; an attempt left open by a crash is closed as `interrupted` on the next launch.
- **Consent:** without analytics consent only `session_start`, `session_end` and `purchase` are sent; the advertising ID is sent only with ad consent and a general audience.
- **Delivery:** events are persisted in IndexedDB, sent in gzip batches of up to 500 events, retried with exponential backoff, and flushed with a beacon when the page is hidden.

## Quick start

```ts
import { Aries } from "@aries/sdk";

const aries = await Aries.init({
  endpoint: "https://collector.example.com",
  appKey: "your-public-app-key",
  app: { app_id: "com.example.game", app_version: "1.4.2", store: "google_play" },
  audience: "general", // "mixed" or "child" for child-directed games
});

// Call after your consent flow (for example Google UMP). Until then, only
// consent-exempt events are sent.
aries.setConsent({ analytics: true, ads: false });

// A timed round
aries.attemptStart({ stage: 14 });
aries.currencyChange({ currency_id: "gold", direction: "gain", amount: 50, balance_after: 1250, reason: "round_reward" });
aries.attemptEnd({ result: "timeout", completion: 0.74, score: 15230 });

// Game-specific data
aries.track("custom.round_physics_summary", { shots: 120, hits: 98 });
```

## API

| Method | Event |
|---|---|
| `attemptStart(context?)` → `attempt_id` | `attempt_start` |
| `attemptEnd({ result, completion?, score?, rank?, rank_total?, duration_ms? })` | `attempt_end` (duration defaults to the time since `attemptStart`) |
| `currencyChange(props)` | `currency_change` |
| `itemChange(props)` | `item_change` |
| `adOffer(props)`, `adImpression(props)`, `adReward(props)` | `ad_offer`, `ad_impression`, `ad_reward` |
| `offerShown(props)` | `offer_shown` |
| `purchase(props, { usdValue? })` | `purchase` (updates the spend tier; pass `usdValue` for non-USD prices) |
| `experimentExposure(props)` | `experiment_exposure`, at most once per variant per session |
| `milestone(props)` | `milestone`; with `milestone_type: "prestige"` it also starts a new run |
| `onboardingStep(props)` | `onboarding_step` |
| `techLoad(props)`, `techPerformance(props)` | `tech.load`, `tech.performance` |
| `track("custom.<name>", props)` | a custom event |
| `flush()` | sends queued events now |

Player state: `setConsent`, `setUserId`, `setAdId`, `setEntitlements`, `setPlayerLevel`, and `setRunNumber` (to align the run counter with an existing prestige count). Property names and types follow [core-events.md](../../spec/v0.1/core-events.md); the TypeScript types are generated from the JSON Schemas.

## Configuration

| Option | Default | Description |
|---|---|---|
| `endpoint`, `appKey` | required | Collector URL and public app key. |
| `app` | required | `app_id`, `app_version`, `store` and optional `build`. |
| `audience` | required | `general`, `mixed` or `child`. |
| `consent` | no consent | Initial consent; update it with `setConsent`. |
| `device` | detected | `platform` and `runtime`. Capacitor apps are detected as `webview`. |
| `prestige` | off | Enables run tracking: `{ initialRunNumber?: number }`. |
| `sessionTimeoutMs` | 30 minutes | A different value is declared on every `session_start`. |
| `flushIntervalMs` | 15000 | Periodic delivery; 0 disables it. |
| `flushAtEvents` | 50 | Deliver as soon as this many events are waiting. |
| `getAttestation` | none | Returns a platform attestation token, such as Firebase App Check. |
| `debug` | false | Logs collector rejections and SDK warnings. |
| `validator` | none | Development-only schema validation (below). |

## Development validation

`@aries/sdk/dev` validates every event against the specification and prints violations in the console. It is about 20 KB gzipped, so keep it out of production builds:

```ts
import { devValidator } from "@aries/sdk/dev";

const aries = await Aries.init({ ...config, debug: true, validator: import.meta.env.DEV ? devValidator : undefined });
```

A build check (`npm run size`) fails if the validator ends up in the production entry or if the SDK grows beyond 15 KB gzipped.

## Development

```sh
npm install           # from the repository root
npm run generate      # regenerate types and validator after a schema change
npm test              # unit tests and the bundle-size check
npm run lint          # type check and generated-code freshness
```
