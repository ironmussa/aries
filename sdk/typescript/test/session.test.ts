import { describe, expect, it } from "vitest";
import { BrowserLifecycle } from "../src/lifecycle";
import { conforms, pendingEvents, rig } from "./harness";

const MIN = 60_000;
const names = (events: { event_name: string }[]) => events.map((e) => e.event_name);

describe("sessions (core-events requirements)", () => {
  it("starts the first session of an install with first_open true", async () => {
    const r = await rig();
    const [start] = await pendingEvents(r);
    expect(start!.event_name).toBe("session_start");
    expect(start!.properties).toEqual({ first_open: true });
  });

  it("does not mark later launches as first_open", async () => {
    const r1 = await rig();
    const r2 = await r1.relaunch(45 * MIN);
    const events = await pendingEvents(r2);
    expect(events.filter((e) => e.event_name === "session_start").map((e) => e.properties)).toEqual([{ first_open: true }, { first_open: false }]);
  });

  it("keeps the session through a short interruption", async () => {
    const r = await rig();
    r.lifecycle.set("background");
    r.clock.advance(5 * MIN);
    r.lifecycle.set("foreground");
    r.aries.milestone({ milestone_type: "player_level", value: 2 });
    const events = await pendingEvents(r);
    expect(names(events)).toEqual(["session_start", "session_pause", "milestone"]);
    expect(new Set(events.map((e) => e.identity.session_id)).size).toBe(1);
  });

  it("ends the session and starts a new one after 45 minutes in the background", async () => {
    const r = await rig();
    r.clock.advance(2 * MIN);
    r.lifecycle.set("background");
    const hiddenAt = r.clock.t;
    r.clock.advance(45 * MIN);
    r.lifecycle.set("foreground");
    const [start, pause, end, next] = await pendingEvents(r);
    expect(names([start!, pause!, end!, next!])).toEqual(["session_start", "session_pause", "session_end", "session_start"]);
    expect(end!.identity.session_id).toBe(start!.identity.session_id);
    expect(end!.properties).toEqual({ duration_ms: 2 * MIN });
    expect(end!.time.client_ts).toBe(hiddenAt);
    expect(next!.identity.session_id).not.toBe(start!.identity.session_id);
  });

  it("emits session_pause with the accumulated foreground time on every move to the background", async () => {
    const r = await rig();
    r.clock.advance(3 * MIN);
    r.lifecycle.set("background");
    r.clock.advance(10 * MIN);
    r.lifecycle.set("foreground");
    r.clock.advance(4 * MIN);
    r.lifecycle.set("background");
    const events = await pendingEvents(r);
    expect(names(events)).toEqual(["session_start", "session_pause", "session_pause"]);
    expect(events.slice(1).map((e) => e.properties)).toEqual([{ duration_ms: 3 * MIN }, { duration_ms: 7 * MIN }]);
    expect(new Set(events.map((e) => e.identity.session_id)).size).toBe(1);
    for (const e of events) expect(conforms(e)).toEqual([]);
  });

  it("emits one session_pause when visibilitychange and pagehide both fire", async () => {
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const win = new EventTarget();
    const r = await rig({ lifecycle: new BrowserLifecycle(doc as unknown as Document, win as unknown as Window) });
    r.clock.advance(MIN);
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    r.clock.advance(50);
    win.dispatchEvent(new Event("pagehide"));
    const events = await pendingEvents(r);
    expect(names(events)).toEqual(["session_start", "session_pause"]);
    expect(events[1]!.properties).toEqual({ duration_ms: MIN });
  });

  it("emits session_pause without analytics consent", async () => {
    const r = await rig({ consent: { analytics: false, ads: false } });
    r.clock.advance(MIN);
    r.lifecycle.set("background");
    expect(names(await pendingEvents(r))).toEqual(["session_start", "session_pause"]);
  });

  it("counts foreground time only", async () => {
    const r = await rig();
    r.clock.advance(3 * MIN);
    r.lifecycle.set("background");
    r.clock.advance(10 * MIN);
    r.lifecycle.set("foreground");
    r.clock.advance(4 * MIN);
    r.lifecycle.set("background");
    r.clock.advance(31 * MIN);
    r.lifecycle.set("foreground");
    const end = (await pendingEvents(r)).find((e) => e.event_name === "session_end")!;
    expect(end.properties).toEqual({ duration_ms: 7 * MIN });
  });

  it("recovers session_end on the next launch when the app was killed", async () => {
    const r1 = await rig();
    r1.clock.advance(3 * MIN);
    r1.aries.milestone({ milestone_type: "player_level", value: 2 });
    const lastActivity = r1.clock.t;
    const first = await pendingEvents(r1);
    const r2 = await r1.relaunch(24 * 60 * MIN);
    const events = (await pendingEvents(r2)).slice(first.length);
    expect(names(events)).toEqual(["session_end", "session_start"]);
    expect(events[0]!.properties).toEqual({ duration_ms: 3 * MIN, recovered: true });
    expect(events[0]!.time.client_ts).toBe(lastActivity);
    expect(events[0]!.identity.session_id).toBe(first[0]!.identity.session_id);
    for (const e of events) expect(conforms(e)).toEqual([]);
  });

  it("continues the same session when relaunched within the timeout", async () => {
    const r1 = await rig();
    const r2 = await r1.relaunch(5 * MIN);
    r2.aries.milestone({ milestone_type: "player_level", value: 2 });
    const events = await pendingEvents(r2);
    expect(names(events)).toEqual(["session_start", "milestone"]);
  });

  it("declares a non-default inactivity timeout", async () => {
    const r = await rig({ sessionTimeoutMs: 10 * MIN });
    const [start] = await pendingEvents(r);
    expect(start!.properties).toEqual({ first_open: true, inactivity_timeout_s: 600 });
  });

  it("closes an attempt left open by an app kill with result interrupted", async () => {
    const r1 = await rig();
    const attemptId = r1.aries.attemptStart({ stage: 3 });
    r1.clock.advance(40_000);
    r1.aries.currencyChange({ currency_id: "gold", direction: "gain", amount: 5, balance_after: 5, reason: "kill" });
    const before = (await pendingEvents(r1)).length;
    const r2 = await r1.relaunch(2 * MIN);
    const [end] = (await pendingEvents(r2)).slice(before);
    expect(end!.event_name).toBe("attempt_end");
    expect(end!.identity.attempt_id).toBe(attemptId);
    expect(end!.properties).toEqual({ result: "interrupted", duration_ms: 40_000 });
    expect(conforms(end!)).toEqual([]);
  });
});
