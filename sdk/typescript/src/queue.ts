import type { AriesEvent } from "./generated/schema-types.js";

/** Persistent queue of events waiting to be sent, ordered by `seq`. */
export interface EventQueue {
  add(event: AriesEvent): Promise<void>;
  /** Oldest events first. */
  peek(limit: number): Promise<AriesEvent[]>;
  remove(seqs: readonly number[]): Promise<void>;
  count(): Promise<number>;
  /** Highest `seq` currently queued, or 0. */
  maxSeq(): Promise<number>;
}

export class MemoryQueue implements EventQueue {
  private readonly events = new Map<number, AriesEvent>();
  constructor(private readonly maxEvents = 20000) {}

  async add(event: AriesEvent): Promise<void> {
    this.events.set(event.seq, event);
    while (this.events.size > this.maxEvents) {
      const oldest = Math.min(...this.events.keys());
      this.events.delete(oldest);
    }
  }
  async peek(limit: number): Promise<AriesEvent[]> {
    return [...this.events.values()].sort((a, b) => a.seq - b.seq).slice(0, limit);
  }
  async remove(seqs: readonly number[]): Promise<void> {
    for (const s of seqs) this.events.delete(s);
  }
  async count(): Promise<number> {
    return this.events.size;
  }
  async maxSeq(): Promise<number> {
    let max = 0;
    for (const s of this.events.keys()) max = Math.max(max, s);
    return max;
  }
}

const STORE = "events";

/** IndexedDB queue: survives the operating system killing the app. */
export class IndexedDbQueue implements EventQueue {
  private constructor(private readonly db: IDBDatabase, private readonly maxEvents: number) {}

  static open(factory: IDBFactory, name = "aries", maxEvents = 20000): Promise<IndexedDbQueue> {
    return new Promise((resolve, reject) => {
      const req = factory.open(name, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "seq" });
      };
      req.onsuccess = () => resolve(new IndexedDbQueue(req.result, maxEvents));
      req.onerror = () => reject(req.error);
    });
  }

  private tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
    return new Promise((resolve, reject) => {
      const t = this.db.transaction(STORE, mode);
      const req = run(t.objectStore(STORE));
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  async add(event: AriesEvent): Promise<void> {
    await this.tx("readwrite", (s) => s.put(event));
    const n = await this.count();
    if (n > this.maxEvents) {
      const oldest = await this.peek(n - this.maxEvents);
      await this.remove(oldest.map((e) => e.seq));
    }
  }

  peek(limit: number): Promise<AriesEvent[]> {
    return new Promise((resolve, reject) => {
      const out: AriesEvent[] = [];
      const t = this.db.transaction(STORE, "readonly");
      const req = t.objectStore(STORE).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor && out.length < limit) {
          out.push(cursor.value as AriesEvent);
          cursor.continue();
        }
      };
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
    });
  }

  async remove(seqs: readonly number[]): Promise<void> {
    if (seqs.length === 0) return;
    await this.tx("readwrite", (s) => {
      for (const seq of seqs) s.delete(seq);
    });
  }

  async count(): Promise<number> {
    return (await this.tx("readonly", (s) => s.count())) ?? 0;
  }

  maxSeq(): Promise<number> {
    return new Promise((resolve, reject) => {
      const t = this.db.transaction(STORE, "readonly");
      const req = t.objectStore(STORE).openCursor(null, "prev");
      let max = 0;
      req.onsuccess = () => {
        if (req.result) max = (req.result.value as AriesEvent).seq;
      };
      t.oncomplete = () => resolve(max);
      t.onerror = () => reject(t.error);
    });
  }
}

/** IndexedDB when available, memory otherwise (for example in some private modes). */
export async function defaultQueue(namespace = "aries"): Promise<EventQueue> {
  const factory = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  if (factory) {
    try {
      return await IndexedDbQueue.open(factory, namespace);
    } catch {
      // fall through
    }
  }
  return new MemoryQueue();
}
