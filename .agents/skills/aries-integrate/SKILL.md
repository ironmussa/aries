---
name: aries-integrate
description: Add Aries telemetry to a game (HTML5/Capacitor or Unity) — install the SDK from GitHub Releases, register the app in the collector, map the game's existing events to Aries events, test them against the schemas and verify they arrive. Use when asked to integrate, instrument or add Aries to a game, or to update a game to a new Aries release.
---

# Integrate Aries into a game

Aries runs in **shadow mode** beside the game's current analytics: the game keeps sending what it sends today, and every fact is also sent to Aries, under the same consent, so the two can be compared. The SDK READMEs are the API reference; this skill is the order of work and the traps learned on the first integration (Duck vs Bread).

- TypeScript SDK: [`sdk/typescript/README.md`](../../../sdk/typescript/README.md)
- Capacitor bridge (Android): [`bridge/capacitor/README.md`](../../../bridge/capacitor/README.md)
- Unity SDK: [`sdk/unity/README.md`](../../../sdk/unity/README.md)
- Event properties: [`spec/v0.1/core-events.md`](../../../spec/v0.1/core-events.md)

When the game's repository is not this one, read those files at `https://github.com/ironmussa/aries/blob/main/<path>`.

**Updating** a game already on Aries: go to step 3 and use the newest releases, then steps 6 and 7.

## 1. Survey the game

Find and write down, with file paths:

- **Engine and target:** HTML5 in a browser, HTML5 in Capacitor (Android), or Unity.
- **The telemetry seam:** the one function or sink every analytics event already passes through (Firebase, GameAnalytics, a custom sink). Aries hooks there, so a single place feeds it.
- **Consent:** where the game learns analytics and ad consent (UMP, a TCF CMP, its own dialog).
- **Ads and purchases:** the ad SDK's revenue callback and the billing flow, and the gate the game already applies before reporting revenue (for example "release builds only").
- **The event list:** every event name the game sends, with its parameters.
- **Debug vs release:** how the code tells a test build from a player build.

Done when each bullet has an answer or an explicit "none".

## 2. Register the app in the collector

The collector accepts an event only when its `app.app_id` matches the app registered for the key it came with: **one key, one app id**. Register two apps in the collector's `ARIES_APPS` (on Railway: the `collector` service → Variables), then redeploy it:

```json
[
  {"key": "<public key>",       "app_id": "com.studio.game"},
  {"key": "<public debug key>", "app_id": "com.studio.game.debug"}
]
```

Test builds send with the debug key and app id, so test sessions never count as players. Keys are public (they ship inside the game): commit them in the game's config. Editing the collector is the owner's action; ask for the endpoint and both keys.

Done when you hold the endpoint, the release key and app id, and the debug key and app id.

## 3. Install the packages

Aries is published as **GitHub Releases** of `ironmussa/aries`, never on the npm registry: the `@aries` scope on npmjs belongs to someone else, so a bare `npm install @aries/sdk` installs a stranger's package. List the releases with `gh release list --repo ironmussa/aries` and take the newest of each tag.

- **HTML5:** `npm install --save-exact <url of aries-sdk-<v>.tgz>` from release `sdk-typescript-v<v>`.
- **Capacitor (Android):** add `<url of aries-capacitor-<v>.tgz>` from `bridge-capacitor-v<v>` in the same command, then `npx cap sync android`. Cap sync registers the `Aries` plugin and links its Java module; leave `MainActivity` without a `registerPlugin` for it (a second registration creates a second plugin instance).
- **Unity:** add `"com.aries.sdk": "https://github.com/ironmussa/aries.git#sdk-unity-v<v>"` to `Packages/manifest.json`. That tag holds the package with its `.meta` files; a `?path=/sdk/unity` URL on a branch has none and Unity ignores the scripts.

Add an update script or document the command, so the next update is one step (Duck vs Bread: `npm run aries:update`). Aries code, Java included, is fixed in this repository and released; edits inside `node_modules` are lost on the next install.

Done when the game builds with the packages resolved from the release URLs and the lockfile records them.

## 4. Initialize

- **Config in data, off by default:** endpoint, keys, app ids, `audience` and an `enabled` flag live in the game's external config, not in code.
- **Load lazily (HTML5):** `await import("@aries/sdk")` (and `@aries/capacitor`) only when Aries is enabled, so the SDK stays out of the startup bundle.
- **Pick the app by build:** release builds use the release key and app id; test builds use the debug pair, or send nothing when it is missing.
- **Capacitor:** create the bridge before `Aries.init` and pass its `store` and `lifecycle`; call `attach` on every launch. Existing installs keep their `install_id` (the bridge migrates WebView storage once).
- **Consent:** start with the consent the game already holds and forward every change with `setConsent`. `ads` stays `false` unless the game collects ad consent.

Done when a test build starts Aries with the debug app and a player build with the release app.

## 5. Map the events

Write the mapping table (game event → Aries event, with each property's source) following [MAPPING.md](MAPPING.md), and show it to the owner before writing the code. Every game event lands in exactly one row: a core event or `custom.<name>`.

Then implement it at the telemetry seam from step 1: a **tee** that passes each event to the existing sink first, unchanged, then translates it for Aries. Revenue goes through the same gate the game already applies (on Capacitor, call `AriesMax.adRevenue` / `AriesBilling.purchase` next to the existing revenue report).

Done when every row of the table is implemented and the existing sink receives byte-for-byte what it received before.

## 6. Test against the schemas

In the game's unit tests, build the SDK with `devValidator` from `@aries/sdk/dev` (Unity: the conformance tests in `sdk/unity/DotNetTests` show the pattern) and assert that a representative run of game events produces conforming Aries events: one test per mapping row, plus consent (nothing but consent-exempt events before consent) and the unchanged existing sink. Keep `@aries/sdk/dev` out of the production bundle.

Done when the tests pass, and break when a mapping row is deliberately broken.

## 7. Verify on a device

Install a test build, play through a session (start, an attempt, a reward, an ad if any), then read `live_events` from the `aries` MCP server for the debug app id: every mapped event appears and **rejections are zero**. A rejection names its reason; fix the mapping, not the collector. Keep a screenshot of the game running as evidence.

Done when `live_events` shows the session's events with no rejections.

## 8. Document

In the game's repository, write an integration doc: what changed (files), the mapping table, how to enable it, how to update Aries (steps of section 3), and what is still unverified. Export display names for items, currencies, placements and products as a catalog CSV and give it to the metrics service as `ARIES_CATALOG_CSV`.

Done when someone who never saw the integration can update Aries and add a new event from the doc alone.
