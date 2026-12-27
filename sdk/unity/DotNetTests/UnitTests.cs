using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Xunit;

namespace Aries.Tests
{
    public sealed class UnitTests
    {
        private static readonly Regex UuidV7Regex =
            new Regex(@"^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", RegexOptions.Compiled);

        [Fact]
        public void UuidV7MatchesRfc9562AndEncodesTimestamp()
        {
            long ts = 1763580000000L;
            string id = UuidV7.Generate(ts);
            Assert.Matches(UuidV7Regex, id);

            string hexTs = id.Substring(0, 8) + id.Substring(9, 4);
            long decoded = Convert.ToInt64(hexTs, 16);
            Assert.Equal(ts, decoded);
        }

        [Fact]
        public void MiniJsonRoundTripsPrimitivesObjectsAndArrays()
        {
            var input = new Dictionary<string, object>
            {
                ["str"] = "hello \"world\"\nline2\t\u0001",
                ["int"] = 42L,
                ["float"] = 3.25,
                ["boolT"] = true,
                ["boolF"] = false,
                ["null"] = null,
                ["arr"] = new List<object> { 1L, "two", true }
            };

            string json = MiniJson.Serialize(input);
            var output = (Dictionary<string, object>)MiniJson.Deserialize(json);

            Assert.Equal("hello \"world\"\nline2\t\u0001", output["str"]);
            Assert.Equal(42L, output["int"]);
            Assert.Equal(3.25, output["float"]);
            Assert.Equal(true, output["boolT"]);
            Assert.Equal(false, output["boolF"]);
            Assert.Null(output["null"]);
            var arr = (List<object>)output["arr"];
            Assert.Equal(3, arr.Count);
            Assert.Equal(1L, arr[0]);
            Assert.Equal("two", arr[1]);
            Assert.Equal(true, arr[2]);
        }

        [Fact]
        public void FileKeyValueStorePersistsAcrossInstances()
        {
            string dir = Path.Combine(Path.GetTempPath(), "aries-kv-test-" + Guid.NewGuid().ToString("N"));
            string path = Path.Combine(dir, "state.json");
            try
            {
                var store1 = new FileKeyValueStore(path);
                store1.Set("install_id", "abc-123");
                store1.Set("seq", "42");
                store1.Set("temp", "remove-me");
                store1.Remove("temp");

                var store2 = new FileKeyValueStore(path);
                Assert.Equal("abc-123", store2.Get("install_id"));
                Assert.Equal("42", store2.Get("seq"));
                Assert.Null(store2.Get("temp"));
            }
            finally
            {
                if (Directory.Exists(dir)) Directory.Delete(dir, true);
            }
        }

        [Fact]
        public void FileEventQueuePersistsCompactsAndRecoversCorruptTail()
        {
            string dir = Path.Combine(Path.GetTempPath(), "aries-queue-test-" + Guid.NewGuid().ToString("N"));
            string path = Path.Combine(dir, "queue.jsonl");
            try
            {
                var q1 = new FileEventQueue(path, maxEvents: 3);
                for (long seq = 1; seq <= 4; seq++)
                {
                    q1.Add(MakeDummyEvent(seq));
                }
                // maxEvents = 3 drops seq 1
                Assert.Equal(3, q1.Count());
                Assert.Equal(4, q1.MaxSeq());

                // Simulate truncated line from crash
                File.AppendAllText(path, "{\"event_id\":\"broken", Encoding.UTF8);

                var q2 = new FileEventQueue(path, maxEvents: 3);
                Assert.Equal(3, q2.Count());
                var peeked = q2.Peek(10);
                Assert.Equal(2, peeked[0].Seq);
                Assert.Equal(3, peeked[1].Seq);
                Assert.Equal(4, peeked[2].Seq);

                q2.Remove(new long[] { 2, 3 });
                var q3 = new FileEventQueue(path, maxEvents: 3);
                Assert.Equal(1, q3.Count());
                Assert.Equal(4, q3.Peek(1)[0].Seq);
            }
            finally
            {
                if (Directory.Exists(dir)) Directory.Delete(dir, true);
            }
        }

        [Fact]
        public void SpendTierBoundariesMatchSpec()
        {
            Assert.Equal(SpendTier.None, SpendTier.FromUsd(0));
            Assert.Equal(SpendTier.Low, SpendTier.FromUsd(0.99));
            Assert.Equal(SpendTier.Low, SpendTier.FromUsd(4.99));
            Assert.Equal(SpendTier.Mid, SpendTier.FromUsd(5.0));
            Assert.Equal(SpendTier.Mid, SpendTier.FromUsd(49.99));
            Assert.Equal(SpendTier.High, SpendTier.FromUsd(50.0));
            Assert.Equal(SpendTier.High, SpendTier.FromUsd(499.99));
            Assert.Equal(SpendTier.Top, SpendTier.FromUsd(500.0));
        }

