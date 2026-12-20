using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using Xunit;

namespace Aries.Tests
{
    public sealed class ConformanceTests
    {
        private const string AppKey = "conformance-key";
        private const long T0 = 1763580000000L;

        private static string RepoRoot
        {
            get
            {
                var dir = new DirectoryInfo(AppContext.BaseDirectory);
                while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "spec", "v0.1", "conformance", "vectors")))
                {
                    dir = dir.Parent;
                }
                if (dir == null) throw new DirectoryNotFoundException("Could not locate Aries repo root.");
                return dir.FullName;
            }
        }

        private static string VectorsDir => Path.Combine(RepoRoot, "spec", "v0.1", "conformance", "vectors");

        public static IEnumerable<object[]> VectorFiles()
        {
            var files = Directory.GetFiles(VectorsDir, "*.json");
            Array.Sort(files, StringComparer.Ordinal);
            foreach (var file in files)
            {
                yield return new object[] { Path.GetFileNameWithoutExtension(file), file };
            }
        }

        [Theory]
        [MemberData(nameof(VectorFiles))]
        public async Task ConformanceVectorPasses(string name, string filePath)
        {
            var vector = (Dictionary<string, object>)MiniJson.Deserialize(File.ReadAllText(filePath, Encoding.UTF8));
            string description = vector.TryGetValue("description", out var desc) ? desc as string : name;

            var result = await RunVectorAsync(vector);

            // Validate every emitted event against spec/v0.1/schema/event.json
            ValidateEventsWithSpecSchema(result.Events, name);

            var errors = new List<string>();
            var bindings = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["$app_key"] = AppKey
            };

            var expect = (Dictionary<string, object>)vector["expect"];

            if (expect.TryGetValue("events", out var expEventsObj) && expEventsObj is List<object> expEvents)
            {
                if (result.Events.Count != expEvents.Count)
                {
                    string gotNames = string.Join(", ", result.Events.Select(e => e.EventName));
                    errors.Add($"expected {expEvents.Count} events, got {result.Events.Count}: {gotNames}");
                }
                int count = Math.Min(result.Events.Count, expEvents.Count);
                for (int i = 0; i < count; i++)
                {
                    Match(result.Events[i].RawEnvelope, expEvents[i], bindings, $"events[{i}]", errors);
                }
            }

            if (expect.TryGetValue("requests", out var expReqsObj) && expReqsObj is List<object> expReqs)
            {
                if (result.Requests.Count != expReqs.Count)
                {
                    errors.Add($"expected {expReqs.Count} requests, got {result.Requests.Count}");
                }
                int count = Math.Min(result.Requests.Count, expReqs.Count);
                for (int i = 0; i < count; i++)
                {
                    var req = result.Requests[i];
                    var exp = new Dictionary<string, object>((Dictionary<string, object>)expReqs[i], StringComparer.Ordinal);

                    if (exp.TryGetValue("event_count", out var ecObj))
                    {
                        long expectedCount = Convert.ToInt64(ecObj);
                        if (req.Events.Count != expectedCount)
                        {
                            errors.Add($"requests[{i}].event_count: expected {expectedCount}, got {req.Events.Count}");
                        }
                        exp.Remove("event_count");
                    }

                    if (exp.TryGetValue("path", out var pathObj))
                    {
                        string expectedPath = pathObj as string;
                        string actualPath = new Uri(req.Url).AbsolutePath;
                        if (!string.Equals(actualPath, expectedPath, StringComparison.Ordinal))
                        {
                            errors.Add($"requests[{i}].path: expected {expectedPath}, got {actualPath}");
                        }
                        exp.Remove("path");
                    }

                    var actualReqDict = new Dictionary<string, object>(StringComparer.Ordinal)
                    {
                        ["url"] = req.Url,
                        ["headers"] = req.HeadersAsObjectDict(),
                        ["status"] = (long)req.StatusCode
                    };
                    Match(actualReqDict, exp, bindings, $"requests[{i}]", errors);
                }
            }

            if (expect.TryGetValue("queued_after", out var qaObj))
            {
                long expectedQueued = Convert.ToInt64(qaObj);
                if (result.Queued.Count != expectedQueued)
                {
                    errors.Add($"expected {expectedQueued} queued events, got {result.Queued.Count}");
                }
            }

            Assert.True(errors.Count == 0, $"{name} ({description}) failed:\n  " + string.Join("\n  ", errors));
        }

        private static async Task<RunResult> RunVectorAsync(Dictionary<string, object> vector)
        {
            long clock = T0;
            var store = new MemoryKeyValueStore();
            var queue = new MemoryEventQueue();
            var lifecycle = new ManualLifecycle();
            var responses = new Queue<Dictionary<string, object>>();
            if (vector.TryGetValue("responses", out var respObj) && respObj is List<object> respList)
            {
                foreach (var item in respList)
                {
                    responses.Enqueue((Dictionary<string, object>)item);
                }
            }

            var collector = new FakeCollector(responses);
            var cfgDict = vector.TryGetValue("config", out var cObj) && cObj is Dictionary<string, object> cd
                ? cd
                : new Dictionary<string, object>();

            var rng = new Random(12345);
            AriesClient CreateClient()
            {
                var consent = new Consent(true, true);
                if (cfgDict.TryGetValue("consent", out var conObj) && conObj is Dictionary<string, object> conDict)
                {
                    consent = new Consent(Convert.ToBoolean(conDict["analytics"]), Convert.ToBoolean(conDict["ads"]));
                }

                string audience = cfgDict.TryGetValue("audience", out var audObj) ? audObj as string : Audience.General;

                PrestigeConfig prestige = null;
                if (cfgDict.TryGetValue("prestige", out var pObj) && pObj is Dictionary<string, object> pDict)
                {
                    int initRun = pDict.TryGetValue("initial_run_number", out var ir) && ir != null
                        ? Convert.ToInt32(ir)
                        : 1;
                    prestige = new PrestigeConfig { InitialRunNumber = initRun };
                }

                return new AriesClient(new AriesConfig
                {
                    Endpoint = "https://collector.test",
                    AppKey = AppKey,
                    App = new AppInfo
                    {
                        AppId = "com.example.conformance",
                        AppVersion = "1.0.0",
                        Store = Store.GooglePlay
                    },
                    Device = new DeviceInfo
                    {
                        Platform = Platform.Android,
                        Runtime = RuntimeType.WebView
                    },
                    Audience = audience,
                    Consent = consent,
                    Prestige = prestige,
                    SessionTimeoutMs = AriesConstants.DefaultSessionTimeoutMs,
                    FlushIntervalMs = 0,
                    FlushAtEvents = int.MaxValue,
                    Store = store,
                    Queue = queue,
                    Lifecycle = lifecycle,
                    HttpTransport = collector,
                    NowMs = () => clock,
                    NextRandom = () => rng.NextDouble()
                });
            }

            var client = CreateClient();

            async Task ExecStepAsync(Dictionary<string, object> step)
            {
                string op = (string)step["op"];
                switch (op)
                {
                    case "advance":
                        clock += Convert.ToInt64(step["ms"]);
                        return;
                    case "background":
                        lifecycle.SetState(LifecycleState.Background);
                        return;
                    case "foreground":
                        lifecycle.SetState(LifecycleState.Foreground);
                        return;
                    case "flush":
                        await client.FlushAsync();
                        return;
                    case "relaunch":
                        client.Shutdown();
                        lifecycle = new ManualLifecycle();
                        if (step.TryGetValue("after_ms", out var afterMs) && afterMs != null)
                        {
                            clock += Convert.ToInt64(afterMs);
                        }
                        client = CreateClient();
                        return;
                    case "repeat":
                        int times = Convert.ToInt32(step["times"]);
                        var inner = (Dictionary<string, object>)step["step"];
                        for (int i = 0; i < times; i++)
                        {
                            await ExecStepAsync(inner);
                        }
                        return;
                    default:
                        DispatchEventOrState(client, op, step);
                        return;
                }
            }

            var steps = (List<object>)vector["steps"];
            foreach (var s in steps)
            {
                await ExecStepAsync((Dictionary<string, object>)s);
            }

            var queued = queue.Peek(int.MaxValue);
            var byId = new Dictionary<string, AriesEvent>(StringComparer.Ordinal);
            foreach (var req in collector.Requests)
            {
                foreach (var ev in req.Events)
                {
                    byId[ev.EventId] = ev;
                }
            }
            foreach (var ev in queued)
            {
                byId[ev.EventId] = ev;
            }

            var allEvents = byId.Values.OrderBy(e => e.Seq).ToList();
            return new RunResult
            {
                Events = allEvents,
                Queued = queued,
                Requests = collector.Requests
            };
        }

        private static void DispatchEventOrState(AriesClient client, string op, Dictionary<string, object> step)
        {
            var props = step.TryGetValue("props", out var pObj) && pObj is Dictionary<string, object> pd
                ? pd
                : new Dictionary<string, object>();

            switch (op)
            {
                case "attempt_start":
                    AriesContext ctx = props.TryGetValue("context", out var cObj) && cObj is Dictionary<string, object> cd
                        ? AriesContext.FromDictionary(cd)
                        : null;
                    client.AttemptStart(ctx);
                    break;
                case "attempt_end":
                    client.AttemptEnd(new AttemptEndProperties
                    {
                        Result = GetStr(props, "result"),
                        ResultDetail = GetStr(props, "result_detail"),
                        DurationMs = GetNullableLong(props, "duration_ms"),
                        Completion = GetNullableDouble(props, "completion"),
                        Score = GetNullableDouble(props, "score"),
                        Rank = GetNullableInt(props, "rank"),
                        RankTotal = GetNullableInt(props, "rank_total"),
                        Context = GetContext(props)
                    });
                    break;
                case "currency_change":
                    client.CurrencyChange(new CurrencyChangeProperties
                    {
                        CurrencyId = GetStr(props, "currency_id"),
                        Direction = GetStr(props, "direction"),
                        Amount = Convert.ToDouble(props["amount"]),
                        BalanceAfter = Convert.ToDouble(props["balance_after"]),
                        Reason = GetStr(props, "reason"),
                        TransactionId = GetStr(props, "transaction_id"),
                        Context = GetContext(props)
                    });
                    break;
                case "item_change":
                    client.ItemChange(new ItemChangeProperties
                    {
                        ItemId = GetStr(props, "item_id"),
                        ItemType = GetStr(props, "item_type"),
                        Direction = GetStr(props, "direction"),
                        Quantity = Convert.ToInt64(props["quantity"]),
                        Reason = GetStr(props, "reason"),
                        TransactionId = GetStr(props, "transaction_id"),
                        Context = GetContext(props)
                    });
                    break;
                case "ad_offer":
                    client.AdOffer(new AdOfferProperties
                    {
                        Placement = GetStr(props, "placement"),
                        Format = GetStr(props, "format"),
                        FormatDetail = GetStr(props, "format_detail"),
                        Accepted = Convert.ToBoolean(props["accepted"]),
                        Context = GetContext(props)
                    });
                    break;
                case "ad_impression":
                    client.AdImpression(new AdImpressionProperties
                    {
                        Format = GetStr(props, "format"),
                        FormatDetail = GetStr(props, "format_detail"),
                        Placement = GetStr(props, "placement"),
                        Network = GetStr(props, "network"),
                        Revenue = GetNullableDouble(props, "revenue"),
                        RevenueCurrency = GetStr(props, "revenue_currency"),
                        RevenuePrecision = GetStr(props, "revenue_precision"),
                        Context = GetContext(props)
                    });
                    break;
                case "ad_reward":
                    client.AdReward(new AdRewardProperties
                    {
                        Placement = GetStr(props, "placement"),
                        Verification = GetStr(props, "verification"),
                        Context = GetContext(props)
                    });
                    break;
                case "offer_shown":
                    var prodIds = ((List<object>)props["product_ids"]).Select(x => (string)x).ToList();
                    client.OfferShown(new OfferShownProperties
                    {
                        OfferId = GetStr(props, "offer_id"),
                        ProductIds = prodIds,
                        Trigger = GetStr(props, "trigger"),
                        Context = GetContext(props)
                    });
                    break;
                case "purchase":
                    double? usdVal = step.TryGetValue("usd_value", out var uObj) && uObj != null
                        ? Convert.ToDouble(uObj)
                        : (double?)null;
                    client.Purchase(new PurchaseProperties
                    {
                        ProductId = GetStr(props, "product_id"),
                        ProductType = GetStr(props, "product_type"),
                        PriceMicros = Convert.ToInt64(props["price_micros"]),
                        Currency = GetStr(props, "currency"),
                        TransactionRef = GetStr(props, "transaction_ref"),
                        Validation = GetStr(props, "validation"),
                        Context = GetContext(props)
                    }, usdVal);
                    break;
                case "experiment_exposure":
                    client.ExperimentExposure(new ExperimentExposureProperties
                    {
                        ExperimentId = GetStr(props, "experiment_id"),
                        VariantId = GetStr(props, "variant_id"),
                        Source = GetStr(props, "source"),
                        Context = GetContext(props)
                    });
                    break;
                case "milestone":
                    client.Milestone(new MilestoneProperties
                    {
                        MilestoneType = GetStr(props, "milestone_type"),
                        MilestoneTypeDetail = GetStr(props, "milestone_type_detail"),
                        Value = props["value"],
                        Name = GetStr(props, "name"),
                        Context = GetContext(props)
                    });
                    break;
                case "onboarding_step":
                    client.OnboardingStep(new OnboardingStepProperties
                    {
                        FunnelId = GetStr(props, "funnel_id"),
                        StepIndex = Convert.ToInt32(props["step_index"]),
                        StepName = GetStr(props, "step_name"),
                        Status = GetStr(props, "status"),
                        Context = GetContext(props)
                    });
                    break;
                case "install_attribution":
                    client.InstallAttribution(new InstallAttributionProperties
                    {
                        Source = GetStr(props, "source"),
                        SourceDetail = GetStr(props, "source_detail"),
                        Provider = GetStr(props, "provider"),
                        Network = GetStr(props, "network"),
                        Campaign = GetStr(props, "campaign"),
                        CampaignId = GetStr(props, "campaign_id"),
                        Adgroup = GetStr(props, "adgroup"),
                        AdgroupId = GetStr(props, "adgroup_id"),
                        Creative = GetStr(props, "creative"),
                        CreativeId = GetStr(props, "creative_id"),
                        Medium = GetStr(props, "medium"),
                        TouchType = GetStr(props, "touch_type"),
                        TouchTs = GetNullableLong(props, "touch_ts"),
                        InstallBeginTs = GetNullableLong(props, "install_begin_ts"),
                        Referrer = GetStr(props, "referrer"),
                        ClickId = GetStr(props, "click_id"),
                        Context = GetContext(props)
                    });
                    break;
                case "tech_load":
                    client.TechLoad(new TechLoadProperties
                    {
                        Phase = GetStr(props, "phase"),
                        DurationMs = Convert.ToInt64(props["duration_ms"]),
                        Context = GetContext(props)
                    });
                    break;
                case "tech_performance":
                    client.TechPerformance(new TechPerformanceProperties
                    {
                        WindowMs = Convert.ToInt64(props["window_ms"]),
                        FpsP50 = Convert.ToDouble(props["fps_p50"]),
                        FpsP5 = Convert.ToDouble(props["fps_p5"]),
                        MemoryMb = GetNullableDouble(props, "memory_mb"),
                        Context = GetContext(props)
                    });
                    break;
                case "custom":
                    client.Track((string)step["name"], props);
                    break;
                case "set_consent":
                    var valDict = (Dictionary<string, object>)step["value"];
                    client.SetConsent(Convert.ToBoolean(valDict["analytics"]), Convert.ToBoolean(valDict["ads"]));
                    break;
                case "set_user_id":
                    client.SetUserId(step["value"] as string);
                    break;
                case "set_ad_id":
                    client.SetAdId(step["value"] as string);
                    break;
                case "set_entitlements":
                    var list = ((List<object>)step["value"]).Select(x => (string)x).ToList();
                    client.SetEntitlements(list);
                    break;
                case "set_player_level":
                    client.SetPlayerLevel(Convert.ToInt32(step["value"]));
                    break;
                case "set_run_number":
                    client.SetRunNumber(Convert.ToInt32(step["value"]));
                    break;
                default:
                    throw new InvalidOperationException($"Unknown op '{op}'.");
            }
        }

        private static void Match(
            object actual,
            object expected,
            Dictionary<string, object> bindings,
            string path,
            List<string> errors)
        {
            if (expected is string s && s.StartsWith("$", StringComparison.Ordinal))
            {
                if (bindings.TryGetValue(s, out var bound))
                {
                    if (!JsonEquals(bound, actual))
                    {
                        errors.Add($"{path}: expected {s}={MiniJson.Serialize(bound)}, got {MiniJson.Serialize(actual)}");
                    }
                }
                else
                {
                    foreach (var kv in bindings)
                    {
                        if (JsonEquals(kv.Value, actual))
                        {
                            errors.Add($"{path}: {s} has the same value as {kv.Key}");
                        }
                    }
                    bindings[s] = actual;
                }
                return;
            }

            if (expected is Dictionary<string, object> expDict)
            {
                if (expDict.TryGetValue("$offset", out var offsetKeyObj))
                {
                    string offsetKey = (string)offsetKeyObj;
                    long baseVal = Convert.ToInt64(bindings[offsetKey]);
                    long ms = Convert.ToInt64(expDict["ms"]);
                    long expectedVal = baseVal + ms;
                    if (actual == null || Convert.ToInt64(actual) != expectedVal)
                    {
                        errors.Add($"{path}: expected {offsetKey} + {ms} ({expectedVal}), got {MiniJson.Serialize(actual)}");
                    }
                    return;
                }

                var actualDict = actual as Dictionary<string, object>;
                foreach (var kv in expDict)
                {
                    if (kv.Key == "absent")
                    {
                        var paths = (List<object>)kv.Value;
                        foreach (string dotted in paths.Select(x => (string)x))
                        {
                            object found = ResolvePath(actualDict, dotted);
                            if (found != null)
                            {
                                errors.Add($"{path}.{dotted}: expected absent, got {MiniJson.Serialize(found)}");
                            }
                        }
                        continue;
                    }

                    object actualChild = null;
                    if (actualDict != null && actualDict.TryGetValue(kv.Key, out var child))
                    {
                        actualChild = child;
                    }
                    Match(actualChild, kv.Value, bindings, $"{path}.{kv.Key}", errors);
                }
                return;
            }

            if (!JsonEquals(actual, expected))
            {
                errors.Add($"{path}: expected {MiniJson.Serialize(expected)}, got {MiniJson.Serialize(actual)}");
            }
        }

        private static object ResolvePath(Dictionary<string, object> root, string dotted)
        {
            object current = root;
            foreach (string part in dotted.Split('.'))
            {
                if (current is Dictionary<string, object> d && d.TryGetValue(part, out var next))
                {
                    current = next;
                }
                else
                {
                    return null;
                }
            }
            return current;
        }

        private static bool JsonEquals(object a, object b)
        {
            if (a == null && b == null) return true;
            if (a == null || b == null) return false;
            if (IsNumber(a) && IsNumber(b))
            {
                return Math.Abs(Convert.ToDouble(a) - Convert.ToDouble(b)) < 1e-9;
            }
            return string.Equals(MiniJson.Serialize(a), MiniJson.Serialize(b), StringComparison.Ordinal);
        }

        private static bool IsNumber(object o)
        {
            return o is int || o is long || o is double || o is float || o is decimal;
        }

        private static void ValidateEventsWithSpecSchema(List<AriesEvent> events, string vectorName)
        {
            if (events.Count == 0) return;
            string validatorScript = Path.Combine(RepoRoot, "spec", "tools", "validate.mjs");
            if (!File.Exists(validatorScript)) return;

            string tempFile = Path.Combine(Path.GetTempPath(), $"aries-unity-{vectorName}-{Guid.NewGuid():N}.jsonl");
            try
            {
                File.WriteAllLines(tempFile, events.Select(e => e.ToJson()), new UTF8Encoding(false));
                var psi = new ProcessStartInfo("node", $"\"{validatorScript}\" v0.1 --file \"{tempFile}\"")
                {
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    UseShellExecute = false
                };
                using (var proc = Process.Start(psi))
                {
                    string stdout = proc.StandardOutput.ReadToEnd();
                    string stderr = proc.StandardError.ReadToEnd();
                    proc.WaitForExit();
                    Assert.True(proc.ExitCode == 0, $"Schema validation failed for {vectorName}:\n{stdout}\n{stderr}");
                }
            }
            finally
            {
                if (File.Exists(tempFile)) File.Delete(tempFile);
            }
        }

        private static string GetStr(Dictionary<string, object> d, string key) =>
            d.TryGetValue(key, out var v) ? v as string : null;

        private static long? GetNullableLong(Dictionary<string, object> d, string key) =>
            d.TryGetValue(key, out var v) && v != null ? Convert.ToInt64(v) : (long?)null;

        private static int? GetNullableInt(Dictionary<string, object> d, string key) =>
            d.TryGetValue(key, out var v) && v != null ? Convert.ToInt32(v) : (int?)null;

        private static double? GetNullableDouble(Dictionary<string, object> d, string key) =>
            d.TryGetValue(key, out var v) && v != null ? Convert.ToDouble(v) : (double?)null;

        private static AriesContext GetContext(Dictionary<string, object> d) =>
            d.TryGetValue("context", out var v) && v is Dictionary<string, object> cd
                ? AriesContext.FromDictionary(cd)
                : null;

        private sealed class RunResult
        {
            public List<AriesEvent> Events;
            public IReadOnlyList<AriesEvent> Queued;
            public List<RecordedRequest> Requests;
        }

        private sealed class RecordedRequest
        {
            public string Url;
            public Dictionary<string, string> Headers;
            public List<AriesEvent> Events;
            public int StatusCode;

            public Dictionary<string, object> HeadersAsObjectDict()
            {
                var d = new Dictionary<string, object>(StringComparer.Ordinal);
                foreach (var kv in Headers) d[kv.Key] = kv.Value;
                return d;
            }
        }

        private sealed class FakeCollector : IHttpTransport
        {
            private readonly Queue<Dictionary<string, object>> _responses;
            public List<RecordedRequest> Requests { get; } = new List<RecordedRequest>();

            public FakeCollector(Queue<Dictionary<string, object>> responses)
            {
                _responses = responses;
            }

            public Task<HttpResponseData> SendAsync(HttpRequestData request)
            {
                byte[] bodyBytes = request.Body ?? Array.Empty<byte>();
                if (request.Headers.TryGetValue("Content-Encoding", out var enc) &&
                    string.Equals(enc, "gzip", StringComparison.OrdinalIgnoreCase))
                {
                    bodyBytes = BatchTransport.GzipDecompress(bodyBytes);
                }

                string json = Encoding.UTF8.GetString(bodyBytes);
                var parsed = (Dictionary<string, object>)MiniJson.Deserialize(json);
                var rawEvents = (List<object>)parsed["events"];
                var events = rawEvents.Select(e => AriesEvent.FromDictionary((Dictionary<string, object>)e)).ToList();

                HttpResponseData response;
                if (_responses.Count == 0)
                {
                    response = new HttpResponseData
                    {
                        StatusCode = 200,
                        Body = MiniJson.Serialize(new Dictionary<string, object>
                        {
                            ["accepted"] = (long)events.Count,
                            ["duplicates"] = 0L,
                            ["rejected"] = new List<object>()
                        })
                    };
                }
                else
                {
                    var next = _responses.Dequeue();
                    int status = Convert.ToInt32(next["status"]);
                    var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                    if (next.TryGetValue("headers", out var hObj) && hObj is Dictionary<string, object> hDict)
                    {
                        foreach (var kv in hDict) headers[kv.Key] = kv.Value?.ToString();
                    }

                    string resBody = "{}";
                    if (next.TryGetValue("reject_first", out var rfObj) && rfObj is string reason && events.Count > 0)
                    {
                        resBody = MiniJson.Serialize(new Dictionary<string, object>
                        {
                            ["accepted"] = (long)(events.Count - 1),
                            ["duplicates"] = 0L,
                            ["rejected"] = new List<object>
                            {
                                new Dictionary<string, object>
                                {
                                    ["event_id"] = events[0].EventId,
                                    ["reason"] = reason
                                }
                            }
                        });
                    }
                    response = new HttpResponseData { StatusCode = status, Headers = headers, Body = resBody };
                }

                Requests.Add(new RecordedRequest
                {
                    Url = request.Url,
                    Headers = new Dictionary<string, string>(request.Headers, StringComparer.Ordinal),
                    Events = events,
                    StatusCode = response.StatusCode
                });

                return Task.FromResult(response);
            }
        }
    }
}
