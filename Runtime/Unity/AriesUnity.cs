#if UNITY_5_3_OR_NEWER
using System;
using System.IO;
using System.Threading.Tasks;
using UnityEngine;

namespace Aries.Unity
{
    /// <summary>
    /// Unity entry point for the Aries SDK. Manages persistent storage under
    /// <see cref="Application.persistentDataPath"/>, <see cref="UnityWebRequestTransport"/>,
    /// automatic device detection, periodic flushes, and pause/resume/quit lifecycle hooks.
    /// </summary>
    public static class AriesUnity
    {
        private static AriesClient _client;
        private static AriesRuntimeHost _host;
        private static ManualLifecycle _lifecycle;

        public static bool IsInitialized => _client != null;

        public static AriesClient Client
        {
            get
            {
                if (_client == null)
                {
                    throw new InvalidOperationException("AriesUnity is not initialized. Call AriesUnity.Initialize(...) first.");
                }
                return _client;
            }
        }

        public static AriesClient Initialize(AriesSettings settings)
        {
            if (settings == null) throw new ArgumentNullException(nameof(settings));
            return Initialize(settings.ToConfig());
        }

        public static AriesClient Initialize(AriesConfig config)
        {
            if (config == null) throw new ArgumentNullException(nameof(config));
            if (_client != null)
            {
                Shutdown();
            }

            string baseDir = Path.Combine(Application.persistentDataPath, "aries");
            if (config.Store == null)
            {
                config.Store = new FileKeyValueStore(Path.Combine(baseDir, "state.json"));
            }
            if (config.Queue == null)
            {
                config.Queue = new FileEventQueue(Path.Combine(baseDir, "queue.jsonl"));
            }
            if (config.Device == null)
            {
                config.Device = UnityDeviceDetector.Detect();
            }
            if (config.HttpTransport == null)
            {
                config.HttpTransport = new UnityWebRequestTransport();
            }
#if UNITY_WEBGL && !UNITY_EDITOR
            // Avoid browser CORS preflight issues with custom Content-Encoding on WebGL.
            config.Compress = false;
#endif
            if (config.WarnLogger == null)
            {
                config.WarnLogger = msg => Debug.LogWarning(msg);
            }

            if (config.Lifecycle == null)
            {
                _lifecycle = new ManualLifecycle();
                config.Lifecycle = _lifecycle;
            }
            else
            {
                _lifecycle = config.Lifecycle as ManualLifecycle;
            }

            _client = new AriesClient(config);

            var go = new GameObject("AriesRuntimeHost");
            go.hideFlags = HideFlags.HideAndDontSave;
            UnityEngine.Object.DontDestroyOnLoad(go);
            _host = go.AddComponent<AriesRuntimeHost>();
            _host.Bind(_client, _lifecycle, config.FlushIntervalMs);

            return _client;
        }

        public static Task<FlushSummary> FlushAsync()
        {
            return Client.FlushAsync();
        }

        public static void Shutdown()
        {
            if (_host != null)
            {
                UnityEngine.Object.Destroy(_host.gameObject);
                _host = null;
            }
            if (_client != null)
            {
                _client.Shutdown();
                _client = null;
            }
            _lifecycle = null;
        }

        private sealed class AriesRuntimeHost : MonoBehaviour
        {
            private AriesClient _boundClient;
            private ManualLifecycle _boundLifecycle;
            private float _flushIntervalSeconds;
            private float _elapsed;

            public void Bind(AriesClient client, ManualLifecycle lifecycle, int flushIntervalMs)
            {
                _boundClient = client;
                _boundLifecycle = lifecycle;
                _flushIntervalSeconds = flushIntervalMs > 0 ? flushIntervalMs / 1000f : 0f;
                _elapsed = 0f;
            }

            private void Update()
            {
                if (_boundClient == null || _flushIntervalSeconds <= 0f) return;
                _elapsed += Time.unscaledDeltaTime;
                if (_elapsed >= _flushIntervalSeconds)
                {
                    _elapsed = 0f;
                    _ = _boundClient.FlushAsync();
                }
            }

            private void OnApplicationPause(bool pauseStatus)
            {
                if (_boundLifecycle == null || _boundClient == null) return;
                if (pauseStatus)
                {
                    _boundLifecycle.SetState(LifecycleState.Background);
                    _ = _boundClient.FlushAsync();
                }
                else
                {
                    _boundLifecycle.SetState(LifecycleState.Foreground);
                }
            }

            private void OnApplicationQuit()
            {
                if (_boundLifecycle != null)
                {
                    _boundLifecycle.SetState(LifecycleState.Background);
                }
                if (_boundClient != null)
                {
                    _ = _boundClient.FlushAsync();
                    _boundClient.Shutdown();
                }
            }
        }
    }
}
#endif
