using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Threading.Tasks;

namespace Aries
{
    public sealed class HttpRequestData
    {
        public string Url { get; set; }
        public string Method { get; set; } = "POST";
        public Dictionary<string, string> Headers { get; set; } = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public byte[] Body { get; set; }
    }

    public sealed class HttpResponseData
    {
        public int StatusCode { get; set; }
        public Dictionary<string, string> Headers { get; set; } = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public string Body { get; set; }

        public string GetHeader(string name)
        {
            if (Headers == null) return null;
            foreach (var kv in Headers)
            {
                if (string.Equals(kv.Key, name, StringComparison.OrdinalIgnoreCase))
                {
                    return kv.Value;
                }
            }
            return null;
        }
    }

    public interface IHttpTransport
    {
        Task<HttpResponseData> SendAsync(HttpRequestData request);
    }

    public sealed class RejectedEvent
    {
        public string EventId { get; set; }
        public string Reason { get; set; }
        public string Detail { get; set; }
    }

    public sealed class BatchResult
    {
        public int Accepted { get; set; }
        public int Duplicates { get; set; }
        public List<RejectedEvent> Rejected { get; set; } = new List<RejectedEvent>();
    }

    public sealed class FlushSummary
    {
        public int Sent { get; set; }
        public int Dropped { get; set; }
        /// <summary>Null if completed normally, or "retry", "unauthorized", "paused", "in_flight".</summary>
        public string StoppedBy { get; set; }
    }

    /// <summary>
    /// Delivers queued events according to the Aries v0.1 ingestion protocol:
    /// gzipped JSON batches (&lt;= 500 events, &lt;= 1 MB), 413 splitting, 401 1-hour pause,
    /// 400 drop, and 429/5xx exponential backoff respecting Retry-After.
    /// </summary>
    public sealed class BatchTransport
    {
        private const long BackoffBaseMs = 1000;
        private const long BackoffMaxMs = 5L * 60L * 1000L;

        private readonly IEventQueue _queue;
        private readonly string _endpoint;
        private readonly string _appKey;
        private readonly IHttpTransport _http;
        private readonly Func<Task<string>> _getAttestation;
        private readonly Func<long> _nowMs;
        private readonly Func<double> _nextRandom;
        private readonly bool _compress;
        private readonly Action<IReadOnlyList<RejectedEvent>> _onRejected;
        private readonly Action<IReadOnlyCollection<long>> _onSettled;

        private bool _inFlight;
        private int _failures;
        private long _nextAttemptAt;
        private string _attestation;

