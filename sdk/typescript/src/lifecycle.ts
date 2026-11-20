export type LifecycleState = "foreground" | "background";

/** Source of foreground and background signals. The Capacitor bridge provides a native one. */
export interface Lifecycle {
  isForeground(): boolean;
  /** Returns a function that unsubscribes. */
  subscribe(listener: (state: LifecycleState) => void): () => void;
}

/** Page Visibility API: `visibilitychange`, plus `pagehide` for pages being unloaded. */
export class BrowserLifecycle implements Lifecycle {
  constructor(private readonly doc: Document = document, private readonly win: Window = window) {}

  isForeground(): boolean {
    return this.doc.visibilityState !== "hidden";
  }

  subscribe(listener: (state: LifecycleState) => void): () => void {
    const onVisibility = () => listener(this.isForeground() ? "foreground" : "background");
    const onHide = () => listener("background");
    this.doc.addEventListener("visibilitychange", onVisibility);
    this.win.addEventListener("pagehide", onHide);
    return () => {
      this.doc.removeEventListener("visibilitychange", onVisibility);
      this.win.removeEventListener("pagehide", onHide);
    };
  }
}

/** Manually driven lifecycle, for tests and for hosts that report their own state. */
export class ManualLifecycle implements Lifecycle {
  private state: LifecycleState = "foreground";
  private readonly listeners = new Set<(state: LifecycleState) => void>();

  isForeground(): boolean {
    return this.state === "foreground";
  }

  subscribe(listener: (state: LifecycleState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  set(state: LifecycleState): void {
    if (state === this.state) return;
    this.state = state;
    for (const l of this.listeners) l(state);
  }
}

export function defaultLifecycle(): Lifecycle {
  const g = globalThis as { document?: Document; window?: Window };
  return g.document && g.window ? new BrowserLifecycle(g.document, g.window) : new ManualLifecycle();
}
