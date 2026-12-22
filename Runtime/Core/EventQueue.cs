using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;

namespace Aries
{
    /// <summary>
    /// Persistent queue of events waiting to be delivered, ordered by ascending <c>seq</c>.
    /// </summary>
    public interface IEventQueue
    {
        void Add(AriesEvent ev);
        IReadOnlyList<AriesEvent> Peek(int limit);
        void Remove(IReadOnlyCollection<long> seqs);
        int Count();
        long MaxSeq();
    }

    public sealed class MemoryEventQueue : IEventQueue
    {
        private readonly SortedDictionary<long, AriesEvent> _events = new SortedDictionary<long, AriesEvent>();
        private readonly int _maxEvents;
        private readonly object _lock = new object();

        public MemoryEventQueue(int maxEvents = AriesConstants.DefaultMaxQueueEvents)
        {
            _maxEvents = maxEvents;
        }

        public void Add(AriesEvent ev)
        {
            lock (_lock)
            {
                _events[ev.Seq] = ev;
                while (_events.Count > _maxEvents)
                {
                    long oldest = _events.Keys.First();
                    _events.Remove(oldest);
                }
            }
        }

        public IReadOnlyList<AriesEvent> Peek(int limit)
        {
            lock (_lock)
            {
                var list = new List<AriesEvent>(Math.Min(limit, _events.Count));
                foreach (var kv in _events)
                {
                    if (list.Count >= limit) break;
                    list.Add(kv.Value);
                }
                return list;
            }
        }

        public void Remove(IReadOnlyCollection<long> seqs)
        {
            if (seqs == null || seqs.Count == 0) return;
            lock (_lock)
            {
                foreach (long seq in seqs)
                {
                    _events.Remove(seq);
                }
            }
        }

        public int Count()
        {
            lock (_lock)
            {
                return _events.Count;
            }
        }

        public long MaxSeq()
        {
            lock (_lock)
            {
                long max = 0;
                foreach (long seq in _events.Keys)
                {
                    if (seq > max) max = seq;
                }
                return max;
            }
        }
    }

    /// <summary>
    /// Durable JSONL-backed event queue stored in a single file inside Unity's persistentDataPath.
    /// Appends on Add and compacts on Remove or overflow.
    /// </summary>
    public sealed class FileEventQueue : IEventQueue
    {
        private readonly string _filePath;
        private readonly int _maxEvents;
        private readonly SortedDictionary<long, AriesEvent> _events = new SortedDictionary<long, AriesEvent>();
        private readonly object _lock = new object();

        public FileEventQueue(string filePath, int maxEvents = AriesConstants.DefaultMaxQueueEvents)
        {
            if (string.IsNullOrEmpty(filePath)) throw new ArgumentNullException(nameof(filePath));
            _filePath = filePath;
            _maxEvents = maxEvents;
            Load();
        }

        public void Add(AriesEvent ev)
        {
            lock (_lock)
            {
                bool existed = _events.ContainsKey(ev.Seq);
                _events[ev.Seq] = ev;
                bool overflowed = false;
                while (_events.Count > _maxEvents)
                {
                    long oldest = _events.Keys.First();
                    _events.Remove(oldest);
                    overflowed = true;
                }

                if (existed || overflowed)
                {
                    RewriteAll();
                }
                else
                {
                    AppendLine(ev);
                }
            }
        }

        public IReadOnlyList<AriesEvent> Peek(int limit)
        {
            lock (_lock)
            {
                var list = new List<AriesEvent>(Math.Min(limit, _events.Count));
                foreach (var kv in _events)
                {
                    if (list.Count >= limit) break;
                    list.Add(kv.Value);
                }
                return list;
            }
        }

        public void Remove(IReadOnlyCollection<long> seqs)
        {
            if (seqs == null || seqs.Count == 0) return;
            lock (_lock)
            {
                bool removed = false;
                foreach (long seq in seqs)
                {
                    if (_events.Remove(seq)) removed = true;
                }
                if (removed)
                {
                    RewriteAll();
                }
            }
        }

        public int Count()
        {
            lock (_lock)
            {
                return _events.Count;
            }
        }

        public long MaxSeq()
        {
            lock (_lock)
            {
                long max = 0;
                foreach (long seq in _events.Keys)
                {
                    if (seq > max) max = seq;
                }
                return max;
            }
        }

        private void Load()
        {
            try
            {
                if (!File.Exists(_filePath)) return;
                foreach (string line in File.ReadAllLines(_filePath, Encoding.UTF8))
                {
                    if (string.IsNullOrWhiteSpace(line)) continue;
                    try
                    {
                        if (MiniJson.Deserialize(line) is Dictionary<string, object> raw)
                        {
                            var ev = AriesEvent.FromDictionary(raw);
                            if (ev != null)
                            {
                                _events[ev.Seq] = ev;
                            }
                        }
                    }
                    catch
                    {
                        // Skip corrupt/truncated tail line after a crash.
                    }
                }
            }
            catch
            {
                // Ignore IO failures on load.
            }
        }

        private void AppendLine(AriesEvent ev)
        {
            try
            {
                EnsureDirectory();
                File.AppendAllText(_filePath, ev.ToJson() + "\n", new UTF8Encoding(false));
            }
            catch
            {
                // Best-effort persistence.
            }
        }

        private void RewriteAll()
        {
            try
            {
                EnsureDirectory();
                string tmp = _filePath + ".tmp";
                using (var writer = new StreamWriter(tmp, false, new UTF8Encoding(false)))
                {
                    foreach (var kv in _events)
                    {
                        writer.WriteLine(kv.Value.ToJson());
                    }
                }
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

        private void EnsureDirectory()
        {
            string dir = Path.GetDirectoryName(_filePath);
            if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
            {
                Directory.CreateDirectory(dir);
            }
        }
    }
}