        public BatchTransport(
            IEventQueue queue,
            string endpoint,
            string appKey,
            IHttpTransport http,
            Func<Task<string>> getAttestation = null,
            Func<long> nowMs = null,
            Func<double> nextRandom = null,
            bool compress = true,
            Action<IReadOnlyList<RejectedEvent>> onRejected = null,
            Action<IReadOnlyCollection<long>> onSettled = null)
        {
            _queue = queue ?? throw new ArgumentNullException(nameof(queue));
            _endpoint = endpoint ?? throw new ArgumentNullException(nameof(endpoint));
            _appKey = appKey ?? throw new ArgumentNullException(nameof(appKey));
            _http = http ?? throw new ArgumentNullException(nameof(http));
            _getAttestation = getAttestation;
            _nowMs = nowMs ?? (() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            _nextRandom = nextRandom ?? CreateDefaultRandom();
            _compress = compress;
            _onRejected = onRejected;
            _onSettled = onSettled;
        }

        public long BlockedUntil => _nextAttemptAt;

        public async Task<FlushSummary> FlushAsync()
        {
            var summary = new FlushSummary();
            if (_inFlight)
            {
                summary.StoppedBy = "in_flight";
                return summary;
            }
            if (_nowMs() < _nextAttemptAt)
            {
                summary.StoppedBy = "paused";
                return summary;
            }

            _inFlight = true;
            try
            {
                while (true)
                {
                    var events = _queue.Peek(AriesConstants.MaxBatchEvents);
                    if (events.Count == 0)
                    {
                        return summary;
                    }

                    var batches = ChunkBySize(events, AriesConstants.MaxBatchBytes);
                    for (int i = 0; i < batches.Count; i++)
                    {
                        string stop = await DeliverAsync(batches[i], summary).ConfigureAwait(false);
                        if (stop != null)
                        {
                            summary.StoppedBy = stop;
                            return summary;
                        }
                    }
                }
            }
            finally
            {
                _inFlight = false;
            }
        }

        private async Task<string> DeliverAsync(List<AriesEvent> batch, FlushSummary summary)
        {
            var outcome = await PostAsync(batch).ConfigureAwait(false);
            switch (outcome.Kind)
            {
                case OutcomeKind.Ok:
                    Settle(batch);
                    _failures = 0;
                    summary.Sent += batch.Count;
                    if (outcome.Result != null && outcome.Result.Rejected.Count > 0)
                    {
                        _onRejected?.Invoke(outcome.Result.Rejected);
                    }
                    return null;

                case OutcomeKind.TooLarge:
                    if (batch.Count == 1)
                    {
                        Settle(batch);
                        summary.Dropped += 1;
                        return null;
                    }
                    int mid = (batch.Count + 1) / 2;
                    var firstHalf = batch.GetRange(0, mid);
                    var secondHalf = batch.GetRange(mid, batch.Count - mid);
                    string stopFirst = await DeliverAsync(firstHalf, summary).ConfigureAwait(false);
                    if (stopFirst != null) return stopFirst;
                    return await DeliverAsync(secondHalf, summary).ConfigureAwait(false);

                case OutcomeKind.BadRequest:
                    Settle(batch);
                    summary.Dropped += batch.Count;
                    return null;

                case OutcomeKind.Unauthorized:
                    _nextAttemptAt = _nowMs() + AriesConstants.UnauthorizedPauseMs;
                    return "unauthorized";

                case OutcomeKind.Retry:
                default:
                    _failures += 1;
                    double exp = BackoffBaseMs * Math.Pow(2, _failures - 1);
                    double cap = Math.Min(BackoffMaxMs, exp);
                    long backoff = (long)(cap / 2.0 + (_nextRandom() * cap) / 2.0);
                    _nextAttemptAt = _nowMs() + Math.Max(backoff, outcome.RetryAfterMs);
                    return "retry";
            }
        }

        private void Settle(List<AriesEvent> batch)
        {
            var seqs = new long[batch.Count];
            for (int i = 0; i < batch.Count; i++)
            {
                seqs[i] = batch[i].Seq;
            }
            _queue.Remove(seqs);
            _onSettled?.Invoke(seqs);
        }

        private async Task<Outcome> PostAsync(List<AriesEvent> batch)
        {
            var eventMaps = new List<object>(batch.Count);
            for (int i = 0; i < batch.Count; i++)
            {
                eventMaps.Add(batch[i].RawEnvelope);
            }

            var payload = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["sent_at"] = _nowMs(),
                ["events"] = eventMaps
            };
            string json = MiniJson.Serialize(payload);
            byte[] rawBytes = Encoding.UTF8.GetBytes(json);

            var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            {
                ["Content-Type"] = "application/json",
                ["X-Aries-App-Key"] = _appKey
            };

            string token = await RefreshAttestationAsync().ConfigureAwait(false);
            if (!string.IsNullOrEmpty(token))
            {
                headers["X-Aries-Attestation"] = token;
            }

            byte[] bodyBytes = rawBytes;
            if (_compress)
            {
                bodyBytes = GzipCompress(rawBytes);
                headers["Content-Encoding"] = "gzip";
            }

            HttpResponseData res;
            try
            {
                res = await _http.SendAsync(new HttpRequestData
                {
                    Url = BuildBatchUrl(_endpoint),
                    Method = "POST",
                    Headers = headers,
                    Body = bodyBytes
                }).ConfigureAwait(false);
            }
            catch
            {
                return new Outcome { Kind = OutcomeKind.Retry, RetryAfterMs = 0 };
            }

            if (res == null)
            {
                return new Outcome { Kind = OutcomeKind.Retry, RetryAfterMs = 0 };
            }

            if (res.StatusCode == 200)
            {
                return new Outcome
                {
                    Kind = OutcomeKind.Ok,
                    Result = ParseBatchResult(res.Body)
                };
            }
            if (res.StatusCode == 413) return new Outcome { Kind = OutcomeKind.TooLarge };
            if (res.StatusCode == 400) return new Outcome { Kind = OutcomeKind.BadRequest };
            if (res.StatusCode == 401) return new Outcome { Kind = OutcomeKind.Unauthorized };

            long retryAfter = ParseRetryAfter(res.GetHeader("Retry-After"), _nowMs());
            return new Outcome { Kind = OutcomeKind.Retry, RetryAfterMs = retryAfter };
        }

