import type { Aries, KeyValueStore, Lifecycle, LifecycleState } from "@aries/sdk";
import type { AriesNativePlugin } from "./definitions.js";
import { playReferrerAttribution } from "./referrer.js";

export type { AriesNativePlugin, InstallReferrer } from "./definitions.js";
export { playReferrerAttribution } from "./referrer.js";

/** What `Aries.init` takes from the bridge, plus `attach` for what needs a running SDK. */
export interface AriesBridge {
  /** Pass as `store` to `Aries.init`: SDK state in SharedPreferences instead of the WebView. */
  readonly store: KeyValueStore;
  /** Pass as `lifecycle` to `Aries.init`: Android's own foreground and background signals. */
  readonly lifecycle: Lifecycle;
  /**
   * Call once after `Aries.init`: reports the Play Install Referrer as `install_attribution`.
   * Safe on every launch; the SDK sends it once and waits for analytics consent.
   */
  attach(aries: Pick<Aries, "installAttribution">): Promise<void>;
}

/** Durable store backed by the native plugin. */
export class NativeStore implements KeyValueStore {
  constructor(private readonly plugin: AriesNativePlugin) {}
  async get(key: string): Promise<string | null> {
    return (await this.plugin.get({ key })).value ?? null;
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
export async function createAriesBridge(options: { plugin?: AriesNativePlugin } = {}): Promise<AriesBridge | null> {
  const plugin = options.plugin ?? (await nativePlugin());
  if (!plugin) return null;
  const lifecycle = await NativeLifecycle.create(plugin);
  return {
    store: new NativeStore(plugin),
    lifecycle,
    async attach(aries) {
      try {
        const props = playReferrerAttribution(await plugin.getInstallReferrer());
        if (props) aries.installAttribution(props);
      } catch {
        // Attribution is optional: an unavailable referrer leaves the install as unknown.
      }
    },
  };
}

async function nativePlugin(): Promise<AriesNativePlugin | null> {
  const { Capacitor, registerPlugin } = await import("@capacitor/core");
  if (Capacitor.getPlatform() !== "android" || !Capacitor.isPluginAvailable("Aries")) return null;
  return registerPlugin<AriesNativePlugin>("Aries");
}
