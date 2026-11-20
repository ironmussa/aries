import { LocalStorageStore, type Aries, type KeyValueStore, type Lifecycle, type LifecycleState } from "@aries/sdk";
import type { AriesNativePlugin } from "./definitions.js";
import { billingPurchase, maxImpression } from "./adapters.js";
import { playReferrerAttribution } from "./referrer.js";

export type { AriesNativePlugin, InstallReferrer, NativeAdRevenue, NativePurchase } from "./definitions.js";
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
  attach(aries: Pick<Aries, "installAttribution" | "adImpression" | "purchase">): Promise<void>;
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
  return {
    store: new NativeStore(plugin, legacy),
    lifecycle,
    async getAttestation() {
      try {
        return (await plugin.getAttestation()).token ?? null;
      } catch {
        return null;
      }
    },
    async attach(aries) {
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
