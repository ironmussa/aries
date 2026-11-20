# Aries Capacitor bridge

An optional Capacitor plugin (Android) that gives the [Aries TypeScript SDK](../../sdk/typescript/) what JavaScript in a WebView cannot provide. Without it, the SDK still works in the WebView, with weaker guarantees.

| Without the bridge | With the bridge |
|---|---|
| The SDK's state (`install_id`, `seq`, session) lives in WebView storage, which Android can clear. The same install then looks new, and event loss can no longer be measured. | The state lives in SharedPreferences, written to disk before the next event is created. |
| Sessions follow the page's `visibilitychange`, which does not always fire when Android stops the app. | Sessions follow Android's `onResume` and `onPause`. |
| No Play Install Referrer: installs are `unknown`. | The Play Install Referrer is read once per install and sent as `install_attribution`. |

Its only native dependency is Google's small Install Referrer library. It does not bring in any ad, billing or analytics SDK.

**Status:**
- Done: durable state, lifecycle and Install Referrer. These are built and unit-tested (JVM tests for the referrer logic, TypeScript tests against the real SDK).
- Not yet verified on a device.
- Planned: adapters for Google UMP consent, App Check, AppLovin MAX revenue and Play Billing purchases. They will take the objects your app already has, so the bridge never forces those SDKs on an app.

## Install

In a Capacitor 8 app:

```sh
npm install @aries/sdk @aries/capacitor
npx cap sync android
```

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
});
await bridge?.attach(aries); // reports the Play Install Referrer
```

Call `attach` on every launch. The SDK sends `install_attribution` once per install, keeps it until analytics consent is granted, and leaves out the raw referrer and `gclid` unless ad consent is granted and the audience is `general`.

### Moving an existing install to the bridge

The SDK reads its state from the store you pass. An app that already ran Aries without the bridge starts a new `install_id` the first time it uses the bridge, because the old one is in WebView storage. Adopt the bridge before the first release with Aries, or accept one new install per existing player.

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
