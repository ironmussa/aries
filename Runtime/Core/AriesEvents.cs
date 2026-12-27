using System;
using System.Collections.Generic;

namespace Aries
{
    /// <summary>
    /// Flat dictionary of snake_case keys to scalar values (string, number, boolean), max 20 keys.
    /// </summary>
    public sealed class AriesContext
    {
        private readonly Dictionary<string, object> _values = new Dictionary<string, object>(StringComparer.Ordinal);

        public AriesContext Set(string key, string value) { if (value != null) _values[key] = value; return this; }
        public AriesContext Set(string key, long value) { _values[key] = value; return this; }
        public AriesContext Set(string key, int value) { _values[key] = (long)value; return this; }
        public AriesContext Set(string key, double value) { _values[key] = value; return this; }
        public AriesContext Set(string key, bool value) { _values[key] = value; return this; }

        public static AriesContext FromDictionary(IDictionary<string, object> source)
        {
            if (source == null) return null;
            var ctx = new AriesContext();
            foreach (var kv in source)
            {
                if (kv.Value != null) ctx._values[kv.Key] = kv.Value;
            }
            return ctx;
        }

        public Dictionary<string, object> ToDictionary()
        {
            return new Dictionary<string, object>(_values, StringComparer.Ordinal);
        }

        public int Count => _values.Count;
    }

    /// <summary>
    /// Complete Aries v0.1 event envelope ready for serialization and delivery.
    /// </summary>
    public sealed class AriesEvent
    {
        public string SpecVersion { get; }
        public string EventId { get; }
        public string EventName { get; }
        public long Seq { get; }
        public long ClientTs { get; }
        public Dictionary<string, object> RawEnvelope { get; }

        public AriesEvent(
            string specVersion,
            string eventId,
            string eventName,
            long seq,
            long clientTs,
            Dictionary<string, object> rawEnvelope)
        {
            SpecVersion = specVersion;
            EventId = eventId;
            EventName = eventName;
            Seq = seq;
            ClientTs = clientTs;
            RawEnvelope = rawEnvelope;
        }

        public string ToJson() => MiniJson.Serialize(RawEnvelope);

        public static AriesEvent FromDictionary(Dictionary<string, object> raw)
        {
            if (raw == null) return null;
            string specVersion = raw.TryGetValue("spec_version", out var sv) ? sv as string : null;
            string eventId = raw.TryGetValue("event_id", out var eid) ? eid as string : null;
            string eventName = raw.TryGetValue("event_name", out var en) ? en as string : null;
            long seq = raw.TryGetValue("seq", out var sq) ? Convert.ToInt64(sq) : 0;
            long clientTs = 0;
            if (raw.TryGetValue("time", out var tObj) && tObj is Dictionary<string, object> time &&
                time.TryGetValue("client_ts", out var cts))
            {
                clientTs = Convert.ToInt64(cts);
            }
            if (string.IsNullOrEmpty(eventId) || string.IsNullOrEmpty(eventName) || seq <= 0)
            {
                return null;
            }
            return new AriesEvent(specVersion ?? AriesConstants.SpecVersion, eventId, eventName, seq, clientTs, raw);
        }
    }

    public sealed class AttemptEndProperties
    {
        /// <summary>"win", "fail", "quit", "timeout", "interrupted", or "other".</summary>
        public string Result { get; set; }
        public string ResultDetail { get; set; }
        /// <summary>Optional: defaults to elapsed time since AttemptStart.</summary>
        public long? DurationMs { get; set; }
        public double? Completion { get; set; }
        public double? Score { get; set; }
        public int? Rank { get; set; }
        public int? RankTotal { get; set; }
        public AriesContext Context { get; set; }

