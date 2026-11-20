import { LocalStorageStore, type Aries, type Consent, type KeyValueStore, type Lifecycle, type LifecycleState } from "@aries/sdk";
import type { AriesNativePlugin, TcfPurposes } from "./definitions.js";
import { billingPurchase, maxImpression } from "./adapters.js";
import { playReferrerAttribution } from "./referrer.js";

export type { AriesNativePlugin, InstallReferrer, NativeAdRevenue, NativePurchase, TcfPurposes } from "./definitions.js";
export { billingPurchase, maxImpression } from "./adapters.js";
export { playReferrerAttribution } from "./referrer.js";

/** What `Aries.init` takes from the bridge, plus `attach` for what needs a running SDK. */
export interface AriesBridge {
  /** Pass as `store` to `Aries.init`: SDK state in SharedPreferences instead of the WebView. */
  readonly store: KeyValueStore;
  /** Pass as `lifecycle` to `Aries.init`: Android's own foreground and background signals. */
  readonly lifecycle: Lifecycle;
  /** Pass as `getAttestation` to `Aries.init`: a Firebase App Check token, or null without App Check. */
  readonly getAttestation: () => Promise<string | null>;
  /**
   * Call once after `Aries.init`. Reports the Play Install Referrer as `install_attribution`
   * (safe on every launch: the SDK sends it once and waits for analytics consent), and starts
   * forwarding the native adapters: `AriesMax.adRevenue` as `ad_impression` and
   * `AriesBilling.purchase` as `purchase`. Events from before this call are delivered then.
   */
  attach(aries: AttachableAries, options?: AttachOptions): Promise<void>;
  /**
   * The app's explicit consent, which wins over TCF until cleared with null (TCF then applies
   * again). Also sets it on the SDK. Without `tcf` in `attach`, call `aries.setConsent` instead.
   */
  overrideConsent(consent: Consent | null): Promise<void>;
}

export type AttachableAries = Pick<Aries, "installAttribution" | "adImpression" | "purchase" | "setConsent">;

export interface AttachOptions {
  /**
   * Take consent from IAB TCF v2 publisher purposes (any TCF CMP, such as Google UMP), and
   * follow the player's changes live. Where TCF does not apply the app's own consent stands.
   * `true` uses the default purposes; pass a `TcfPurposes` to change them.
   */
  tcf?: boolean | TcfPurposes;
}

/**
 * Durable store backed by the native plugin.
 *
 * With a `legacy` store (by default the WebView localStorage the SDK uses without the bridge),
 * a key missing natively is read from it once and copied to native storage. An app that ran
 * Aries before adopting the bridge therefore keeps its install_id, seq and session. The legacy
 * values are left in place.
 */
export class NativeStore implements KeyValueStore {
  constructor(private readonly plugin: AriesNativePlugin, private readonly legacy: KeyValueStore | null = null) {}
  async get(key: string): Promise<string | null> {
    const value = (await this.plugin.get({ key })).value ?? null;
    if (value !== null || !this.legacy) return value;
    let old: string | null = null;
    try {
      old = await this.legacy.get(key);
    } catch {
      return null;
    }
    if (old !== null) await this.plugin.set({ key, value: old });
    return old;
  }
  async set(key: string, value: string): Promise<void> {
    await this.plugin.set({ key, value });
  }
  async remove(key: string): Promise<void> {
    await this.plugin.remove({ key });
  }
}

/** Lifecycle from Android's onResume and onPause, through the native plugin. */
export class NativeLifecycle implements Lifecycle {
  private state: LifecycleState;
  private readonly listeners = new Set<(state: LifecycleState) => void>();

  private constructor(initial: LifecycleState) {
    this.state = initial;
  }

  static async create(plugin: AriesNativePlugin): Promise<NativeLifecycle> {
    const lifecycle = new NativeLifecycle((await plugin.getLifecycleState()).state);
    await plugin.addListener("lifecycle", ({ state }) => lifecycle.emit(state));
    return lifecycle;
  }

  isForeground(): boolean {
    return this.state === "foreground";
  }

  subscribe(listener: (state: LifecycleState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(state: LifecycleState): void {
    if (state === this.state) return;
    this.state = state;
    for (const l of this.listeners) l(state);
  }
}

/**
 * Creates the bridge, or returns null outside a native Android app (a browser or iOS), where
 * the SDK's defaults apply. Pass `plugin` to use a specific implementation, for tests.
 */
export async function createAriesBridge(
  options: {
    plugin?: AriesNativePlugin;
    /** Where the SDK kept its state before the bridge; null disables migration. Default: WebView localStorage. */
    legacyStore?: KeyValueStore | null;
  } = {},
): Promise<AriesBridge | null> {
  const plugin = options.plugin ?? (await nativePlugin());
  if (!plugin) return null;
  const lifecycle = await NativeLifecycle.create(plugin);
  const legacy = options.legacyStore === undefined ? webViewStore() : options.legacyStore;
  let attached: AttachableAries | null = null;
  let tcfPurposes: TcfPurposes | null = null;
  let override: Consent | null = null;
  // Applies TCF consent unless the app overrides it. Failures leave the current consent as is.
  const applyTcf = async (): Promise<void> => {
    if (!attached || !tcfPurposes || override) return;
    try {
      const r = await plugin.getTcfConsent(tcfPurposes);
      if (r.applies && !override) attached.setConsent({ analytics: r.analytics === true, ads: r.ads === true });
    } catch {
      // Keep the current consent.
    }
  };
  return {
    async overrideConsent(consent) {
      override = consent ? { ...consent } : null;
      if (override) attached?.setConsent(override);
      else await applyTcf();
    },
    store: new NativeStore(plugin, legacy),
    lifecycle,
    async getAttestation() {
      try {
        return (await plugin.getAttestation()).token ?? null;
      } catch {
        return null;
      }
    },
    async attach(aries, options = {}) {
      attached = aries;
      if (override) aries.setConsent(override);
      if (options.tcf) {
        tcfPurposes = options.tcf === true ? {} : options.tcf;
        await plugin.addListener("tcfChange", () => void applyTcf());
        await applyTcf();
      }
      await plugin.addListener("adRevenue", (ad) => {
        const props = maxImpression(ad);
        if (props) aries.adImpression(props);
      });
      await plugin.addListener("purchase", (p) => {
        const props = billingPurchase(p);
        if (props) aries.purchase(props);
      });
      try {
        const props = playReferrerAttribution(await plugin.getInstallReferrer());
        if (props) aries.installAttribution(props);
      } catch {
        // Attribution is optional: an unavailable referrer leaves the install as unknown.
      }
    },
  };
}

/** The SDK's default store without the bridge, or null when localStorage is unavailable. */
function webViewStore(): KeyValueStore | null {
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    return ls ? new LocalStorageStore(ls) : null;
  } catch {
    return null;
  }
}

async function nativePlugin(): Promise<AriesNativePlugin | null> {
  const { Capacitor, registerPlugin } = await import("@capacitor/core");
  if (Capacitor.getPlatform() !== "android" || !Capacitor.isPluginAvailable("Aries")) return null;
  return registerPlugin<AriesNativePlugin>("Aries");
}
