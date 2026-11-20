import type { AdImpressionProperties, PurchaseProperties } from "@aries/sdk";
import type { NativeAdRevenue, NativePurchase } from "./definitions.js";

const AD_FORMATS: Record<string, AdImpressionProperties["format"]> = {
  REWARDED: "rewarded", REWARDED_INTER: "rewarded", INTER: "interstitial", INTERSTITIAL: "interstitial",
  BANNER: "banner", LEADER: "banner", MREC: "banner", NATIVE: "native", APPOPEN: "app_open", APP_OPEN: "app_open",
};
const PRECISIONS = new Set(["exact", "estimated", "publisher_defined"]);
const PRODUCT_TYPES = new Set(["consumable", "non_consumable", "subscription"]);
const VALIDATIONS = new Set(["server", "local", "none"]);
const DETAIL = /^[a-z0-9_.:-]{1,128}$/;
const code = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= 128 ? v : null);

/** An AppLovin MAX paid impression as `ad_impression` properties, or null when it is unusable. */
export function maxImpression(ad: NativeAdRevenue): AdImpressionProperties | null {
  const label = String(ad?.format ?? "").toUpperCase();
  const format = AD_FORMATS[label];
  const props: AdImpressionProperties = {
    format: format ?? "other",
    placement: code(ad?.placement) ?? code(ad?.adUnit) ?? "unknown",
    network: code(ad?.network) ?? "unknown",
  };
  if (!format) props.format_detail = DETAIL.test(label.toLowerCase()) ? label.toLowerCase() : "unknown";
  // MAX reports -1 when the revenue is not known: the impression is still a fact.
  if (Number.isFinite(ad?.revenue) && ad.revenue >= 0) {
    props.revenue = ad.revenue;
    props.revenue_currency = "USD";
    props.revenue_precision = (PRECISIONS.has(ad.precision) ? ad.precision : "unknown") as AdImpressionProperties["revenue_precision"];
  }
  return props;
}

/** A Play Billing purchase as `purchase` properties, or null when it is unusable. */
export function billingPurchase(p: NativePurchase): PurchaseProperties | null {
  const productId = code(p?.productId);
  if (!productId || !Number.isInteger(p.priceMicros) || p.priceMicros < 0) return null;
  if (!/^[A-Z]{3}$/.test(String(p.currency)) || !/^play:[0-9a-f]{64}$/.test(String(p.transactionRef))) return null;
  return {
    product_id: productId,
    product_type: (PRODUCT_TYPES.has(p.productType) ? p.productType : "consumable") as PurchaseProperties["product_type"],
    price_micros: p.priceMicros,
    currency: p.currency,
    transaction_ref: p.transactionRef,
    validation: (VALIDATIONS.has(p.validation) ? p.validation : "local") as PurchaseProperties["validation"],
  };
}
