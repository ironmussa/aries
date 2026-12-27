# Aries Capacitor bridge

An optional Capacitor plugin (Android) that gives the [Aries TypeScript SDK](../../sdk/typescript/) what JavaScript in a WebView cannot provide. Without it, the SDK still works in the WebView, with weaker guarantees.

| Without the bridge | With the bridge |
|---|---|
| The SDK's state (`install_id`, `seq`, session) lives in WebView storage, which Android can clear. The same install then looks new, and event loss can no longer be measured. | The state lives in SharedPreferences, written to disk before the next event is created. |
| Sessions follow the page's `visibilitychange`, which does not always fire when Android stops the app. | Sessions follow Android's `onResume` and `onPause`. |
| No Play Install Referrer: installs are `unknown`. | The Play Install Referrer is read once per install and sent as `install_attribution`. |

Its only native dependency is Google's small Install Referrer library. It does not bring in any ad, billing or analytics SDK.

**Status:**
- Done: durable state (with migration from WebView storage), lifecycle, Install Referrer, consent from IAB TCF v2 (Google UMP and any other TCF CMP), and the AppLovin MAX, Play Billing and App Check adapters. These are built and unit-tested (JVM tests, and TypeScript tests against the real SDK and its validator).
- Not yet verified on a device.

## Install

