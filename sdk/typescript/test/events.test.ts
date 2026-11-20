import { describe, expect, it } from "vitest";
import { conforms, pendingEvents, rig } from "./harness";
import { CORE_EVENT_NAMES } from "../src/generated/schema-types";

describe("public API (one function per primitive)", () => {
  it("emits a conforming event for every core and tech event", async () => {
    const r = await rig({ prestige: {} });
    const a = r.aries;
    a.attemptStart({ stage: 1 });
    a.currencyChange({ currency_id: "gold", direction: "gain", amount: 50, balance_after: 50, reason: "round_reward" });
    a.itemChange({ item_id: "gun_t4", item_type: "weapon", direction: "gain", quantity: 1, reason: "merge", transaction_id: "tx1" });
    a.attemptEnd({ result: "timeout", completion: 0.7, score: 900 });
    a.adOffer({ placement: "offline_double", format: "rewarded", accepted: true });
    a.adImpression({ format: "rewarded", placement: "offline_double", network: "applovin", revenue: 0.01, revenue_currency: "USD", revenue_precision: "estimated" });
    a.adReward({ placement: "offline_double", verification: "client" });
    a.offerShown({ offer_id: "starter", product_ids: ["starter_099"], trigger: "system" });
    a.purchase({ product_id: "starter_099", product_type: "consumable", price_micros: 990000, currency: "USD", transaction_ref: "GPA.1", validation: "local" });
    a.experimentExposure({ experiment_id: "bp_price", variant_id: "b", source: "firebase_remote_config" });
    a.milestone({ milestone_type: "player_level", value: 5 });
    a.onboardingStep({ funnel_id: "tutorial", step_index: 1, step_name: "first_merge", status: "complete" });
    a.installAttribution({ source: "play_referrer", network: "google", campaign: "launch_us", touch_type: "click" });
    a.techLoad({ phase: "assets", duration_ms: 2300 });
    a.techPerformance({ window_ms: 60000, fps_p50: 58, fps_p5: 40 });
    a.track("custom.round_physics_summary", { shots: 120, hits: 98 });
    r.lifecycle.set("background"); // session_end is automatic
    r.clock.advance(31 * 60_000);
    r.lifecycle.set("foreground");
    const events = await pendingEvents(r);
    for (const e of events) expect(conforms(e), e.event_name).toEqual([]);
    const emitted = new Set(events.map((e) => e.event_name));
    for (const name of CORE_EVENT_NAMES) expect(emitted.has(name), name).toBe(true);
    expect(r.warnings).toEqual([]);
  });

  it("tags events created during an attempt with its attempt_id, and only those", async () => {
    const r = await rig();
    const id = r.aries.attemptStart();
    r.aries.currencyChange({ currency_id: "gold", direction: "gain", amount: 1, balance_after: 1, reason: "kill" });
    r.clock.advance(30_000);
    r.aries.attemptEnd({ result: "timeout" });
    r.aries.currencyChange({ currency_id: "gold", direction: "spend", amount: 1, balance_after: 0, reason: "upgrade_power" });
    const [, start, during, end, after] = await pendingEvents(r);
    expect([start, during, end].map((e) => e!.identity.attempt_id)).toEqual([id, id, id]);
    expect(end!.properties).toMatchObject({ result: "timeout", duration_ms: 30_000 });
    expect(after!.identity.attempt_id).toBeUndefined();
  });

  it("closes a still-open attempt with quit when a new one starts", async () => {
    const r = await rig();
    r.aries.attemptStart();
    r.aries.attemptStart();
    const events = await pendingEvents(r);
    expect(events.map((e) => e.event_name)).toEqual(["session_start", "attempt_start", "attempt_end", "attempt_start"]);
    expect(events[2]!.properties).toMatchObject({ result: "quit" });
  });

  it("ignores attemptEnd without an open attempt", async () => {
    const r = await rig();
    r.aries.attemptEnd({ result: "win" });
    expect((await pendingEvents(r)).map((e) => e.event_name)).toEqual(["session_start"]);
  });

  it("emits the prestige milestone before the new run, then increments run_number", async () => {
    const r = await rig({ prestige: { initialRunNumber: 2 } });
    r.aries.milestone({ milestone_type: "prestige", value: 2, name: "doomsday" });
    r.aries.track("custom.prestige_upgrades_chosen", { upgrades: ["recoil_up"] });
    const [start, prestige, next] = await pendingEvents(r);
    expect(prestige!.identity.run_id).toBe(start!.identity.run_id);
    expect(prestige!.state?.run_number).toBe(2);
    expect(next!.identity.run_id).not.toBe(prestige!.identity.run_id);
    expect(next!.state?.run_number).toBe(3);
  });

  it("aligns the run counter with the game for existing players", async () => {
    const r = await rig({ prestige: {} });
    r.aries.setRunNumber(7);
    r.aries.milestone({ milestone_type: "player_level", value: 2 });
    expect((await pendingEvents(r)).pop()!.state?.run_number).toBe(7);
  });

  it("records each experiment variant once per session", async () => {
    const r = await rig();
    const exp = { experiment_id: "bp_price", variant_id: "b", source: "firebase_remote_config" };
    r.aries.experimentExposure(exp);
    r.aries.experimentExposure(exp);
    r.lifecycle.set("background");
    r.clock.advance(31 * 60_000);
    r.lifecycle.set("foreground");
    r.aries.experimentExposure(exp);
    const exposures = (await pendingEvents(r)).filter((e) => e.event_name === "experiment_exposure");
    expect(exposures).toHaveLength(2);
    expect(exposures[0]!.identity.session_id).not.toBe(exposures[1]!.identity.session_id);
  });

  it("rejects invalid custom event names", async () => {
    const r = await rig();
    r.aries.track("custom.Bad-Name" as `custom.${string}`);
    expect((await pendingEvents(r)).map((e) => e.event_name)).toEqual(["session_start"]);
    expect(r.warnings.some((w) => w.includes("invalid custom event name"))).toBe(true);
  });
});
