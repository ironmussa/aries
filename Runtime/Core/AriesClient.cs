using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace Aries
{
    /// <summary>
    /// Core Aries v0.1 telemetry producer. Pure C# with no UnityEngine dependency,
    /// enabling deterministic unit and conformance testing alongside Unity runtime hosting.
    /// </summary>
    public sealed class AriesClient : IDisposable
    {
        private const string KeyInstallId = "install_id";
        private const string KeySeq = "seq";
        private const string KeySession = "session";
        private const string KeyAttempt = "attempt";
        private const string KeyRun = "run";
        private const string KeySpendUsd = "spend_usd";
        private const string KeyAttribution = "attribution";

        private static readonly Regex CustomEventNameRegex =
            new Regex(@"^custom\.[a-z][a-z0-9_]{0,63}$", RegexOptions.Compiled);

        private static readonly string[] RawAttributionFields = { "referrer", "click_id" };

        private readonly AriesConfig _config;
        private readonly IKeyValueStore _store;
        private readonly IEventQueue _queue;
        private readonly ILifecycle _lifecycle;
        private readonly Func<long> _nowMs;
        private readonly Func<double> _nextRandom;
        private readonly Action<string> _warnLogger;
        private readonly BatchTransport _transport;
        private readonly object _lock = new object();

        private readonly HashSet<long> _unsentSeqs = new HashSet<long>();
        private readonly HashSet<string> _seenExperiments = new HashSet<string>(StringComparer.Ordinal);
        private IDisposable _lifecycleSub;
        private bool _disposed;

        private string _installId = string.Empty;
        private long _seq;
        private SessionRecord _session;
        private AttemptRecord _attempt;
        private RunRecord _run;
        private double _spendUsd;
        private Consent _consent;
        private string _userId;
        private string _adId;
        private List<string> _entitlements;
        private int? _playerLevel;
        private readonly DeviceInfo _device;

        public AriesClient(AriesConfig config)
        {
            _config = config ?? throw new ArgumentNullException(nameof(config));
            if (string.IsNullOrWhiteSpace(config.Endpoint)) throw new ArgumentException("Endpoint is required.", nameof(config));
            if (string.IsNullOrWhiteSpace(config.AppKey)) throw new ArgumentException("AppKey is required.", nameof(config));
            if (config.App == null) throw new ArgumentException("App is required.", nameof(config));

            _store = config.Store ?? new MemoryKeyValueStore();
            _queue = config.Queue ?? new MemoryEventQueue();
            _lifecycle = config.Lifecycle ?? new ManualLifecycle();
            _nowMs = config.NowMs ?? (() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            _nextRandom = config.NextRandom;
            _warnLogger = config.WarnLogger;
            _consent = config.Consent != null ? config.Consent.Clone() : new Consent(false, false);
            _device = config.Device ?? new DeviceInfo { Platform = Platform.Other, PlatformDetail = "dotnet", Runtime = RuntimeType.Native };

            IHttpTransport http = config.HttpTransport ?? new HttpClientTransport();
            _transport = new BatchTransport(
                _queue,
                config.Endpoint,
                config.AppKey,
                http,
                config.GetAttestation,
                _nowMs,
                _nextRandom,
                config.Compress,
                ReportRejected,
                OnSettled);

            Start();
        }

        public string InstallId => _installId;
        public string SessionId => _session?.Id;
        public string SpendTier => Aries.SpendTier.FromUsd(_spendUsd);
        public long BlockedUntil => _transport.BlockedUntil;
        public int QueuedCount => _queue.Count();

        // --- Lifecycle ------------------------------------------------------------

        private void Start()
        {
            long now = _nowMs();
            bool firstOpen = false;
            _installId = _store.Get(KeyInstallId) ?? string.Empty;
            if (string.IsNullOrEmpty(_installId))
            {
                _installId = NextUuid(now);
                _store.Set(KeyInstallId, _installId);
                firstOpen = true;
            }

            long storedSeq = 0;
            string seqRaw = _store.Get(KeySeq);
            if (!string.IsNullOrEmpty(seqRaw))
            {
                long.TryParse(seqRaw, NumberStyles.Integer, CultureInfo.InvariantCulture, out storedSeq);
            }
            _seq = Math.Max(storedSeq, _queue.MaxSeq());

            string spendRaw = _store.Get(KeySpendUsd);
            if (!string.IsNullOrEmpty(spendRaw))
            {
                double.TryParse(spendRaw, NumberStyles.Float, CultureInfo.InvariantCulture, out _spendUsd);
            }

            if (_config.Prestige != null)
            {
                _run = LoadRun() ?? new RunRecord
                {
                    Id = NextUuid(now),
                    Number = _config.Prestige.InitialRunNumber > 0 ? _config.Prestige.InitialRunNumber : 1
                };
                SaveRun(_run);
            }

            var previous = LoadSession();
            var openAttempt = LoadAttempt();
            if (openAttempt != null && previous != null)
            {
                EmitInternal(
                    "attempt_end",
                    new Dictionary<string, object>(StringComparer.Ordinal)
                    {
                        ["result"] = "interrupted",
                        ["duration_ms"] = Math.Max(0L, previous.LastActivity - openAttempt.StartedAt)
                    },
                    clientTsOverride: previous.LastActivity,
                    sessionIdOverride: openAttempt.SessionId,
                    attemptIdOverride: openAttempt.Id);
            }
            _attempt = null;
            _store.Remove(KeyAttempt);

            if (previous != null && now - previous.LastActivity <= _config.SessionTimeoutMs)
            {
                _session = new SessionRecord
                {
                    Id = previous.Id,
                    StartedAt = previous.StartedAt,
                    LastActivity = now,
                    ForegroundMs = previous.ForegroundMs,
                    ForegroundSince = now,
                    HiddenAt = null
                };
                SaveSession(_session);
            }
            else
            {
                if (previous != null)
                {
                    long duration = previous.ForegroundMs +
                        (previous.ForegroundSince.HasValue ? previous.LastActivity - previous.ForegroundSince.Value : 0L);
                    EmitInternal(
                        "session_end",
                        new Dictionary<string, object>(StringComparer.Ordinal)
                        {
                            ["duration_ms"] = Math.Max(0L, duration),
                            ["recovered"] = true
                        },
                        clientTsOverride: previous.LastActivity,
                        sessionIdOverride: previous.Id);
                }
                BeginSession(firstOpen);
            }

            SendPendingAttribution();
            _lifecycleSub = _lifecycle.Subscribe(OnLifecycle);
        }

        private void BeginSession(bool firstOpen)
        {
            long now = _nowMs();
            _session = new SessionRecord
            {
                Id = NextUuid(now),
                StartedAt = now,
                LastActivity = now,
                ForegroundMs = 0,
                ForegroundSince = now,
                HiddenAt = null
            };
            _seenExperiments.Clear();
            SaveSession(_session);

            var props = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["first_open"] = firstOpen
            };
            if (_config.SessionTimeoutMs != AriesConstants.DefaultSessionTimeoutMs)
            {
                props["inactivity_timeout_s"] = (long)Math.Round(_config.SessionTimeoutMs / 1000.0);
            }
            EmitInternal("session_start", props);
        }

        private void OnLifecycle(LifecycleState state)
        {
            bool shouldFlush = false;
            lock (_lock)
            {
                if (_disposed || _session == null) return;
                long now = _nowMs();

                if (state == LifecycleState.Background)
                {
                    bool wasForeground = _session.ForegroundSince.HasValue;
                    if (wasForeground)
                    {
                        _session.ForegroundMs += now - _session.ForegroundSince.Value;
                    }
                    _session.ForegroundSince = null;
                    _session.HiddenAt = now;
                    _session.LastActivity = now;
                    SaveSession(_session);
                    if (wasForeground)
                    {
                        EmitInternal(
                            "session_pause",
                            new Dictionary<string, object>(StringComparer.Ordinal)
                            {
                                ["duration_ms"] = Math.Max(0L, _session.ForegroundMs)
                            });
                    }
                }
                else if (_session.HiddenAt.HasValue && now - _session.HiddenAt.Value > _config.SessionTimeoutMs)
                {
                    EmitInternal(
                        "session_end",
                        new Dictionary<string, object>(StringComparer.Ordinal)
                        {
                            ["duration_ms"] = Math.Max(0L, _session.ForegroundMs)
                        },
                        clientTsOverride: _session.HiddenAt.Value);
                    BeginSession(false);
                }
                else
                {
                    _session.ForegroundSince = now;
                    _session.HiddenAt = null;
                    _session.LastActivity = now;
                    SaveSession(_session);
                }
                // Also on the way to the background: the player may never come back.
                shouldFlush = _config.FlushIntervalMs > 0;
            }

            if (shouldFlush)
            {
                _ = FlushAsync();
            }
        }

        public Task<FlushSummary> FlushAsync()
        {
            return _transport.FlushAsync();
        }

        public void Shutdown()
        {
            lock (_lock)
            {
                if (_disposed) return;
                _disposed = true;
                _lifecycleSub?.Dispose();
                _lifecycleSub = null;
            }
        }

        public void Dispose()
        {
            Shutdown();
        }

        // --- Player state ---------------------------------------------------------

        public void SetConsent(Consent consent)
        {
            if (consent == null) throw new ArgumentNullException(nameof(consent));
            lock (_lock)
            {
                _consent = consent.Clone();
                SendPendingAttribution();
            }
        }

        public void SetConsent(bool analytics, bool ads)
        {
            SetConsent(new Consent(analytics, ads));
        }

        public void SetUserId(string userId)
        {
            lock (_lock) _userId = userId;
        }

        /// <summary>Only sent when ad consent is granted and the audience is general.</summary>
        public void SetAdId(string adId)
        {
            lock (_lock) _adId = adId;
        }

        public void SetEntitlements(IEnumerable<string> entitlements)
        {
            lock (_lock)
            {
                if (entitlements == null)
                {
                    _entitlements = null;
                    return;
                }
                var unique = new List<string>();
                var seen = new HashSet<string>(StringComparer.Ordinal);
                foreach (var item in entitlements)
                {
                    if (!string.IsNullOrEmpty(item) && seen.Add(item))
                    {
                        unique.Add(item);
                    }
                }
                _entitlements = unique;
            }
        }

        public void SetPlayerLevel(int level)
        {
            lock (_lock) _playerLevel = level;
        }

        public void SetRunNumber(int runNumber)
        {
            lock (_lock)
            {
                if (_run == null)
                {
                    throw new InvalidOperationException("Run tracking is disabled: set Prestige in AriesConfig.");
                }
                _run.Number = runNumber;
                SaveRun(_run);
            }
        }

        // --- Core events ----------------------------------------------------------

        public string AttemptStart(AriesContext context = null)
        {
            lock (_lock)
            {
                if (_attempt != null)
                {
                    Warn("AttemptStart called while an attempt is open; closing it with result 'quit'");
                    AttemptEndInternal(new AttemptEndProperties
                    {
                        Result = "quit",
                        DurationMs = Math.Max(0L, _nowMs() - _attempt.StartedAt)
                    });
                }

                long now = _nowMs();
                _attempt = new AttemptRecord
                {
                    Id = NextUuid(now),
                    StartedAt = now,
                    SessionId = _session.Id
                };
                SaveAttempt(_attempt);

                var props = new Dictionary<string, object>(StringComparer.Ordinal);
                if (context != null) props["context"] = context.ToDictionary();
                EmitInternal("attempt_start", props);
                return _attempt.Id;
            }
        }

        public void AttemptEnd(AttemptEndProperties props)
        {
            if (props == null) throw new ArgumentNullException(nameof(props));
            lock (_lock) AttemptEndInternal(props);
        }

        private void AttemptEndInternal(AttemptEndProperties props)
        {
            if (_attempt == null)
            {
                Warn("AttemptEnd called without an open attempt; ignored");
                return;
            }
            long duration = props.DurationMs ?? Math.Max(0L, _nowMs() - _attempt.StartedAt);
            EmitInternal("attempt_end", props.ToDictionary(duration));
            _attempt = null;
            _store.Remove(KeyAttempt);
        }

        public void CurrencyChange(CurrencyChangeProperties props)
        {
            if (props == null) throw new ArgumentNullException(nameof(props));
            lock (_lock) EmitInternal("currency_change", props.ToDictionary());
        }

        public void ItemChange(ItemChangeProperties props)
        {
            if (props == null) throw new ArgumentNullException(nameof(props));
            lock (_lock) EmitInternal("item_change", props.ToDictionary());
        }

        public void AdOffer(AdOfferProperties props)
        {
            if (props == null) throw new ArgumentNullException(nameof(props));
            lock (_lock) EmitInternal("ad_offer", props.ToDictionary());
        }

        public void AdImpression(AdImpressionProperties props)
        {
            if (props == null) throw new ArgumentNullException(nameof(props));
            lock (_lock) EmitInternal("ad_impression", props.ToDictionary());
        }

        public void AdReward(AdRewardProperties props)
        {
            if (props == null) throw new ArgumentNullException(nameof(props));
            lock (_lock) EmitInternal("ad_reward", props.ToDictionary());
        }

        public void OfferShown(OfferShownProperties props)
        {
            if (props == null) throw new ArgumentNullException(nameof(props));
            lock (_lock) EmitInternal("offer_shown", props.ToDictionary());
        }

        /// <summary>
        /// Records a purchase. Validated purchases update the spend tier: USD prices count
        /// directly; for other currencies pass <paramref name="usdValue"/>.
        /// </summary>
        public void Purchase(PurchaseProperties props, double? usdValue = null)
        {
            if (props == null) throw new ArgumentNullException(nameof(props));
            lock (_lock)
            {
                if (!string.Equals(props.Validation, "none", StringComparison.Ordinal))
                {
                    double? usd = string.Equals(props.Currency, "USD", StringComparison.Ordinal)
                        ? props.PriceMicros / 1_000_000.0
                        : usdValue;

                    if (!usd.HasValue)
                    {
                        Warn($"purchase in {props.Currency} without usdValue: spend tier not updated");
                    }
                    else
                    {
                        _spendUsd += usd.Value;
                        _store.Set(KeySpendUsd, _spendUsd.ToString("R", CultureInfo.InvariantCulture));
                    }
                }
                EmitInternal("purchase", props.ToDictionary());
            }
        }

        public void ExperimentExposure(ExperimentExposureProperties props)
        {
            if (props == null) throw new ArgumentNullException(nameof(props));
            lock (_lock)
            {
                string key = props.ExperimentId + "\u0000" + props.VariantId;
                if (!_seenExperiments.Add(key)) return;
                EmitInternal("experiment_exposure", props.ToDictionary());
            }
        }

        public void Milestone(MilestoneProperties props)
        {
            if (props == null) throw new ArgumentNullException(nameof(props));
            lock (_lock)
            {
                EmitInternal("milestone", props.ToDictionary());
                if (string.Equals(props.MilestoneType, "prestige", StringComparison.Ordinal) && _run != null)
                {
                    _run = new RunRecord
                    {
                        Id = NextUuid(_nowMs()),
                        Number = _run.Number + 1
                    };
                    SaveRun(_run);
                }
            }
        }

        public void OnboardingStep(OnboardingStepProperties props)
        {
            if (props == null) throw new ArgumentNullException(nameof(props));
            lock (_lock) EmitInternal("onboarding_step", props.ToDictionary());
        }

        public void TechLoad(TechLoadProperties props)
        {
            if (props == null) throw new ArgumentNullException(nameof(props));
            lock (_lock) EmitInternal("tech.load", props.ToDictionary());
        }

        public void TechPerformance(TechPerformanceProperties props)
        {
            if (props == null) throw new ArgumentNullException(nameof(props));
            lock (_lock) EmitInternal("tech.performance", props.ToDictionary());
        }

        public void InstallAttribution(InstallAttributionProperties props)
        {
            if (props == null) throw new ArgumentNullException(nameof(props));
            lock (_lock)
            {
                var record = LoadAttribution();
                var dict = props.ToDictionary();
                string key = AttributionKey(dict);
                if (record.Sent.Contains(key)) return;
                for (int i = 0; i < record.Pending.Count; i++)
                {
                    if (string.Equals(AttributionKey(record.Pending[i]), key, StringComparison.Ordinal))
                    {
                        return;
                    }
                }

                record.Pending.Add(dict);
                SaveAttribution(record);
                SendPendingAttribution();
            }
        }

        public void Track(string customEventName, IDictionary<string, object> properties = null)
        {
            lock (_lock)
            {
                if (string.IsNullOrEmpty(customEventName) || !CustomEventNameRegex.IsMatch(customEventName))
                {
                    Warn($"invalid custom event name \"{customEventName}\"; ignored");
                    return;
                }
                var copy = properties != null
                    ? new Dictionary<string, object>(properties, StringComparer.Ordinal)
                    : new Dictionary<string, object>(StringComparer.Ordinal);
                EmitInternal(customEventName, copy);
            }
        }

        // --- Attribution bookkeeping ----------------------------------------------

        private void SendPendingAttribution()
        {
            if (!_consent.Analytics || _session == null) return;
            var record = LoadAttribution();
            if (record.Pending.Count == 0) return;

            bool rawAllowed = _consent.Ads && string.Equals(_config.Audience, Audience.General, StringComparison.Ordinal);
            for (int i = 0; i < record.Pending.Count; i++)
            {
                var pending = record.Pending[i];
                var props = new Dictionary<string, object>(pending, StringComparer.Ordinal);
                if (!rawAllowed)
                {
                    for (int f = 0; f < RawAttributionFields.Length; f++)
                    {
                        props.Remove(RawAttributionFields[f]);
                    }
                }
                EmitInternal("install_attribution", props);
                record.Sent.Add(AttributionKey(pending));
            }
            record.Pending.Clear();
            SaveAttribution(record);
        }

        private static string AttributionKey(Dictionary<string, object> dict)
        {
            string source = dict.TryGetValue("source", out var s) ? s as string ?? "" : "";
            string provider = dict.TryGetValue("provider", out var p) ? p as string ?? "" : "";
            return source + "\u0000" + provider;
        }

        // --- Envelope & Emission --------------------------------------------------

        private AriesEvent EmitInternal(
            string eventName,
            Dictionary<string, object> properties,
            long? clientTsOverride = null,
            string sessionIdOverride = null,
            string attemptIdOverride = null)
        {
            if (!_consent.Analytics && !AriesConstants.IsConsentExempt(eventName))
            {
                return null;
            }

            long now = _nowMs();
            long seq = _seq + 1;
            long clientTs = clientTsOverride ?? now;
            string eventId = NextUuid(now);

            var identity = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["install_id"] = _installId,
                ["session_id"] = sessionIdOverride ?? _session?.Id ?? string.Empty
            };
            if (!string.IsNullOrEmpty(_userId)) identity["user_id"] = _userId;
            if (_run != null) identity["run_id"] = _run.Id;
            string effectiveAttemptId = attemptIdOverride ?? _attempt?.Id;
            if (!string.IsNullOrEmpty(effectiveAttemptId)) identity["attempt_id"] = effectiveAttemptId;

            string adIdToSend = (!string.IsNullOrEmpty(_adId) &&
                                 _consent.Ads &&
                                 string.Equals(_config.Audience, Audience.General, StringComparison.Ordinal))
                ? _adId
                : null;

            var state = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["spend_tier"] = Aries.SpendTier.FromUsd(_spendUsd)
            };
            if (_entitlements != null)
            {
                var ent = new List<object>(_entitlements.Count);
                for (int i = 0; i < _entitlements.Count; i++) ent.Add(_entitlements[i]);
                state["entitlements"] = ent;
            }
            if (_playerLevel.HasValue) state["player_level"] = (long)_playerLevel.Value;
            if (_run != null) state["run_number"] = (long)_run.Number;

            var rawEnvelope = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["spec_version"] = AriesConstants.SpecVersion,
                ["event_id"] = eventId,
                ["event_name"] = eventName,
                ["seq"] = seq,
                ["time"] = new Dictionary<string, object>(StringComparer.Ordinal)
                {
                    ["client_ts"] = clientTs
                },
                ["identity"] = identity,
                ["app"] = _config.App.ToDictionary(),
                ["device"] = _device.ToDictionary(adIdToSend),
                ["privacy"] = new Dictionary<string, object>(StringComparer.Ordinal)
                {
                    ["audience"] = _config.Audience,
                    ["consent"] = new Dictionary<string, object>(StringComparer.Ordinal)
                    {
                        ["analytics"] = _consent.Analytics,
                        ["ads"] = _consent.Ads
                    }
                },
                ["state"] = state,
                ["properties"] = properties ?? new Dictionary<string, object>(StringComparer.Ordinal)
            };

            var ev = new AriesEvent(AriesConstants.SpecVersion, eventId, eventName, seq, clientTs, rawEnvelope);
            if (BatchTransport.Utf8ByteLength(ev.ToJson()) > AriesConstants.MaxEventBytes)
            {
                Warn($"event {eventName} is larger than {AriesConstants.MaxEventBytes} bytes; dropped");
                return null;
            }

            if (_config.Validator != null)
            {
                var errors = _config.Validator(ev);
                if (errors != null && errors.Count > 0)
                {
                    _warnLogger?.Invoke($"[aries] {eventName} does not conform to the spec:\n  {string.Join("\n  ", errors)}");
                }
            }

            _seq = seq;
            _store.Set(KeySeq, _seq.ToString(CultureInfo.InvariantCulture));
            if (!clientTsOverride.HasValue && _session != null)
            {
                _session.LastActivity = now;
                SaveSession(_session);
            }

            _queue.Add(ev);
            _unsentSeqs.Add(ev.Seq);

            if (_config.FlushAtEvents > 0 && _unsentSeqs.Count >= _config.FlushAtEvents)
            {
                _ = FlushAsync();
            }

            return ev;
        }

        private string NextUuid(long nowMs)
        {
            if (_nextRandom == null)
            {
                return UuidV7.Generate(nowMs);
            }
            return UuidV7.Generate(nowMs, bytes =>
            {
                for (int i = 0; i < bytes.Length; i++)
                {
                    bytes[i] = (byte)(int)Math.Floor(_nextRandom() * 256.0);
                }
            });
        }

        private void OnSettled(IReadOnlyCollection<long> seqs)
        {
            lock (_lock)
            {
                foreach (long s in seqs) _unsentSeqs.Remove(s);
            }
        }

        private void ReportRejected(IReadOnlyList<RejectedEvent> rejected)
        {
            if (!_config.Debug) return;
            for (int i = 0; i < rejected.Count; i++)
            {
                var r = rejected[i];
                string detail = string.IsNullOrEmpty(r.Detail) ? string.Empty : $" ({r.Detail})";
                Warn($"collector rejected {r.EventId}: {r.Reason}{detail}");
            }
        }

        private void Warn(string message)
        {
            if (_config.Debug)
            {
                _warnLogger?.Invoke($"[aries] {message}");
            }
        }

        // --- Persisted record serialization ---------------------------------------

        private SessionRecord LoadSession()
        {
            string raw = _store.Get(KeySession);
            if (string.IsNullOrEmpty(raw)) return null;
            if (!(MiniJson.Deserialize(raw) is Dictionary<string, object> d)) return null;
            return new SessionRecord
            {
                Id = d.TryGetValue("id", out var id) ? id as string : null,
                StartedAt = GetLong(d, "startedAt"),
                LastActivity = GetLong(d, "lastActivity"),
                ForegroundMs = GetLong(d, "foregroundMs"),
                ForegroundSince = GetNullableLong(d, "foregroundSince"),
                HiddenAt = GetNullableLong(d, "hiddenAt")
            };
        }

        private void SaveSession(SessionRecord s)
        {
            var d = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["id"] = s.Id,
                ["startedAt"] = s.StartedAt,
                ["lastActivity"] = s.LastActivity,
                ["foregroundMs"] = s.ForegroundMs,
                ["foregroundSince"] = s.ForegroundSince.HasValue ? (object)s.ForegroundSince.Value : null,
                ["hiddenAt"] = s.HiddenAt.HasValue ? (object)s.HiddenAt.Value : null
            };
            _store.Set(KeySession, MiniJson.Serialize(d));
        }

        private AttemptRecord LoadAttempt()
        {
            string raw = _store.Get(KeyAttempt);
            if (string.IsNullOrEmpty(raw)) return null;
            if (!(MiniJson.Deserialize(raw) is Dictionary<string, object> d)) return null;
            return new AttemptRecord
            {
                Id = d.TryGetValue("id", out var id) ? id as string : null,
                StartedAt = GetLong(d, "startedAt"),
                SessionId = d.TryGetValue("sessionId", out var sid) ? sid as string : null
            };
        }

        private void SaveAttempt(AttemptRecord a)
        {
            var d = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["id"] = a.Id,
                ["startedAt"] = a.StartedAt,
                ["sessionId"] = a.SessionId
            };
            _store.Set(KeyAttempt, MiniJson.Serialize(d));
        }

        private RunRecord LoadRun()
        {
            string raw = _store.Get(KeyRun);
            if (string.IsNullOrEmpty(raw)) return null;
            if (!(MiniJson.Deserialize(raw) is Dictionary<string, object> d)) return null;
            return new RunRecord
            {
                Id = d.TryGetValue("id", out var id) ? id as string : null,
                Number = (int)GetLong(d, "number")
            };
        }

        private void SaveRun(RunRecord r)
        {
            var d = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["id"] = r.Id,
                ["number"] = (long)r.Number
            };
            _store.Set(KeyRun, MiniJson.Serialize(d));
        }

        private AttributionRecord LoadAttribution()
        {
            var record = new AttributionRecord();
            string raw = _store.Get(KeyAttribution);
            if (string.IsNullOrEmpty(raw)) return record;
            if (!(MiniJson.Deserialize(raw) is Dictionary<string, object> d)) return record;
            if (d.TryGetValue("sent", out var sentObj) && sentObj is List<object> sentList)
            {
                for (int i = 0; i < sentList.Count; i++)
                {
                    if (sentList[i] is string s) record.Sent.Add(s);
                }
            }
            if (d.TryGetValue("pending", out var pendObj) && pendObj is List<object> pendList)
            {
                for (int i = 0; i < pendList.Count; i++)
                {
                    if (pendList[i] is Dictionary<string, object> item) record.Pending.Add(item);
                }
            }
            return record;
        }

        private void SaveAttribution(AttributionRecord record)
        {
            var sent = new List<object>(record.Sent.Count);
            for (int i = 0; i < record.Sent.Count; i++) sent.Add(record.Sent[i]);
            var pending = new List<object>(record.Pending.Count);
            for (int i = 0; i < record.Pending.Count; i++) pending.Add(record.Pending[i]);

            var d = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["sent"] = sent,
                ["pending"] = pending
            };
            _store.Set(KeyAttribution, MiniJson.Serialize(d));
        }

        private static long GetLong(Dictionary<string, object> d, string key)
        {
            return d.TryGetValue(key, out var val) && val != null ? Convert.ToInt64(val) : 0L;
        }

        private static long? GetNullableLong(Dictionary<string, object> d, string key)
        {
            return d.TryGetValue(key, out var val) && val != null ? Convert.ToInt64(val) : (long?)null;
        }

        private sealed class SessionRecord
        {
            public string Id;
            public long StartedAt;
            public long LastActivity;
            public long ForegroundMs;
            public long? ForegroundSince;
            public long? HiddenAt;
        }

        private sealed class AttemptRecord
        {
            public string Id;
            public long StartedAt;
            public string SessionId;
        }

        private sealed class RunRecord
        {
            public string Id;
            public int Number;
        }

        private sealed class AttributionRecord
        {
            public List<string> Sent = new List<string>();
            public List<Dictionary<string, object>> Pending = new List<Dictionary<string, object>>();
        }
    }
}
