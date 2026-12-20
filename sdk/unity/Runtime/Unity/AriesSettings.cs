#if UNITY_5_3_OR_NEWER
using UnityEngine;

namespace Aries.Unity
{
    /// <summary>
    /// Optional ScriptableObject asset for configuring the Aries SDK from the Unity Inspector.
    /// Create via Assets -> Create -> Aries -> Settings.
    /// </summary>
    [CreateAssetMenu(fileName = "AriesSettings", menuName = "Aries/Settings", order = 1)]
    public sealed class AriesSettings : ScriptableObject
    {
        [Header("Collector")]
        [Tooltip("Collector base URL, e.g. https://collector.example.com")]
        public string endpoint = "";

        [Tooltip("Public app key registered on the collector.")]
        public string appKey = "";

        [Header("Application")]
        [Tooltip("Leave blank to use Application.identifier.")]
        public string appId = "";

        [Tooltip("Leave blank to use Application.version.")]
        public string appVersion = "";

        public string build = "";

        [Tooltip("google_play, apple_app_store, amazon, huawei, steam, web, or other.")]
        public string store = Store.GooglePlay;

        [Tooltip("Required only when store is 'other'.")]
        public string storeDetail = "";

        [Header("Privacy")]
        [Tooltip("general, mixed, or child.")]
        public string audience = Audience.General;

        [Header("Session & Delivery")]
        public long sessionTimeoutMs = AriesConstants.DefaultSessionTimeoutMs;
        public int flushIntervalMs = AriesConstants.DefaultFlushIntervalMs;
        public int flushAtEvents = AriesConstants.DefaultFlushAtEvents;
        public bool enablePrestige;
        public int initialRunNumber = 1;
        public bool debug;

        public AriesConfig ToConfig()
        {
            return new AriesConfig
            {
                Endpoint = endpoint,
                AppKey = appKey,
                App = new AppInfo
                {
                    AppId = string.IsNullOrEmpty(appId) ? Application.identifier : appId,
                    AppVersion = string.IsNullOrEmpty(appVersion) ? Application.version : appVersion,
                    Build = string.IsNullOrEmpty(build) ? null : build,
                    Store = store,
                    StoreDetail = string.IsNullOrEmpty(storeDetail) ? null : storeDetail
                },
                Audience = audience,
                SessionTimeoutMs = sessionTimeoutMs,
                FlushIntervalMs = flushIntervalMs,
                FlushAtEvents = flushAtEvents,
                Prestige = enablePrestige ? new PrestigeConfig { InitialRunNumber = initialRunNumber } : null,
                Debug = debug
            };
        }
    }
}
#endif
