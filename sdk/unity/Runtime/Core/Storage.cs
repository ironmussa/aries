using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace Aries
{
    /// <summary>
    /// Persistent key-value storage for SDK state (install_id, seq, session, attempt, run, spend_usd, attribution).
    /// </summary>
    public interface IKeyValueStore
    {
        string Get(string key);
        void Set(string key, string value);
        void Remove(string key);
    }

    public sealed class MemoryKeyValueStore : IKeyValueStore
    {
        private readonly Dictionary<string, string> _data = new Dictionary<string, string>(StringComparer.Ordinal);
        private readonly object _lock = new object();

        public string Get(string key)
        {
            lock (_lock)
            {
                return _data.TryGetValue(key, out string value) ? value : null;
            }
        }

        public void Set(string key, string value)
        {
            lock (_lock)
            {
                _data[key] = value;
            }
        }

        public void Remove(string key)
        {
            lock (_lock)
            {
                _data.Remove(key);
            }
        }
    }

    /// <summary>
    /// Durable file-backed key-value store. Persists a single JSON map atomically via temp file + replace.
    /// </summary>
    public sealed class FileKeyValueStore : IKeyValueStore
    {
        private readonly string _filePath;
        private readonly Dictionary<string, string> _cache = new Dictionary<string, string>(StringComparer.Ordinal);
        private readonly object _lock = new object();

        public FileKeyValueStore(string filePath)
        {
            if (string.IsNullOrEmpty(filePath)) throw new ArgumentNullException(nameof(filePath));
            _filePath = filePath;
            Load();
        }

        public string Get(string key)
        {
            lock (_lock)
            {
                return _cache.TryGetValue(key, out string value) ? value : null;
            }
        }

        public void Set(string key, string value)
        {
            lock (_lock)
            {
                _cache[key] = value;
                Save();
            }
        }

        public void Remove(string key)
        {
            lock (_lock)
            {
                if (_cache.Remove(key))
                {
                    Save();
                }
            }
        }

        private void Load()
        {
            try
            {
                if (!File.Exists(_filePath)) return;
                string raw = File.ReadAllText(_filePath, Encoding.UTF8);
                if (MiniJson.Deserialize(raw) is Dictionary<string, object> dict)
                {
                    foreach (var kv in dict)
                    {
                        if (kv.Value is string s)
                        {
                            _cache[kv.Key] = s;
                        }
                    }
                }
            }
            catch
            {
                // Corrupt store file: start clean rather than crashing the game.
            }
        }

        private void Save()
        {
            try
            {
                string dir = Path.GetDirectoryName(_filePath);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
                {
                    Directory.CreateDirectory(dir);
                }

                var payload = new Dictionary<string, object>(_cache.Count, StringComparer.Ordinal);
                foreach (var kv in _cache)
                {
                    payload[kv.Key] = kv.Value;
                }

                string json = MiniJson.Serialize(payload);
                string tmp = _filePath + ".tmp";
                File.WriteAllText(tmp, json, new UTF8Encoding(false));
                if (File.Exists(_filePath))
                {
                    File.Delete(_filePath);
                }
                File.Move(tmp, _filePath);
            }
            catch
            {
                // Best-effort persistence.
            }
        }
    }
}
