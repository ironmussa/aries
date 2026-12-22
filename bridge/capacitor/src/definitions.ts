/** The native side of the bridge (plugin name `Aries`). Android only. */
export interface AriesNativePlugin {
  /** Durable key-value storage for the SDK's state, in SharedPreferences. */
  get(options: { key: string }): Promise<{ value: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
  remove(options: { key: string }): Promise<void>;
  /** The app's current state, as Android reports it. */
  getLifecycleState(): Promise<{ state: "foreground" | "background" }>;
  /**
   * The Google Play Install Referrer, read once per install and kept. Timestamps in seconds.
   * `available` is false when Play has no referrer or the service could not be reached.
   */
  getInstallReferrer(): Promise<InstallReferrer>;
  /**
   * Consent from IAB TCF v2 publisher purposes. `applies` is false outside TCF (no decision);
   * when true, missing or malformed signals give no consent.
   */
  getTcfConsent(options?: TcfPurposes): Promise<{ applies: boolean; analytics: boolean; ads: boolean }>;
  /** A Firebase App Check token, or null when the app does not use App Check. */
  getAttestation(): Promise<{ token: string | null }>;
  addListener(event: "lifecycle", listener: (event: { state: "foreground" | "background" }) => void): Promise<{ remove: () => Promise<void> }>;
  /** A CMP changed an IABTCF_* value. */
  addListener(event: "tcfChange", listener: () => void): Promise<{ remove: () => Promise<void> }>;
  /** From `AriesMax.adRevenue(MaxAd)`. */
  addListener(event: "adRevenue", listener: (event: NativeAdRevenue) => void): Promise<{ remove: () => Promise<void> }>;
  /** From `AriesBilling.purchase(...)`. */
  addListener(event: "purchase", listener: (event: NativePurchase) => void): Promise<{ remove: () => Promise<void> }>;
}

/** One paid impression as AppLovin MAX reports it. Revenue in USD. */
export interface NativeAdRevenue {
  format: string;
  placement: string;
  adUnit: string;
  network: string;
  revenue: number;
  precision: string;
}

/** One Play Billing purchase. `transactionRef` is `play:` + SHA-256 of the purchase token. */
export interface NativePurchase {
  productId: string;
  productType: string;
  priceMicros: number;
  currency: string;
  transactionRef: string;
  validation: string;
}

export interface InstallReferrer {
  available: boolean;
  referrer?: string;
  clickTs?: number;
  installTs?: number;
  /**
   * Why the answer is what it is, for diagnostics: `ok` (Play answered), `cached` /
   * `cached_unavailable` (kept from an earlier read), `timeout`, `unsupported`, `read_error`,
   * `service_error`, `disconnected` or `connection_error`. Absent from older native builds.
   */
  reason?: "ok" | "cached" | "cached_unavailable" | "timeout" | "unsupported" | "read_error" | "service_error" | "disconnected" | "connection_error";
}

/**
 * The TCF purposes each Aries permission requires (all of them). Defaults: analytics 1 and 8,
 * ads 1, 3, 4 and 7. A conservative default, not legal advice.
 */
export interface TcfPurposes {
  analyticsPurposes?: number[];
  adsPurposes?: number[];
}
