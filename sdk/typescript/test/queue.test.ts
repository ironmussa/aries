import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IndexedDbQueue } from "../src/queue";
import { MemoryStore } from "../src/storage";
import { Aries } from "../src/aries";
import { FakeCollector, pendingEvents, rig } from "./harness";

describe("IndexedDB queue", () => {
  it("keeps queued events across an app restart and delivers them later", async () => {
    const idb = new IDBFactory();
    const store = new MemoryStore();
    const r1 = await rig({ queue: await IndexedDbQueue.open(idb) }, { store });
    r1.collector.offline = true;
    r1.aries.milestone({ milestone_type: "player_level", value: 2 });
    r1.aries.milestone({ milestone_type: "player_level", value: 3 });
    await r1.aries.flush();
    expect((await pendingEvents(r1)).length).toBe(3);
    await r1.aries.shutdown();

    // A new process opens the same database.
    const reopened = await IndexedDbQueue.open(idb);
    expect((await reopened.peek(100)).map((e) => e.seq)).toEqual([1, 2, 3]);
    const r2 = await rig({ queue: reopened }, { store, clock: r1.clock, collector: r1.collector });
    r2.collector.offline = false;
    await r2.aries.flush();
    expect(r2.collector.received.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(await reopened.count()).toBe(0);
  });

  it("recovers the sequence from the queue when the stored counter is behind", async () => {
    const idb = new IDBFactory();
    const store = new MemoryStore();
    const r1 = await rig({ queue: await IndexedDbQueue.open(idb) }, { store });
    r1.collector.offline = true;
    r1.aries.milestone({ milestone_type: "player_level", value: 2 });
    await pendingEvents(r1);
    await r1.aries.shutdown();
    store.set("seq", "1"); // simulate a counter write lost when the app was killed
    const r2 = await rig({ queue: await IndexedDbQueue.open(idb) }, { store, clock: r1.clock, collector: r1.collector });
    r2.aries.milestone({ milestone_type: "player_level", value: 3 });
    const seqs = (await pendingEvents(r2)).map((e) => e.seq);
    expect(seqs).toEqual([1, 2, 3]);
  });

  it("drops the oldest events beyond its capacity", async () => {
    const q = await IndexedDbQueue.open(new IDBFactory(), "cap", 3);
    const r = await rig({ queue: q });
    r.collector.offline = true;
    for (let i = 0; i < 4; i++) r.aries.milestone({ milestone_type: "player_level", value: i + 2 });
    expect((await pendingEvents(r)).map((e) => e.seq)).toEqual([3, 4, 5]);
  });
});

describe("two games on one web origin", () => {
  afterEach(() => vi.unstubAllGlobals());

  function origin(): Map<string, string> {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    });
    vi.stubGlobal("indexedDB", new IDBFactory());
    return data;
  }
  const game = async (id: string, collector = new FakeCollector()) => {
    const aries = await Aries.init({
      endpoint: "https://collector.test", appKey: `key-${id}`, app: { app_id: id, app_version: "1.0.0", store: "web" },
      device: { platform: "web", runtime: "browser" }, audience: "general", consent: { analytics: true, ads: false },
      flushIntervalMs: 0, fetch: collector.fetch,
    });
    return { aries, collector };
  };

  it("keeps identity, spend and queued events apart, across restarts", async () => {
    origin();
    const offline = new FakeCollector();
    offline.offline = true;
    const a = await game("com.a", offline);
    a.aries.purchase({ product_id: "p", price: 100, currency: "USD", transaction_ref: "t", validation: "client" });
    await a.aries.flush();
    await a.aries.shutdown();

    const b = await game("com.b");
    expect(b.aries.spendTier).toBe("none");
    await b.aries.flush();
    await b.aries.shutdown();
    expect(b.collector.received.map((e) => [e.app.app_id, e.event_name])).toEqual([["com.b", "session_start"]]);

    const a2 = await game("com.a");
    await a2.aries.flush();
    await a2.aries.shutdown();
    expect(a2.collector.requests[0]!.headers["X-Aries-App-Key"]).toBe("key-com.a");
    expect(a2.collector.received.map((e) => [e.app.app_id, e.event_name])).toEqual([["com.a", "session_start"], ["com.a", "purchase"]]);
    const install = a2.collector.received[0]!.identity.install_id;
    expect(b.collector.received[0]!.identity.install_id).not.toBe(install);
  });

  it("keeps the identity an install had before games were told apart", async () => {
    const data = origin();
    data.set("aries.install_id", "existing-install");
    data.set("aries.seq", "41");
    const { aries, collector } = await game("com.a");
    await aries.flush();
    await aries.shutdown();
    expect(collector.received[0]).toMatchObject({ seq: 42, identity: { install_id: "existing-install" } });
  });
});
