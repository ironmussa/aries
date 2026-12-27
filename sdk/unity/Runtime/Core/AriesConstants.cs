using System;

namespace Aries
{
    /// <summary>
    /// Protocol and SDK constants aligned with Aries v0.1.
    /// </summary>
    public static class AriesConstants
    {
        public const string SdkName = "aries-unity";
        public const string SdkVersion = "0.2.0";
        public const string SpecVersion = "0.1";

        public const long DefaultSessionTimeoutMs = 30L * 60L * 1000L;
        public const int DefaultFlushIntervalMs = 15000;
        public const int DefaultFlushAtEvents = 50;
        public const int MaxEventBytes = 16 * 1024;
        public const int MaxBatchEvents = 500;
        public const int MaxBatchBytes = 1024 * 1024;
        public const long UnauthorizedPauseMs = 60L * 60L * 1000L;
        public const int DefaultMaxQueueEvents = 20000;

        public static readonly string[] ConsentExemptEvents =
        {
            "session_start",
            "session_pause",
            "session_end",
            "purchase"
        };

        public static bool IsConsentExempt(string eventName)
        {
            for (int i = 0; i < ConsentExemptEvents.Length; i++)
            {
                if (string.Equals(ConsentExemptEvents[i], eventName, StringComparison.Ordinal))
                {
                    return true;
                }
            }
            return false;
        }
    }
}
