import { gunzipSync } from "node:zlib";
import { Aries, type AriesConfig } from "../src/aries";
import type { AriesEvent } from "../src/generated/schema-types";
import { ManualLifecycle } from "../src/lifecycle";
import { MemoryQueue, type EventQueue } from "../src/queue";
import { MemoryStore, type KeyValueStore } from "../src/storage";
import type { FetchLike } from "../src/transport";
import { devValidator } from "../src/dev";

export interface Request {
  url: string;
  headers: Record<string, string>;
  body: { sent_at: number; events: AriesEvent[] };
}

export type Responder = (req: Request) => { status: number; body?: unknown; headers?: Record<string, string> };

/** In-memory collector stand-in that records requests and answers with `responder`. */
export class FakeCollector {
  requests: Request[] = [];
  received: AriesEvent[] = [];
  responder: Responder = (req) => ({ status: 200, body: { accepted: req.body.events.length, duplicates: 0, rejected: [] } });
  offline = false;

  fetch: FetchLike = async (url, init) => {
    if (this.offline) throw new TypeError("network error");
    const raw = init.body instanceof Uint8Array ? gunzipSync(init.body).toString("utf8") : String(init.body);
    const req: Request = { url, headers: init.headers, body: JSON.parse(raw) };
    this.requests.push(req);
    const res = this.responder(req);
    if (res.status === 200) this.received.push(...req.body.events);
    const headers = new Map(Object.entries(res.headers ?? {}));
    return { status: res.status, headers: { get: (n: string) => headers.get(n) ?? null }, json: async () => res.body ?? {} };
  };
}

export class Clock {
  constructor(public t = 1763580000000) {}
  now = () => this.t;
  advance(ms: number) {
    this.t += ms;
  }
}

export interface Rig {
  aries: Aries;
  clock: Clock;
  collector: FakeCollector;
  lifecycle: ManualLifecycle;
  store: KeyValueStore;
  queue: EventQueue;
  warnings: string[];
  /** Every event queued so far, in order. */
  queued(): Promise<AriesEvent[]>;
  /** Simulates the OS killing the app and the player opening it again. */
  relaunch(after?: number, overrides?: Partial<AriesConfig>): Promise<Rig>;
}

export async function rig(overrides: Partial<AriesConfig> = {}, shared?: Partial<Rig>): Promise<Rig> {
  const clock = shared?.clock ?? new Clock();
  const collector = shared?.collector ?? new FakeCollector();
  const store = overrides.store ?? shared?.store ?? new MemoryStore();
  const queue = overrides.queue ?? shared?.queue ?? new MemoryQueue();
  const lifecycle = new ManualLifecycle();
  const warnings: string[] = [];
  let seed = 1;
  const config: AriesConfig = {
    endpoint: "https://collector.test",
    appKey: "app-key-1",
    app: { app_id: "com.example.game", app_version: "1.0.0", store: "google_play" },
    device: { platform: "android", runtime: "webview" },
    audience: "general",
    consent: { analytics: true, ads: true },
    flushIntervalMs: 0,
    flushAtEvents: 100000,
    debug: true,
    validator: devValidator,
    store,
    queue,
    lifecycle,
    fetch: collector.fetch,
    now: clock.now,
    random: () => ((seed = (seed * 16807) % 2147483647) / 2147483647),
    logger: { warn: (m: string) => void warnings.push(m) },
    ...overrides,
  };
  const aries = await Aries.init(config);
  const self: Rig = {
    aries,
    clock,
    collector,
    lifecycle,
    store,
    queue,
    warnings,
    queued: async () => {
      await aries.flush().catch(() => undefined);
      return [...collector.received, ...(await queue.peek(1e9))];
    },
    relaunch: async (after = 0, more = {}) => {
      await aries.shutdown();
      clock.advance(after);
      return rig({ ...overrides, ...more }, { clock, collector, store, queue });
    },
  };
  return self;
}

/** Events queued but not yet delivered, after pending queue writes finish. */
export async function pendingEvents(r: Rig): Promise<AriesEvent[]> {
  await (r.aries as unknown as { pending: Promise<void> }).pending;
  return r.queue.peek(1e9);
}

export function conforms(event: AriesEvent): string[] {
  return devValidator(event);
}