        public Dictionary<string, object> ToDictionary(long resolvedDurationMs)
        {
            var dict = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["result"] = Result,
                ["duration_ms"] = resolvedDurationMs
            };
            if (!string.IsNullOrEmpty(ResultDetail)) dict["result_detail"] = ResultDetail;
            if (Completion.HasValue) dict["completion"] = Completion.Value;
            if (Score.HasValue) dict["score"] = Score.Value;
            if (Rank.HasValue) dict["rank"] = (long)Rank.Value;
            if (RankTotal.HasValue) dict["rank_total"] = (long)RankTotal.Value;
            if (Context != null) dict["context"] = Context.ToDictionary();
            return dict;
        }
    }

    public sealed class CurrencyChangeProperties
    {
        public string CurrencyId { get; set; }
        /// <summary>"gain" or "spend".</summary>
        public string Direction { get; set; }
        public double Amount { get; set; }
        public double BalanceAfter { get; set; }
        public string Reason { get; set; }
        public string TransactionId { get; set; }
        public AriesContext Context { get; set; }

        public Dictionary<string, object> ToDictionary()
        {
            var dict = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["currency_id"] = CurrencyId,
                ["direction"] = Direction,
                ["amount"] = Amount,
                ["balance_after"] = BalanceAfter,
                ["reason"] = Reason
            };
            if (!string.IsNullOrEmpty(TransactionId)) dict["transaction_id"] = TransactionId;
            if (Context != null) dict["context"] = Context.ToDictionary();
            return dict;
        }
    }

    public sealed class ItemChangeProperties
    {
        public string ItemId { get; set; }
        public string ItemType { get; set; }
        /// <summary>"gain" or "consume".</summary>
        public string Direction { get; set; }
        public long Quantity { get; set; }
        public string Reason { get; set; }
        public string TransactionId { get; set; }
        public AriesContext Context { get; set; }

        public Dictionary<string, object> ToDictionary()
        {
            var dict = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["item_id"] = ItemId,
                ["item_type"] = ItemType,
                ["direction"] = Direction,
                ["quantity"] = Quantity,
                ["reason"] = Reason
            };
            if (!string.IsNullOrEmpty(TransactionId)) dict["transaction_id"] = TransactionId;
            if (Context != null) dict["context"] = Context.ToDictionary();
            return dict;
        }
    }

    public sealed class AdOfferProperties
    {
        public string Placement { get; set; }
        /// <summary>"rewarded", "interstitial", "banner", "native", "app_open", or "other".</summary>
        public string Format { get; set; }
        public string FormatDetail { get; set; }
        public bool Accepted { get; set; }
        public AriesContext Context { get; set; }

        public Dictionary<string, object> ToDictionary()
        {
            var dict = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["placement"] = Placement,
                ["format"] = Format,
                ["accepted"] = Accepted
            };
            if (!string.IsNullOrEmpty(FormatDetail)) dict["format_detail"] = FormatDetail;
            if (Context != null) dict["context"] = Context.ToDictionary();
            return dict;
        }
    }

    public sealed class AdImpressionProperties
    {
        /// <summary>"rewarded", "interstitial", "banner", "native", "app_open", or "other".</summary>
        public string Format { get; set; }
        public string FormatDetail { get; set; }
        public string Placement { get; set; }
        public string Network { get; set; }
        public double? Revenue { get; set; }
        public string RevenueCurrency { get; set; }
        /// <summary>"exact", "estimated", "publisher_defined", or "unknown".</summary>
        public string RevenuePrecision { get; set; }
        public AriesContext Context { get; set; }

        public Dictionary<string, object> ToDictionary()
        {
            var dict = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["format"] = Format,
                ["placement"] = Placement,
                ["network"] = Network
            };
            if (!string.IsNullOrEmpty(FormatDetail)) dict["format_detail"] = FormatDetail;
            if (Revenue.HasValue) dict["revenue"] = Revenue.Value;
            if (!string.IsNullOrEmpty(RevenueCurrency)) dict["revenue_currency"] = RevenueCurrency;
            if (!string.IsNullOrEmpty(RevenuePrecision)) dict["revenue_precision"] = RevenuePrecision;
            if (Context != null) dict["context"] = Context.ToDictionary();
            return dict;
        }
    }

    public sealed class AdRewardProperties
    {
        public string Placement { get; set; }
        /// <summary>"server" or "client".</summary>
        public string Verification { get; set; }
        public AriesContext Context { get; set; }

        public Dictionary<string, object> ToDictionary()
        {
            var dict = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["placement"] = Placement,
                ["verification"] = Verification
            };
            if (Context != null) dict["context"] = Context.ToDictionary();
            return dict;
        }
    }

    public sealed class OfferShownProperties
    {
        public string OfferId { get; set; }
        public IReadOnlyList<string> ProductIds { get; set; }
        /// <summary>"player" or "system".</summary>
        public string Trigger { get; set; }
        public AriesContext Context { get; set; }

        public Dictionary<string, object> ToDictionary()
        {
            var ids = new List<object>();
            if (ProductIds != null)
            {
                for (int i = 0; i < ProductIds.Count; i++) ids.Add(ProductIds[i]);
            }
            var dict = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["offer_id"] = OfferId,
                ["product_ids"] = ids,
                ["trigger"] = Trigger
            };
            if (Context != null) dict["context"] = Context.ToDictionary();
            return dict;
        }
    }

    public sealed class PurchaseProperties
    {
        public string ProductId { get; set; }
        /// <summary>"consumable", "non_consumable", or "subscription".</summary>
        public string ProductType { get; set; }
        public long PriceMicros { get; set; }
        public string Currency { get; set; }
        public string TransactionRef { get; set; }
        /// <summary>"server", "local", or "none".</summary>
        public string Validation { get; set; }
        public AriesContext Context { get; set; }

        public Dictionary<string, object> ToDictionary()
        {
            var dict = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["product_id"] = ProductId,
                ["product_type"] = ProductType,
                ["price_micros"] = PriceMicros,
                ["currency"] = Currency,
                ["transaction_ref"] = TransactionRef,
                ["validation"] = Validation
            };
            if (Context != null) dict["context"] = Context.ToDictionary();
            return dict;
        }
    }

    public sealed class ExperimentExposureProperties
    {
        public string ExperimentId { get; set; }
        public string VariantId { get; set; }
        public string Source { get; set; }
        public AriesContext Context { get; set; }

        public Dictionary<string, object> ToDictionary()
        {
            var dict = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["experiment_id"] = ExperimentId,
                ["variant_id"] = VariantId,
                ["source"] = Source
            };
            if (Context != null) dict["context"] = Context.ToDictionary();
            return dict;
        }
    }

    public sealed class MilestoneProperties
    {
        /// <summary>"player_level", "content_unlock", "chapter_complete", "prestige", or "other".</summary>
        public string MilestoneType { get; set; }
        public string MilestoneTypeDetail { get; set; }
        /// <summary>Numeric or string milestone value.</summary>
        public object Value { get; set; }
        public string Name { get; set; }
        public AriesContext Context { get; set; }

        public Dictionary<string, object> ToDictionary()
        {
            var dict = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["milestone_type"] = MilestoneType,
                ["value"] = Value
            };
            if (!string.IsNullOrEmpty(MilestoneTypeDetail)) dict["milestone_type_detail"] = MilestoneTypeDetail;
            if (!string.IsNullOrEmpty(Name)) dict["name"] = Name;
            if (Context != null) dict["context"] = Context.ToDictionary();
            return dict;
        }
    }

    public sealed class OnboardingStepProperties
    {
        public string FunnelId { get; set; }
        public int StepIndex { get; set; }
        public string StepName { get; set; }
        /// <summary>"complete" or "skip".</summary>
        public string Status { get; set; }
        public AriesContext Context { get; set; }

        public Dictionary<string, object> ToDictionary()
        {
            var dict = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["funnel_id"] = FunnelId,
                ["step_index"] = (long)StepIndex,
                ["step_name"] = StepName,
                ["status"] = Status
            };
            if (Context != null) dict["context"] = Context.ToDictionary();
            return dict;
        }
    }

    public sealed class InstallAttributionProperties
    {
        /// <summary>"play_referrer", "mmp", "organic", or "other".</summary>
        public string Source { get; set; }
        public string SourceDetail { get; set; }
        public string Provider { get; set; }
        public string Network { get; set; }
        public string Campaign { get; set; }
        public string CampaignId { get; set; }
        public string Adgroup { get; set; }
        public string AdgroupId { get; set; }
        public string Creative { get; set; }
        public string CreativeId { get; set; }
        public string Medium { get; set; }
        /// <summary>"click", "view", or "unknown".</summary>
        public string TouchType { get; set; }
        public long? TouchTs { get; set; }
        public long? InstallBeginTs { get; set; }
        public string Referrer { get; set; }
        public string ClickId { get; set; }
        public AriesContext Context { get; set; }

        public Dictionary<string, object> ToDictionary()
        {
            var dict = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["source"] = Source
            };
            if (!string.IsNullOrEmpty(SourceDetail)) dict["source_detail"] = SourceDetail;
            if (!string.IsNullOrEmpty(Provider)) dict["provider"] = Provider;
            if (!string.IsNullOrEmpty(Network)) dict["network"] = Network;
            if (!string.IsNullOrEmpty(Campaign)) dict["campaign"] = Campaign;
            if (!string.IsNullOrEmpty(CampaignId)) dict["campaign_id"] = CampaignId;
            if (!string.IsNullOrEmpty(Adgroup)) dict["adgroup"] = Adgroup;
            if (!string.IsNullOrEmpty(AdgroupId)) dict["adgroup_id"] = AdgroupId;
            if (!string.IsNullOrEmpty(Creative)) dict["creative"] = Creative;
            if (!string.IsNullOrEmpty(CreativeId)) dict["creative_id"] = CreativeId;
            if (!string.IsNullOrEmpty(Medium)) dict["medium"] = Medium;
            if (!string.IsNullOrEmpty(TouchType)) dict["touch_type"] = TouchType;
            if (TouchTs.HasValue) dict["touch_ts"] = TouchTs.Value;
            if (InstallBeginTs.HasValue) dict["install_begin_ts"] = InstallBeginTs.Value;
            if (!string.IsNullOrEmpty(Referrer)) dict["referrer"] = Referrer;
            if (!string.IsNullOrEmpty(ClickId)) dict["click_id"] = ClickId;
            if (Context != null) dict["context"] = Context.ToDictionary();
            return dict;
        }
    }

    public sealed class TechLoadProperties
    {
        public string Phase { get; set; }
        public long DurationMs { get; set; }
        public AriesContext Context { get; set; }

        public Dictionary<string, object> ToDictionary()
        {
            var dict = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["phase"] = Phase,
                ["duration_ms"] = DurationMs
            };
            if (Context != null) dict["context"] = Context.ToDictionary();
            return dict;
        }
    }

    public sealed class TechPerformanceProperties
    {
        public long WindowMs { get; set; }
        public double FpsP50 { get; set; }
        public double FpsP5 { get; set; }
        public double? MemoryMb { get; set; }
        public AriesContext Context { get; set; }

        public Dictionary<string, object> ToDictionary()
        {
            var dict = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["window_ms"] = WindowMs,
                ["fps_p50"] = FpsP50,
                ["fps_p5"] = FpsP5
            };
            if (MemoryMb.HasValue) dict["memory_mb"] = MemoryMb.Value;
            if (Context != null) dict["context"] = Context.ToDictionary();
            return dict;
        }
    }
}