The packages are published as [GitHub Releases](https://github.com/ironmussa/aries/releases), not on an npm registry. In a Capacitor 8 app, install the `.tgz` of each release (tags `sdk-typescript-v<version>` and `bridge-capacitor-v<version>`):

```sh
npm install --save-exact \
  https://github.com/ironmussa/aries/releases/download/sdk-typescript-v0.2.0/aries-sdk-0.2.0.tgz \
  https://github.com/ironmussa/aries/releases/download/bridge-capacitor-v0.2.0/aries-capacitor-0.2.0.tgz
npx cap sync android
```

Do not run `npm install @aries/sdk` without the URL: the `@aries` scope on the npm registry belongs to someone else.

`cap sync` registers the native plugin (`Aries`). No Android code is needed.

## Use

```ts
import { Aries } from "@aries/sdk";
import { createAriesBridge } from "@aries/capacitor";

const bridge = await createAriesBridge(); // null in a browser or on iOS: the SDK's defaults apply
const aries = await Aries.init({
  endpoint: "https://collector.example.com",
  appKey: "your-public-app-key",
  app: { app_id: "com.example.game", app_version: "1.4.2", store: "google_play" },
  audience: "general",
  store: bridge?.store,
  lifecycle: bridge?.lifecycle,
  getAttestation: bridge?.getAttestation, // App Check, when the app uses it
});
await bridge?.attach(aries); // Install Referrer, plus the native adapters below
```

Call `attach` on every launch. The SDK sends `install_attribution` once per install, keeps it until analytics consent is granted, and leaves out the raw referrer and `gclid` unless ad consent is granted and the audience is `general`. Installs from Meta ads carry the campaign encrypted in `utm_content`. The bridge sends it only inside the raw referrer, so a Meta install gets its campaign, ad set and ad only with ad consent, and only when the collector has the app's key (`ARIES_META_INSTALL_REFERRER_KEYS`, see `collector/README.md`).

### Moving an existing install to the bridge

An app that already ran Aries without the bridge keeps its state. When a key is missing from native storage, the bridge reads it once from the WebView localStorage the SDK used before, copies it, and from then on uses native storage. The install keeps its `install_id`, `seq` and session. The WebView copy is left in place. Pass `createAriesBridge({ legacyStore: null })` to start fresh instead.

## Consent from IAB TCF v2 (Google UMP and other CMPs)

```ts
await bridge?.attach(aries, { tcf: true });
```

With `tcf`, the bridge reads the signals every TCF consent management platform writes on the device: Google UMP, OneTrust, Didomi, Usercentrics and others. It sets the SDK's consent from them, and follows the player's changes live.

- **Publisher purposes.** Aries is your own measurement, not a registered TCF vendor, so the bridge reads `IABTCF_PublisherConsent`. Configure your CMP to ask for publisher purposes; in Google UMP, enable them in AdMob's privacy and messaging settings.
- **Where TCF applies** (`IABTCF_gdprApplies` is 1), each permission needs every one of its purposes. Missing or malformed signals mean no consent.
- **Where it does not apply**, or before any CMP has run, the bridge makes no decision: your `aries.setConsent` stands.
- **Your explicit choice wins.** `bridge.overrideConsent({ analytics, ads })` takes precedence over TCF until `bridge.overrideConsent(null)`.

| Aries permission | What it allows | TCF purposes required (default) |
|---|---|---|
| `analytics` | Gameplay events (the consent-exempt events are always sent) | 1 Store or access information on a device, 8 Measure content performance |
| `ads` | `device.ad_id`, the raw install referrer and `gclid` | 1, 3 Create a personalised ads profile, 4 Use it to select ads, 7 Measure ad performance |

Change them with `attach(aries, { tcf: { analyticsPurposes: [1, 8, 9], adsPurposes: [1, 3, 4, 7] } })`.

> **Not legal advice.** The default mapping is a conservative reading of TCF v2.2, aligned with common practice. Have your privacy or legal counsel confirm it before relying on it for players in the EEA, the UK or Switzerland. A `child` audience never sends advertising data, whatever the consent: the SDK and the collector both enforce it. US state privacy signals (IAB GPP) are not read yet.

## Native adapters

Each adapter is one call from code your app already has. The bridge compiles against these SDKs but does not package them: your app brings its own, and an app without one of them never loads that adapter.

| Adapter | Call it from | Aries event |
|---|---|---|
| AppLovin MAX | `MaxAdRevenueListener.onAdRevenuePaid(ad)`: `AriesMax.adRevenue(ad);` | `ad_impression` with revenue (USD) and its precision. A revenue of -1 (unknown) gives an impression without revenue. |
| Play Billing | Once a purchase is `PURCHASED` and verified: `AriesBilling.purchase(purchase, productDetails, "consumable", "server");` | `purchase`. Play does not say whether a product is consumable, so you pass it; `validation` is `server`, `local` or `none`. `transaction_ref` is `play:` plus the SHA-256 of the purchase token, which never leaves the device. |
| Firebase App Check | Nothing: install your App Check provider (for example Play Integrity) as usual | `getAttestation` returns tokens. The collector verifies them for apps registered with `attestation: firebase_app_check`. |

```java
import io.github.argenisleon.aries.capacitor.AriesMax;

ad.setRevenueListener(maxAd -> AriesMax.adRevenue(maxAd));
```

Events sent before `attach` (for example an impression during startup) are kept natively and delivered when `attach` runs. Send each fact once: if your app already reports purchases to Aries from JavaScript, do not also call `AriesBilling`.

## What the plugin does natively

| Call | Behavior |
|---|---|
| `get`, `set`, `remove` | SharedPreferences file `aries_sdk_state`. `set` uses `commit()`, so the value is on disk before the call returns (plugin calls run off the UI thread). |
| `getLifecycleState`, event `lifecycle` | `foreground` or `background`, from `handleOnResume` and `handleOnPause`. |
| `getInstallReferrer` | Asks Play once and keeps the answer in `aries_install_referrer`:<ul><li>A referrer, an empty referrer, or "not supported" (no Play Store) is final.</li><li>A temporary failure is retried on later launches, 3 attempts in all, each with a 10 s timeout.</li><li>Returns `{available, referrer, clickTs, installTs}`, with timestamps in seconds.</li></ul> |

## Testing the referrer

A sideloaded APK has no Play referrer, so nothing is sent; that is correct. The legacy `INSTALL_REFERRER` broadcast does not reach the Install Referrer API. To test with a real referrer:
1. Upload the app to an internal testing track.
2. Uninstall it, then install it from `https://play.google.com/store/apps/details?id=<your app id>&referrer=utm_source%3Dqa%26utm_campaign%3Daries_test`.
3. Open the app within the hour.

## Development

```sh
npm ci                                   # from the repository root
npm run build                            # the bridge type-checks against the SDK's declarations
npm test -w bridge/capacitor             # TypeScript tests with a fake native plugin
cd bridge/capacitor/android
./gradlew assembleDebug testDebugUnitTest lintDebug   # needs the Android SDK (ANDROID_HOME)
```

The standalone Gradle build compiles against `@capacitor/android` from `node_modules`. Inside an app, Capacitor's generated settings provide it instead.
