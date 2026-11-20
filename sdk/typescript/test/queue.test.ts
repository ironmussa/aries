import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { IndexedDbQueue } from "../src/queue";
import { MemoryStore } from "../src/storage";
import { pendingEvents, rig } from "./harness";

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
