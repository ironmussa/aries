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
  addListener(event: "lifecycle", listener: (event: { state: "foreground" | "background" }) => void): Promise<{ remove: () => Promise<void> }>;
}

export interface InstallReferrer {
  available: boolean;
  referrer?: string;
  clickTs?: number;
  installTs?: number;
}
