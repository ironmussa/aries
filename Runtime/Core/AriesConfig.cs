using System;
using System.Collections.Generic;
using System.Threading.Tasks;

namespace Aries
{
    public static class Audience
    {
        public const string General = "general";
        public const string Mixed = "mixed";
        public const string Child = "child";
    }

    public static class Store
    {
        public const string GooglePlay = "google_play";
        public const string AppleAppStore = "apple_app_store";
        public const string Amazon = "amazon";
        public const string Huawei = "huawei";
        public const string Steam = "steam";
        public const string Web = "web";
        public const string Other = "other";
    }

    public static class Platform
    {
        public const string Android = "android";
        public const string Ios = "ios";
        public const string Web = "web";
        public const string Windows = "windows";
        public const string MacOs = "macos";
        public const string Linux = "linux";
        public const string Console = "console";
        public const string Other = "other";
    }

    public static class RuntimeType
    {
        public const string Native = "native";
        public const string WebView = "webview";
        public const string Browser = "browser";
    }

    public static class SpendTier
    {
        public const string None = "none";
        public const string Low = "low";
        public const string Mid = "mid";
        public const string High = "high";
        public const string Top = "top";

        public static string FromUsd(double usd)
        {
            if (usd <= 0) return None;
            if (usd < 5) return Low;
            if (usd < 50) return Mid;
            if (usd < 500) return High;
            return Top;
        }
    }

    public sealed class Consent
    {
        public bool Analytics { get; set; }
        public bool Ads { get; set; }

        public Consent() { }

        public Consent(bool analytics, bool ads)
        {
            Analytics = analytics;
            Ads = ads;
        }

        public Consent Clone() => new Consent(Analytics, Ads);
    }

    public sealed class AppInfo
    {
        public string AppId { get; set; }
        public string AppVersion { get; set; }
        public string Build { get; set; }
        public string Store { get; set; }
        public string StoreDetail { get; set; }

        public Dictionary<string, object> ToDictionary()
        {
            var dict = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["app_id"] = AppId,
                ["app_version"] = AppVersion,
                ["store"] = Store,
                ["sdk"] = new Dictionary<string, object>(StringComparer.Ordinal)
                {
                    ["name"] = AriesConstants.SdkName,
                    ["version"] = AriesConstants.SdkVersion
                }
            };
            if (!string.IsNullOrEmpty(Build)) dict["build"] = Build;
            if (!string.IsNullOrEmpty(StoreDetail)) dict["store_detail"] = StoreDetail;
            return dict;
        }
    }

    public sealed class DeviceInfo
    {
        public string Platform { get; set; }
        public string PlatformDetail { get; set; }
        public string Runtime { get; set; } = RuntimeType.Native;
        public string OsVersion { get; set; }
        public string Model { get; set; }
        public string Locale { get; set; }

        public Dictionary<string, object> ToDictionary(string adId = null)
        {
            var dict = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["platform"] = Platform,
                ["runtime"] = Runtime
            };
            if (!string.IsNullOrEmpty(PlatformDetail)) dict["platform_detail"] = PlatformDetail;
            if (!string.IsNullOrEmpty(OsVersion)) dict["os_version"] = OsVersion;
            if (!string.IsNullOrEmpty(Model)) dict["model"] = Model;
            if (!string.IsNullOrEmpty(Locale)) dict["locale"] = Locale;
            if (!string.IsNullOrEmpty(adId)) dict["ad_id"] = adId;
            return dict;
        }
    }

    public sealed class PrestigeConfig
    {
        public int InitialRunNumber { get; set; } = 1;
    }

    public sealed class AriesConfig
    {
        /// <summary>Collector base URL, such as https://collector.example.com</summary>
        public string Endpoint { get; set; }

        /// <summary>Public app key registered on the collector.</summary>
        public string AppKey { get; set; }

        public AppInfo App { get; set; }

        /// <summary>Detected from the runtime when omitted.</summary>
        public DeviceInfo Device { get; set; }

        /// <summary>Audience classification: general, mixed, or child.</summary>
        public string Audience { get; set; } = Aries.Audience.General;

        /// <summary>Defaults to no consent until SetConsent() is called.</summary>
        public Consent Consent { get; set; }

        /// <summary>Enables run tracking for games with prestige.</summary>
        public PrestigeConfig Prestige { get; set; }

        /// <summary>Default 30 minutes. A different value is declared on every session_start.</summary>
        public long SessionTimeoutMs { get; set; } = AriesConstants.DefaultSessionTimeoutMs;

        /// <summary>Periodic delivery interval in ms. 0 disables the timer. Default 15000.</summary>
        public int FlushIntervalMs { get; set; } = AriesConstants.DefaultFlushIntervalMs;

        /// <summary>Deliver as soon as this many events are queued. Default 50.</summary>
        public int FlushAtEvents { get; set; } = AriesConstants.DefaultFlushAtEvents;

        /// <summary>Use gzip compression for batch bodies. Default true.</summary>
        public bool Compress { get; set; } = true;

        /// <summary>Logs collector rejections and SDK warnings.</summary>
        public bool Debug { get; set; }

        /// <summary>Optional validation hook invoked before queuing each event.</summary>
        public Func<AriesEvent, IReadOnlyList<string>> Validator { get; set; }

        /// <summary>Overrides for persistence, transport, lifecycle, clock, and randomness.</summary>
        public IKeyValueStore Store { get; set; }
        public IEventQueue Queue { get; set; }
        public ILifecycle Lifecycle { get; set; }
        public IHttpTransport HttpTransport { get; set; }
        public Func<Task<string>> GetAttestation { get; set; }
        public Func<long> NowMs { get; set; }
        public Func<double> NextRandom { get; set; }
        public Action<string> WarnLogger { get; set; }
    }
}
