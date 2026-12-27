import { describe, expect, it } from "vitest";
import { MAX_BEACON_BYTES, chunkBySize, parseRetryAfter, MAX_BATCH_BYTES } from "../src/transport";
import { pendingEvents, rig } from "./harness";

const HOUR = 3_600_000;
const level = (r: Awaited<ReturnType<typeof rig>>, n: number) => {
  for (let i = 0; i < n; i++) r.aries.milestone({ milestone_type: "player_level", value: i + 2 });
};

describe("transport (ingestion-protocol, producer side)", () => {
  it("posts batches to /v1/batch with the app key, gzip and at most 500 events", async () => {
    const r = await rig();
    level(r, 1199);
    await r.aries.flush();
    expect(r.collector.requests.map((q) => q.body.events.length)).toEqual([500, 500, 200]);
    const [first] = r.collector.requests;
    expect(first!.url).toBe("https://collector.test/v1/batch");
    expect(first!.headers["X-Aries-App-Key"]).toBe("app-key-1");
    expect(first!.headers["Content-Encoding"]).toBe("gzip");
    expect(first!.headers["Content-Type"]).toBe("application/json");
    expect(r.collector.received.map((e) => e.seq)).toEqual(Array.from({ length: 1200 }, (_, i) => i + 1));
  });

  it("keeps request bodies under 1 MB", () => {
    const big = Array.from({ length: 300 }, (_, i) => ({ seq: i + 1, properties: { notes: "x".repeat(10_000) } })) as never[];
    const batches = chunkBySize(big, MAX_BATCH_BYTES);
    expect(batches.length).toBeGreaterThan(1);
    for (const b of batches) expect(JSON.stringify({ sent_at: 0, events: b }).length).toBeLessThan(MAX_BATCH_BYTES);
  });

  it("sends the attestation token when a provider is configured", async () => {
    const r = await rig({ getAttestation: async () => "token-abc" });
    await r.aries.flush();
    expect(r.collector.requests[0]!.headers["X-Aries-Attestation"]).toBe("token-abc");
  });

  it("removes rejected events after a 200 and never resends them", async () => {
    const r = await rig();
    r.collector.responder = (req) => ({
      status: 200,
      body: { accepted: req.body.events.length - 1, duplicates: 0, rejected: [{ event_id: req.body.events[0]!.event_id, reason: "schema_violation", detail: "/properties" }] },
    });
    level(r, 1);
    await r.aries.flush();
    await r.aries.flush();
    expect(r.collector.requests).toHaveLength(1);
    expect(await pendingEvents(r)).toEqual([]);
    expect(r.warnings.some((w) => w.includes("schema_violation"))).toBe(true);
  });

  it("splits a batch after 413", async () => {
    const r = await rig();
    r.collector.responder = (req) =>
      req.body.events.length > 2 ? { status: 413 } : { status: 200, body: { accepted: req.body.events.length, duplicates: 0, rejected: [] } };
    level(r, 7);
    await r.aries.flush();
    expect(r.collector.received.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(await pendingEvents(r)).toEqual([]);
  });

  it("drops the batch after 400", async () => {
    const r = await rig();
    r.collector.responder = () => ({ status: 400 });
    level(r, 2);
    await r.aries.flush();
    expect(await pendingEvents(r)).toEqual([]);
    expect(r.collector.requests).toHaveLength(1);
  });

  it("keeps events and pauses for at least one hour after 401", async () => {
    const r = await rig();
    r.collector.responder = () => ({ status: 401 });
    await r.aries.flush();
    r.collector.responder = (req) => ({ status: 200, body: { accepted: req.body.events.length, duplicates: 0, rejected: [] } });
    r.clock.advance(HOUR - 1);
    await r.aries.flush();
    expect(r.collector.requests).toHaveLength(1);
    expect(await pendingEvents(r)).toHaveLength(1);
    r.clock.advance(1);
    await r.aries.flush();
    expect(r.collector.received).toHaveLength(1);
  });

  it("waits at least Retry-After after 429", async () => {
    const r = await rig();
    r.collector.responder = () => ({ status: 429, headers: { "Retry-After": "60" } });
    await r.aries.flush();
    r.collector.responder = (req) => ({ status: 200, body: { accepted: req.body.events.length, duplicates: 0, rejected: [] } });
    r.clock.advance(59_999);
    await r.aries.flush();
    expect(r.collector.requests).toHaveLength(1);
    r.clock.advance(1);
    await r.aries.flush();
    expect(r.collector.received).toHaveLength(1);
  });

  it("backs off exponentially on 5xx and keeps the events", async () => {
    const r = await rig({ random: () => 0.999999 });
    r.collector.responder = () => ({ status: 503 });
    const waits: number[] = [];
    for (let i = 0; i < 4; i++) {
      await r.aries.flush();
      const until = (r.aries as unknown as { transport: { blockedUntil: number } }).transport.blockedUntil;
      waits.push(until - r.clock.t);
      r.clock.advance(until - r.clock.t);
    }
    expect(waits.map((w) => Math.round(w / 1000))).toEqual([1, 2, 4, 8]);
    expect(await pendingEvents(r)).toHaveLength(1);
  });

  it("keeps events while offline and sends them when connectivity returns", async () => {
    const r = await rig();
    r.collector.offline = true;
    level(r, 3);
    await r.aries.flush();
    expect(await pendingEvents(r)).toHaveLength(4);
    r.collector.offline = false;
    r.clock.advance(2 * HOUR);
    await r.aries.flush();
    expect(r.collector.received).toHaveLength(4);
  });

  it("sends a beacon with the app key in the query string when the page is hidden", async () => {
    const beacons: { url: string; data: Blob }[] = [];
    const r = await rig({ sendBeacon: (url, data) => (beacons.push({ url, data }), true), getAttestation: async () => "tok" });
    await r.aries.flush(); // caches the attestation token
    level(r, 2);
    r.lifecycle.set("background");
    expect(beacons).toHaveLength(1);
    const url = new URL(beacons[0]!.url);
    expect(url.pathname).toBe("/v1/batch");
    expect(url.searchParams.get("app_key")).toBe("app-key-1");
    expect(url.searchParams.get("attestation")).toBe("tok");
    expect(beacons[0]!.data.type).toBe("text/plain;charset=utf-8");
    const body = JSON.parse(await beacons[0]!.data.text());
    // session_pause (seq 4) goes first, then the older events (session_start was already delivered).
    expect(body.events.map((e: { seq: number }) => e.seq)).toEqual([4, 2, 3]);
    // Events stay queued; if the beacon arrived, the next flush reports them as duplicates.
    expect((await pendingEvents(r)).map((e) => e.seq)).toEqual([2, 3, 4]);
  });

  it("puts session_pause and its session_start in the beacon even when the queue exceeds the beacon size", async () => {
    const beacons: Blob[] = [];
    const r = await rig({ sendBeacon: (_url, data) => (beacons.push(data), true) });
    level(r, 300);
    r.lifecycle.set("background");
    r.clock.advance(31 * 60_000);
    r.lifecycle.set("foreground"); // a second session, whose start is queued after everything else
    r.lifecycle.set("background");
    const last = beacons.at(-1)!;
    expect(last.size).toBeLessThanOrEqual(MAX_BEACON_BYTES);
    const { events } = JSON.parse(await last.text()) as { events: { event_name: string; seq: number; identity: { session_id: string } }[] };
    expect(events.slice(0, 2).map((e) => e.event_name)).toEqual(["session_pause", "session_start"]);
    expect(events[1]!.identity.session_id).toBe(events[0]!.identity.session_id);
    expect(new Set(events.map((e) => e.seq)).size).toBe(events.length);
    expect(events.length).toBeLessThan(300); // not everything fits
  });

  it("parses Retry-After as seconds or an HTTP date", () => {
    expect(parseRetryAfter("120", 0)).toBe(120_000);
    expect(parseRetryAfter(new Date(90_000).toUTCString(), 30_000)).toBe(60_000);
    expect(parseRetryAfter(null, 0)).toBe(0);
  });
});