        [Fact]
        public void InvalidCustomEventNamesAndOversizedEventsAreDropped()
        {
            var warnings = new List<string>();
            var queue = new MemoryEventQueue();
            var client = new AriesClient(new AriesConfig
            {
                Endpoint = "https://collector.test",
                AppKey = "key",
                App = new AppInfo { AppId = "com.test", AppVersion = "1.0.0", Store = Store.Steam },
                Consent = new Consent(true, true),
                Queue = queue,
                FlushIntervalMs = 0,
                FlushAtEvents = int.MaxValue,
                Debug = true,
                WarnLogger = msg => warnings.Add(msg)
            });

            int before = queue.Count(); // session_start
            client.Track("not_custom.foo");
            client.Track("custom.BadUpper");
            client.Track("custom.huge", new Dictionary<string, object> { ["blob"] = new string('x', 20000) });

            Assert.Equal(before, queue.Count());
            Assert.Equal(3, warnings.Count);
        }

        [Fact]
        public void AttemptStartAutoClosesOpenAttemptWithQuit()
        {
            long clock = 1763580000000L;
            var queue = new MemoryEventQueue();
            var client = new AriesClient(new AriesConfig
            {
                Endpoint = "https://collector.test",
                AppKey = "key",
                App = new AppInfo { AppId = "com.test", AppVersion = "1.0.0", Store = Store.Steam },
                Consent = new Consent(true, true),
                Queue = queue,
                FlushIntervalMs = 0,
                FlushAtEvents = int.MaxValue,
                NowMs = () => clock
            });

            string firstId = client.AttemptStart();
            clock += 5000;
            string secondId = client.AttemptStart();
            Assert.NotEqual(firstId, secondId);

            var events = queue.Peek(10);
            Assert.Equal("session_start", events[0].EventName);
            Assert.Equal("attempt_start", events[1].EventName);
            Assert.Equal("attempt_end", events[2].EventName);
            Assert.Equal("attempt_start", events[3].EventName);

            var endProps = (Dictionary<string, object>)events[2].RawEnvelope["properties"];
            Assert.Equal("quit", endProps["result"]);
            Assert.Equal(5000L, endProps["duration_ms"]);
        }

        [Fact]
        public async Task TransportSendsGzipAndAttestationHeaderAndDropsOn400()
        {
            var queue = new MemoryEventQueue();
            queue.Add(MakeDummyEvent(1));

            HttpRequestData captured = null;
            var transport = new BatchTransport(
                queue,
                "https://collector.test/",
                "my-key",
                new DelegateTransport(req =>
                {
                    captured = req;
                    return Task.FromResult(new HttpResponseData { StatusCode = 400 });
                }),
                getAttestation: () => Task.FromResult("attest-token-123"),
                compress: true);

            var summary = await transport.FlushAsync();
            Assert.NotNull(captured);
            Assert.Equal("https://collector.test/v1/batch", captured.Url);
            Assert.Equal("my-key", captured.Headers["X-Aries-App-Key"]);
            Assert.Equal("attest-token-123", captured.Headers["X-Aries-Attestation"]);
            Assert.Equal("gzip", captured.Headers["Content-Encoding"]);
            Assert.Equal(1, summary.Dropped);
            Assert.Equal(0, queue.Count());

            string decompressed = Encoding.UTF8.GetString(BatchTransport.GzipDecompress(captured.Body));
            Assert.Contains("\"events\"", decompressed);
        }

        [Fact]
        public void SetRunNumberWithoutPrestigeThrows()
        {
            var client = new AriesClient(new AriesConfig
            {
                Endpoint = "https://collector.test",
                AppKey = "key",
                App = new AppInfo { AppId = "com.test", AppVersion = "1.0.0", Store = Store.Steam },
                FlushIntervalMs = 0
            });

            Assert.Throws<InvalidOperationException>(() => client.SetRunNumber(3));
        }

