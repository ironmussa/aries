package io.github.argenisleon.aries.capacitor;

/**
 * Aries consent from IAB TCF v2 signals, which every TCF consent management platform (Google
 * UMP, OneTrust, Didomi, ...) writes to the app's default SharedPreferences.
 *
 * <p>Aries is the publisher's own measurement, not a registered TCF vendor, so consent is read
 * from the publisher purposes consent ({@code IABTCF_PublisherConsent}). The CMP must be
 * configured to ask for publisher purposes (in UMP: enable publisher purposes in AdMob).
 *
 * <ul>
 *   <li>TCF does not apply ({@code IABTCF_gdprApplies} is not 1, or no CMP has run): the bridge
 *       makes no decision; the app's own consent stands.</li>
 *   <li>TCF applies: each Aries permission requires every one of its purposes. A missing or
 *       malformed signal means no consent (fail closed).</li>
 * </ul>
 *
 * The purpose lists are a conservative default, not legal advice; apps can change them.
 */
final class TcfConsent {
    static final String GDPR_APPLIES = "IABTCF_gdprApplies";
    static final String PUBLISHER_CONSENT = "IABTCF_PublisherConsent";

    /** TCF purposes: 1 store/access on device, 8 measure content performance. */
    static final int[] DEFAULT_ANALYTICS = {1, 8};
    /** TCF purposes: 1 store/access, 3 create profile for personalised ads, 4 use it, 7 measure ad performance. */
    static final int[] DEFAULT_ADS = {1, 3, 4, 7};

    /** The decision. When {@code applies} is false, {@code analytics} and {@code ads} carry no meaning. */
    static final class Result {
        final boolean applies;
        final boolean analytics;
        final boolean ads;

        Result(boolean applies, boolean analytics, boolean ads) {
            this.applies = applies;
            this.analytics = analytics;
            this.ads = ads;
        }
    }

    private TcfConsent() {}

    /**
     * @param gdprApplies the stored value of IABTCF_gdprApplies: an Integer (most CMPs, UMP) or a
     *     String, or null when absent
     * @param publisherConsent IABTCF_PublisherConsent: one '0'/'1' per purpose, purpose 1 first
     */
    static Result decide(Object gdprApplies, Object publisherConsent, int[] analyticsPurposes, int[] adsPurposes) {
        if (!applies(gdprApplies)) return new Result(false, false, false);
        String bits = publisherConsent instanceof String ? (String) publisherConsent : null;
        if (bits == null || !bits.matches("[01]*")) return new Result(true, false, false);
        return new Result(true, all(bits, analyticsPurposes), all(bits, adsPurposes));
    }

    private static boolean applies(Object v) {
        if (v instanceof Number) return ((Number) v).intValue() == 1;
        if (v instanceof String) return "1".equals(((String) v).trim());
        return false;
    }

    private static boolean all(String bits, int[] purposes) {
        if (purposes == null || purposes.length == 0) return false;
        for (int p : purposes) {
            if (p < 1 || p > bits.length() || bits.charAt(p - 1) != '1') return false;
        }
        return true;
    }
}
