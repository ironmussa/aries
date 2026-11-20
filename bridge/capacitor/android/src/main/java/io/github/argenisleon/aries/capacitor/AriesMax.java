package io.github.argenisleon.aries.capacitor;

import com.applovin.mediation.MaxAd;
import com.getcapacitor.JSObject;

/**
 * AppLovin MAX adapter. Call {@link #adRevenue(MaxAd)} from your MAX revenue listener
 * ({@code MaxAdRevenueListener.onAdRevenuePaid}); the bridge turns it into an Aries
 * {@code ad_impression} with impression-level revenue.
 *
 * <p>The bridge compiles against the AppLovin SDK but does not package it: your app already
 * has it. An app without AppLovin never loads this class.
 */
public final class AriesMax {
    private AriesMax() {}

    /** Forwards one paid impression. Safe to call before the WebView is ready: it is held until read. */
    public static void adRevenue(MaxAd ad) {
        if (ad == null) return;
        AriesPlugin.emit("adRevenue", new JSObject()
            .put("format", ad.getFormat() == null ? "" : ad.getFormat().getLabel())
            .put("placement", ad.getPlacement() == null ? "" : ad.getPlacement())
            .put("adUnit", ad.getAdUnitId() == null ? "" : ad.getAdUnitId())
            .put("network", ad.getNetworkName() == null ? "" : ad.getNetworkName())
            .put("revenue", ad.getRevenue())
            .put("precision", ad.getRevenuePrecision() == null ? "" : ad.getRevenuePrecision()));
    }
}
