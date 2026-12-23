# Aries TypeScript SDK

The reference Aries producer for HTML5 games, running in browsers and in WebViews (Capacitor, Cordova). It has no runtime dependencies and weighs about 6 KB gzipped.

It takes care of everything the game should not have to build by hand:

- **Envelope:** UUIDv7 `event_id`, the per-install `seq`, identity scopes, the `state` snapshot and the `privacy` block.
- **Sessions:** `session_start`, `session_pause` (every time the app goes to the background, with the foreground time so far) and `session_end` are automatic, including the 30-minute background timeout and recovery after the operating system kills the app.
- **Attempts and runs:** `attempt_id` and `run_id` are attached to every event while active; an attempt left open by a crash is closed as `interrupted` on the next launch.
- **Consent:** without analytics consent only `session_start`, `session_pause`, `session_end` and `purchase` are sent; the advertising ID is sent only with ad consent and a general audience.
- **Delivery:** events are persisted in IndexedDB, sent in gzip batches of up to 500 events, retried with exponential backoff, and flushed with a beacon when the page is hidden.

## Install

The SDK is published as a [GitHub Release](https://github.com/ironmussa/aries/releases) (tag `sdk-typescript-v<version>`), not on an npm registry:

```sh
npm install --save-exact https://github.com/ironmussa/aries/releases/download/sdk-typescript-v0.2.0/aries-sdk-0.2.0.tgz
```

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

### Several games on one web origin

Browsers share storage between all pages of an origin (`https://games.example.com/a` and `/b`). The SDK keeps each `app_id` apart: the first game to start on an origin uses the storage names `aries`, and any other uses `aries:<app_id>`. If you pass your own `store` or `queue`, give each game a different name.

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
| `installAttribution(props)` | `install_attribution`, at most once per `source` and `provider` for an install; waits for analytics consent (see [Install attribution](#install-attribution)) |
| `techLoad(props)`, `techPerformance(props)` | `tech.load`, `tech.performance` |
| `track("custom.<name>", props)` | a custom event |
| `flush()` | sends queued events now |

Player state: `setConsent`, `setUserId`, `setAdId`, `setEntitlements`, `setPlayerLevel`, and `setRunNumber` (to align the run counter with an existing prestige count). Property names and types follow [core-events.md](../../spec/v0.1/core-events.md); the TypeScript types are generated from the JSON Schemas.

## Install attribution

Report where the install came from whenever your game learns it, on every launch if that is simpler: the SDK sends `install_attribution` once per `source` and `provider`, keeps it until analytics consent is granted, and drops `referrer` and `click_id` unless ad consent is granted and the audience is `general`. Aries does not match ads to installs; it records what the store or your MMP reports. The field mapping is in [core-events.md](../../spec/v0.1/core-events.md#install_attribution).

```ts
import type { InstallAttributionProperties } from "@aries/sdk";

// Google Play Install Referrer (read natively, for example by the Capacitor bridge).
function fromPlayReferrer(referrer: string, clickSeconds?: number, installSeconds?: number): InstallAttributionProperties | null {
  if (!referrer) return null; // empty: unknown, never organic
  const q = new URLSearchParams(referrer);
  if (q.get("utm_medium") === "organic") return { source: "organic", network: q.get("utm_source") ?? undefined, medium: "organic" };
  const props: InstallAttributionProperties = { source: "play_referrer", referrer };
  const set = (key: "network" | "medium" | "campaign" | "adgroup" | "creative" | "click_id", param: string) => {
    const v = q.get(param);
    if (v) props[key] = v;
  };
  set("network", "utm_source");
  set("medium", "utm_medium");
  set("campaign", "utm_campaign");
  set("adgroup", "utm_term");
  set("creative", "utm_content");
  set("click_id", "gclid");
  if (clickSeconds) {
    props.touch_ts = clickSeconds * 1000;
    props.touch_type = "click";
  }
  if (installSeconds) props.install_begin_ts = installSeconds * 1000;
  return props;
}

// AppsFlyer conversion data (onConversionDataSuccess).
function fromAppsFlyer(d: Record<string, string | undefined>): InstallAttributionProperties {
  if (d.af_status === "Organic") return { source: "organic" };
  return {
    source: "mmp", provider: "appsflyer",
    network: d.media_source, campaign: d.campaign, campaign_id: d.campaign_id,
    adgroup: d.adset, adgroup_id: d.adset_id, creative: d.ad, creative_id: d.ad_id,
    referrer: JSON.stringify(d).slice(0, 2048),
  };
}

const fromPlay = fromPlayReferrer("utm_source=google&utm_medium=cpc&utm_campaign=launch_us&gclid=abc", 1763579400);
if (fromPlay) aries.installAttribution(fromPlay);
aries.installAttribution(fromAppsFlyer({ af_status: "Non-organic", media_source: "unityads_int", campaign: "UA_Android_US" }));
```

Adjust works the same way with `provider: "adjust"` and its `network`, `campaign`, `adgroup` and `creative` (`source: "organic"` when the network is `Organic`). Fields left `undefined` are dropped by the SDK, so a provider's missing values can be passed as they are.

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
