package io.github.argenisleon.aries.capacitor;

import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.getcapacitor.JSObject;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;

/**
 * Google Play Billing adapter. Call {@link #purchase} once a purchase is {@code PURCHASED}
 * (after your own verification, if any); the bridge turns it into an Aries {@code purchase}.
 *
 * <p>The purchase token never leaves the device: {@code transaction_ref} is {@code play:} plus
 * the SHA-256 of the token, stable per purchase so receivers count revenue once. The bridge
 * compiles against Play Billing but does not package it; your app already has it.
 */
public final class AriesBilling {
    private AriesBilling() {}

    /**
     * @param purchase a purchase in state PURCHASED, for exactly one product
     * @param details that product's details (for its price and currency)
     * @param productType "consumable", "non_consumable" or "subscription": Play does not say
     * @param validation "server" when your backend verified it, "local" for an on-device check, "none" otherwise
     */
    public static void purchase(Purchase purchase, ProductDetails details, String productType, String validation) {
        if (purchase == null || details == null) return;
        if (purchase.getPurchaseState() != Purchase.PurchaseState.PURCHASED) return;
        List<String> products = purchase.getProducts();
        if (products.size() != 1 || !products.get(0).equals(details.getProductId())) return;
        Price price = price(details);
        if (price == null) return;
        AriesPlugin.emit("purchase", new JSObject()
            .put("productId", details.getProductId())
            .put("productType", productType)
            .put("priceMicros", price.micros)
            .put("currency", price.currency)
            .put("transactionRef", transactionRef(purchase.getPurchaseToken()))
            .put("validation", validation));
    }

    /** {@code play:} plus the lowercase hex SHA-256 of the purchase token. */
    static String transactionRef(String token) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder("play:");
            for (byte b : digest) hex.append(String.format("%02x", b));
            return hex.toString();
        } catch (Exception e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    private static final class Price {
        final long micros;
        final String currency;
        Price(long micros, String currency) { this.micros = micros; this.currency = currency; }
    }

    /** One-time products: their offer price. Subscriptions: the first pricing phase of the first offer. */
    private static Price price(ProductDetails d) {
        ProductDetails.OneTimePurchaseOfferDetails once = d.getOneTimePurchaseOfferDetails();
        if (once != null) return new Price(once.getPriceAmountMicros(), once.getPriceCurrencyCode());
        List<ProductDetails.SubscriptionOfferDetails> subs = d.getSubscriptionOfferDetails();
        if (subs == null || subs.isEmpty()) return null;
        List<ProductDetails.PricingPhase> phases = subs.get(0).getPricingPhases().getPricingPhaseList();
        if (phases.isEmpty()) return null;
        return new Price(phases.get(0).getPriceAmountMicros(), phases.get(0).getPriceCurrencyCode());
    }
}