        [Theory]
        [InlineData(15000, 1)] // automatic delivery on: sent at once
        [InlineData(0, 0)]     // automatic delivery off: stays queued
        public void GoingToTheBackgroundEmitsSessionPauseAndTriesToSendIt(int flushIntervalMs, int expectedRequests)
        {
            long clock = 1763580000000L;
            var queue = new MemoryEventQueue();
            var lifecycle = new ManualLifecycle();
            var bodies = new List<string>();
            var client = new AriesClient(new AriesConfig
            {
                Endpoint = "https://collector.test",
                AppKey = "key",
                App = new AppInfo { AppId = "com.test", AppVersion = "1.0.0", Store = Store.Steam },
                Consent = new Consent(false, false), // session_pause is consent-exempt
                Queue = queue,
                Lifecycle = lifecycle,
                Compress = false,
                FlushIntervalMs = flushIntervalMs,
                FlushAtEvents = int.MaxValue,
                NowMs = () => clock,
                HttpTransport = new DelegateTransport(req =>
                {
                    bodies.Add(Encoding.UTF8.GetString(req.Body));
                    return Task.FromResult(new HttpResponseData { StatusCode = 503 }); // keeps events queued
                })
            });

            clock += 42000;
            lifecycle.SetState(LifecycleState.Background);

            var events = queue.Peek(10);
            Assert.Equal(2, events.Count);
            Assert.Equal("session_pause", events[1].EventName);
            Assert.Equal(42000L, ((Dictionary<string, object>)events[1].RawEnvelope["properties"])["duration_ms"]);
            Assert.Equal(expectedRequests, bodies.Count);
            if (expectedRequests > 0) Assert.Contains("session_pause", bodies[0]);
            client.Shutdown();
        }

        private static AriesEvent MakeDummyEvent(long seq)
        {
            string id = UuidV7.Generate(1763580000000L + seq);
            var raw = new Dictionary<string, object>
            {
                ["spec_version"] = "0.1",
                ["event_id"] = id,
                ["event_name"] = "custom.ping",
                ["seq"] = seq,
                ["time"] = new Dictionary<string, object> { ["client_ts"] = 1763580000000L + seq },
                ["properties"] = new Dictionary<string, object>()
            };
            return new AriesEvent("0.1", id, "custom.ping", seq, 1763580000000L + seq, raw);
        }

        [Fact]
        public void StorageMigration_KeepsIdentityAndQueue()
        {
            string root = Path.Combine(Path.GetTempPath(), "aries-move-" + Guid.NewGuid().ToString("N"));
            string from = Path.Combine(root, "shared"), to = Path.Combine(root, "internal");
            try
            {
                // Nothing to move: a new install.
                Assert.Equal(to, StorageMigration.Move(from, to));

                Directory.CreateDirectory(from);
                new FileKeyValueStore(Path.Combine(from, "state.json")).Set("install_id", "i1");
                File.WriteAllText(Path.Combine(from, "queue.jsonl"), "queued\n");
                // An earlier move was interrupted after part of the queue.
                File.WriteAllText(Path.Combine(to, "queue.jsonl"), "que");

                Assert.Equal(to, StorageMigration.Move(from, to));
                Assert.Equal("i1", new FileKeyValueStore(Path.Combine(to, "state.json")).Get("install_id"));
                Assert.Equal("queued\n", File.ReadAllText(Path.Combine(to, "queue.jsonl")));
                Assert.Empty(Directory.GetFiles(from));

                // Later launches keep the new files, whatever is left in the old directory.
                new FileKeyValueStore(Path.Combine(from, "state.json")).Set("install_id", "old");
                Assert.Equal(to, StorageMigration.Move(from, to));
                Assert.Equal("i1", new FileKeyValueStore(Path.Combine(to, "state.json")).Get("install_id"));

                // The same directory: nothing is touched.
                Assert.Equal(to, StorageMigration.Move(to, to));
                Assert.True(File.Exists(Path.Combine(to, "state.json")));

                // The new directory cannot be created: the old one stays in use, with its files.
                string blocked = Path.Combine(root, "file");
                File.WriteAllText(blocked, "");
                new FileKeyValueStore(Path.Combine(from, "state.json")).Set("install_id", "i1");
                Assert.Equal(from, StorageMigration.Move(from, Path.Combine(blocked, "aries")));
                Assert.True(File.Exists(Path.Combine(from, "state.json")));
            }
            finally
            {
                Directory.Delete(root, true);
            }
        }

        private sealed class DelegateTransport : IHttpTransport
        {
            private readonly Func<HttpRequestData, Task<HttpResponseData>> _fn;
            public DelegateTransport(Func<HttpRequestData, Task<HttpResponseData>> fn) => _fn = fn;
            public Task<HttpResponseData> SendAsync(HttpRequestData request) => _fn(request);
        }
    }
}
