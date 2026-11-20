/**
 * Small key-value store for SDK state (install id, sequence, session, attempt, run).
 * The default uses localStorage; the Capacitor bridge provides a native store.
 */
export interface KeyValueStore {
  get(key: string): string | null | Promise<string | null>;
  set(key: string, value: string): void | Promise<void>;
  remove(key: string): void | Promise<void>;
}

export class MemoryStore implements KeyValueStore {
  private readonly data = new Map<string, string>();
  get(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  set(key: string, value: string): void {
    this.data.set(key, value);
  }
  remove(key: string): void {
    this.data.delete(key);
  }
}

export class LocalStorageStore implements KeyValueStore {
  constructor(private readonly storage: Storage, private readonly prefix = "aries.") {}
  get(key: string): string | null {
    return this.storage.getItem(this.prefix + key);
  }
  set(key: string, value: string): void {
    this.storage.setItem(this.prefix + key, value);
  }
  remove(key: string): void {
    this.storage.removeItem(this.prefix + key);
  }
}

/** localStorage when it works (it can throw in private modes), memory otherwise. */
export function defaultStore(): KeyValueStore {
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    if (ls) {
      ls.setItem("aries.__probe", "1");
      ls.removeItem("aries.__probe");
      return new LocalStorageStore(ls);
    }
  } catch {
    // fall through
  }
  return new MemoryStore();
}

/**
 * Reads every key once at startup and then serves reads synchronously,
 * writing through to the underlying (possibly asynchronous) store.
 */
export class CachedStore {
  private readonly cache = new Map<string, string>();
  private constructor(private readonly backing: KeyValueStore) {}

  static async load(backing: KeyValueStore, keys: readonly string[]): Promise<CachedStore> {
    const store = new CachedStore(backing);
    for (const key of keys) {
      const value = await backing.get(key);
      if (value !== null) store.cache.set(key, value);
    }
    return store;
  }

  get(key: string): string | null {
    return this.cache.get(key) ?? null;
  }

  getJson<T>(key: string): T | null {
    const raw = this.get(key);
    if (raw === null) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  set(key: string, value: string): void {
    this.cache.set(key, value);
    void Promise.resolve(this.backing.set(key, value)).catch(() => undefined);
  }

  setJson(key: string, value: unknown): void {
    this.set(key, JSON.stringify(value));
  }

  remove(key: string): void {
    this.cache.delete(key);
    void Promise.resolve(this.backing.remove(key)).catch(() => undefined);
  }
}