        private async Task<string> RefreshAttestationAsync()
        {
            if (_getAttestation == null) return null;
            try
            {
                _attestation = await _getAttestation().ConfigureAwait(false);
            }
            catch
            {
                // Keep the previous token on transient failures.
            }
            return _attestation;
        }

        public static string BuildBatchUrl(string endpoint)
        {
            return endpoint.TrimEnd('/') + "/v1/batch";
        }

        public static int Utf8ByteLength(string s)
        {
            return Encoding.UTF8.GetByteCount(s);
        }

        public static List<List<AriesEvent>> ChunkBySize(IReadOnlyList<AriesEvent> events, int maxBytes)
        {
            var batches = new List<List<AriesEvent>>();
            var current = new List<AriesEvent>();
            int size = 64; // Batch envelope overhead

            for (int i = 0; i < events.Count; i++)
            {
                var ev = events[i];
                int bytes = Utf8ByteLength(ev.ToJson()) + 1;
                if (current.Count > 0 && size + bytes > maxBytes)
                {
                    batches.Add(current);
                    current = new List<AriesEvent>();
                    size = 64;
                }
                current.Add(ev);
                size += bytes;
            }

            if (current.Count > 0)
            {
                batches.Add(current);
            }
            return batches;
        }

        public static long ParseRetryAfter(string value, long nowMs)
        {
            if (string.IsNullOrWhiteSpace(value)) return 0;
            if (double.TryParse(value.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out double seconds) &&
                !double.IsNaN(seconds) && !double.IsInfinity(seconds))
            {
                return Math.Max(0L, (long)(seconds * 1000.0));
            }
            if (DateTimeOffset.TryParse(value.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var date))
            {
                return Math.Max(0L, date.ToUnixTimeMilliseconds() - nowMs);
            }
            return 0;
        }

        public static byte[] GzipCompress(byte[] data)
        {
            using (var ms = new MemoryStream())
            {
                using (var gzip = new GZipStream(ms, CompressionLevel.Fastest, leaveOpen: true))
                {
                    gzip.Write(data, 0, data.Length);
                }
                return ms.ToArray();
            }
        }

        public static byte[] GzipDecompress(byte[] data)
        {
            using (var input = new MemoryStream(data))
            using (var gzip = new GZipStream(input, CompressionMode.Decompress))
            using (var output = new MemoryStream())
            {
                gzip.CopyTo(output);
                return output.ToArray();
            }
        }

        private static BatchResult ParseBatchResult(string body)
        {
            var result = new BatchResult();
            if (string.IsNullOrWhiteSpace(body)) return result;
            try
            {
                if (MiniJson.Deserialize(body) is Dictionary<string, object> dict)
                {
                    if (dict.TryGetValue("accepted", out var acc) && acc != null) result.Accepted = Convert.ToInt32(acc);
                    if (dict.TryGetValue("duplicates", out var dup) && dup != null) result.Duplicates = Convert.ToInt32(dup);
                    if (dict.TryGetValue("rejected", out var rej) && rej is List<object> rejList)
                    {
                        for (int i = 0; i < rejList.Count; i++)
                        {
                            if (rejList[i] is Dictionary<string, object> item)
                            {
                                result.Rejected.Add(new RejectedEvent
                                {
                                    EventId = item.TryGetValue("event_id", out var id) ? id as string : null,
                                    Reason = item.TryGetValue("reason", out var r) ? r as string : null,
                                    Detail = item.TryGetValue("detail", out var d) ? d as string : null
                                });
                            }
                        }
                    }
                }
            }
            catch
            {
                // Ignore malformed response body on 200 OK.
            }
            return result;
        }

        private static Func<double> CreateDefaultRandom()
        {
            var rng = new Random();
            object gate = new object();
            return () =>
            {
                lock (gate) return rng.NextDouble();
            };
        }

        private enum OutcomeKind
        {
            Ok,
            TooLarge,
            BadRequest,
            Unauthorized,
            Retry
        }

        private struct Outcome
        {
            public OutcomeKind Kind;
            public BatchResult Result;
            public long RetryAfterMs;
        }
    }
}
