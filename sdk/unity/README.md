# Aries Unity SDK

The Aries v0.1 telemetry producer for Unity (2021.3 LTS and newer). It has **zero external dependencies** (no Newtonsoft.Json required), works on Mono, IL2CPP, Android, iOS, Desktop, Consoles, and WebGL, and passes the full Aries v0.1 producer conformance suite.

It handles everything the game should not have to build by hand:

- **Envelope:** RFC 9562 UUIDv7 `event_id`, per-install monotonic `seq`, identity scopes, `state` snapshot, and `privacy` block.
- **Sessions:** automatic `session_start`, `session_pause` (every time the app goes to the background, with the foreground time so far) and `session_end` hooked into Unity's `OnApplicationPause` and `OnApplicationQuit`, including the 30-minute background timeout and crash recovery on next launch.
- **Attempts & runs:** `attempt_id` and `run_id` are automatically attached while active; an attempt left open by a crash is recovered as `interrupted` on next launch.
- **Consent & privacy:** without analytics consent only `session_start`, `session_pause`, `session_end`, and `purchase` are sent; `device.ad_id` and raw attribution fields (`referrer`, `click_id`) require ad consent and a `general` audience.
- **Offline delivery:** events persist to `Application.persistentDataPath/aries/queue.jsonl`, are delivered in gzipped batches of up to 500 events / 1 MB via `UnityWebRequest`, split on HTTP 413, pause 1 hour on HTTP 401, and retry with exponential backoff respecting `Retry-After`.

## Installation (Unity Package Manager)

### Via Git URL (a release)
Each release has a tag `sdk-unity-v<version>` (see [Releases](https://github.com/ironmussa/aries/releases)) that holds only the package, with its `.meta` files. In Unity, open **Window → Package Manager → + → Add package from git URL...** and enter:

```
https://github.com/ironmussa/aries.git#sdk-unity-v0.2.0
```

or add it to `Packages/manifest.json`: `"com.aries.sdk": "https://github.com/ironmussa/aries.git#sdk-unity-v0.2.0"`. The release also attaches a `.tgz` for **Add package from tarball...**.

Do not point Unity at `?path=/sdk/unity` on a branch: the source folder has no `.meta` files (the release adds them) and includes the .NET test project.

### Via local path
Open **Window → Package Manager → + → Add package from disk...** and select `sdk/unity/package.json`.

## Quick start

```csharp
using System.Collections.Generic;
using Aries;
using Aries.Unity;
using UnityEngine;

public class GameBootstrap : MonoBehaviour
{
    private void Awake()
    {
        AriesUnity.Initialize(new AriesConfig
        {
            Endpoint = "https://collector.example.com",
            AppKey = "your-public-app-key",
            App = new AppInfo
            {
                AppId = Application.identifier,
                AppVersion = Application.version,
                Store = Store.GooglePlay // or Store.AppleAppStore, Store.Steam, Store.Web, ...
            },
            Audience = Audience.General, // Audience.Mixed or Audience.Child for child-directed games
            Debug = Debug.isDebugBuild
        });

        // Call after your consent flow (e.g. Google UMP / ATT).
        // Until then, only consent-exempt events are emitted.
        AriesUnity.Client.SetConsent(analytics: true, ads: false);
    }

    public void PlayRound()
    {
        var aries = AriesUnity.Client;

        aries.AttemptStart(new AriesContext().Set("stage", 14));
        aries.CurrencyChange(new CurrencyChangeProperties
        {
            CurrencyId = "gold",
            Direction = "gain",
            Amount = 50,
            BalanceAfter = 1250,
            Reason = "round_reward"
        });
        aries.AttemptEnd(new AttemptEndProperties
        {
            Result = "timeout",
            Completion = 0.74,
            Score = 15230
        });

        // Game-specific custom event
        aries.Track("custom.round_physics_summary", new Dictionary<string, object>
        {
            ["shots"] = 120,
            ["hits"] = 98
        });
    }
}
```

### Configuring via Inspector (`AriesSettings`)

You can also create a `ScriptableObject` via **Assets → Create → Aries → Settings** and initialize with:

```csharp
[SerializeField] private AriesSettings ariesSettings;

private void Awake()
{
    AriesUnity.Initialize(ariesSettings);
}
```

## API

All methods live on `AriesClient` (accessed via `AriesUnity.Client`):

| Method | Event |
|---|---|
| `AttemptStart(context?)` → `attempt_id` | `attempt_start` |
| `AttemptEnd(AttemptEndProperties)` | `attempt_end` (`DurationMs` defaults to time since `AttemptStart`) |
| `CurrencyChange(CurrencyChangeProperties)` | `currency_change` |
| `ItemChange(ItemChangeProperties)` | `item_change` |
| `AdOffer`, `AdImpression`, `AdReward` | `ad_offer`, `ad_impression`, `ad_reward` |
| `OfferShown(OfferShownProperties)` | `offer_shown` |
| `Purchase(PurchaseProperties, usdValue?)` | `purchase` (updates `spend_tier`; pass `usdValue` for non-USD prices) |
| `ExperimentExposure(ExperimentExposureProperties)` | `experiment_exposure` (at most once per variant per session) |
| `Milestone(MilestoneProperties)` | `milestone` (`MilestoneType = "prestige"` starts a new run) |
| `OnboardingStep(OnboardingStepProperties)` | `onboarding_step` |
| `InstallAttribution(InstallAttributionProperties)` | `install_attribution` (once per `source` + `provider`; waits for analytics consent) |
| `TechLoad`, `TechPerformance` | `tech.load`, `tech.performance` |
| `Track("custom.<name>", props?)` | Custom event |
| `FlushAsync()` | Sends queued events immediately |

Player state methods: `SetConsent`, `SetUserId`, `SetAdId`, `SetEntitlements`, `SetPlayerLevel`, and `SetRunNumber`.

## Platform notes

- **Persistence:** State and queue are stored under `Application.persistentDataPath/aries/` (`state.json` and `queue.jsonl`). On Android they are in the app's internal storage (`getFilesDir()/aries/`), which other apps cannot read; files of earlier versions are moved there on the first launch.
- **WebGL:** `AriesUnity.Initialize` automatically disables gzip request compression (`Compress = false`) on WebGL builds to avoid CORS preflight failures with custom `Content-Encoding` headers, and drives periodic flushes from `MonoBehaviour.Update` (no background threads).
- **Attestation:** Pass `GetAttestation = () => YourAppCheckProvider.GetTokenAsync()` in `AriesConfig` to attach `X-Aries-Attestation` to every batch.

## Development & conformance testing

The pure C# core (`Runtime/Core/`) is tested outside Unity with .NET 8 against all 21 language-neutral producer conformance vectors in [`spec/v0.1/conformance/vectors/`](../../spec/v0.1/conformance/vectors/) and validated against [`spec/v0.1/schema/event.json`](../../spec/v0.1/schema/event.json):

```sh
dotnet test sdk/unity/DotNetTests/Aries.Unity.Tests.csproj
```
