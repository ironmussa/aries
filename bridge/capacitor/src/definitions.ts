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
  /** A Firebase App Check token, or null when the app does not use App Check. */
  getAttestation(): Promise<{ token: string | null }>;
  addListener(event: "lifecycle", listener: (event: { state: "foreground" | "background" }) => void): Promise<{ remove: () => Promise<void> }>;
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
}
