import { describe, expect, it } from "vitest";
import { conforms, pendingEvents, rig } from "./harness";

const UUIDV7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("envelope (event-envelope requirements, producer side)", () => {
  it("builds conforming events with spec_version, UUIDv7 ids, name and client time", async () => {
    const r = await rig();
    r.aries.currencyChange({ currency_id: "gold", direction: "gain", amount: 10, balance_after: 10, reason: "round_reward" });
    const events = await pendingEvents(r);
    for (const e of events) {
      expect(conforms(e)).toEqual([]);
      expect(e.spec_version).toBe("0.1");
      expect(e.event_id).toMatch(UUIDV7);
      expect(e.time.client_ts).toBe(r.clock.t);
      expect(e.app.sdk).toEqual({ name: "aries-js", version: "0.1.0" });
    }
    expect(new Set(events.map((e) => e.event_id)).size).toBe(events.length);
    expect(r.warnings).toEqual([]);
  });

  it("numbers events from 1 and increases seq by exactly 1", async () => {
    const r = await rig();
    for (let i = 0; i < 5; i++) r.aries.milestone({ milestone_type: "player_level", value: i + 2 });
    expect((await pendingEvents(r)).map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("continues seq and keeps install_id after an app restart", async () => {
    const r1 = await rig();
    r1.aries.milestone({ milestone_type: "player_level", value: 2 });
    const before = await pendingEvents(r1);
    const r2 = await r1.relaunch(60_000);
    r2.aries.milestone({ milestone_type: "player_level", value: 3 });
    const after = await pendingEvents(r2);
    const last = after[after.length - 1]!;
    expect(last.seq).toBe(before.length + 1);
    expect(new Set(after.map((e) => e.identity.install_id)).size).toBe(1);
  });

  it("omits user_id for games without login and includes it once set", async () => {
    const r = await rig();
    r.aries.milestone({ milestone_type: "player_level", value: 2 });
    r.aries.setUserId("uid-1");
    r.aries.milestone({ milestone_type: "player_level", value: 3 });
    const [, noUser, withUser] = await pendingEvents(r);
    expect(noUser!.identity.user_id).toBeUndefined();
    expect(withUser!.identity.user_id).toBe("uid-1");
  });

  it("reflects consent changes on every later event", async () => {
    const r = await rig();
    r.aries.setConsent({ analytics: true, ads: false });
    r.aries.milestone({ milestone_type: "player_level", value: 2 });
    const last = (await pendingEvents(r)).pop()!;
    expect(last.privacy.consent).toEqual({ analytics: true, ads: false });
  });

  it("sends the advertising id only with ad consent and a general audience", async () => {
    const r = await rig();
    r.aries.setAdId("ad-123");
    r.aries.milestone({ milestone_type: "player_level", value: 2 });
    r.aries.setConsent({ analytics: true, ads: false });
    r.aries.milestone({ milestone_type: "player_level", value: 3 });
    const [, withConsent, without] = await pendingEvents(r);
    expect(withConsent!.device.ad_id).toBe("ad-123");
    expect(without!.device.ad_id).toBeUndefined();

    const child = await rig({ audience: "child" });
    child.aries.setAdId("ad-123");
    child.aries.milestone({ milestone_type: "player_level", value: 2 });
    for (const e of await pendingEvents(child)) {
      expect(e.device.ad_id).toBeUndefined();
      expect(e.privacy.audience).toBe("child");
    }
  });

  it("without analytics consent sends only consent-exempt events and spends no seq on others", async () => {
    const r = await rig({ consent: { analytics: false, ads: false } });
    r.aries.milestone({ milestone_type: "player_level", value: 2 });
    r.aries.purchase({ product_id: "remove_ads", product_type: "non_consumable", price_micros: 2990000, currency: "USD", transaction_ref: "t1", validation: "local" });
    const events = await pendingEvents(r);
    expect(events.map((e) => e.event_name)).toEqual(["session_start", "purchase"]);
    expect(events.map((e) => e.seq)).toEqual([1, 2]);
  });

  it("defaults to no consent until setConsent is called", async () => {
    const r = await rig({ consent: undefined });
    r.aries.milestone({ milestone_type: "player_level", value: 2 });
    expect((await pendingEvents(r)).map((e) => e.event_name)).toEqual(["session_start"]);
  });

  it("carries only the standard state keys", async () => {
    const r = await rig({ prestige: {} });
    r.aries.setEntitlements(["remove_ads", "remove_ads"]);
    r.aries.setPlayerLevel(12);
    r.aries.milestone({ milestone_type: "player_level", value: 12 });
    const last = (await pendingEvents(r)).pop()!;
    expect(last.state).toEqual({ spend_tier: "none", entitlements: ["remove_ads"], player_level: 12, run_number: 1 });
  });

  it("moves the spend tier with validated purchases only", async () => {
    const r = await rig();
    r.aries.purchase({ product_id: "p", product_type: "consumable", price_micros: 990000, currency: "USD", transaction_ref: "t0", validation: "none" });
    expect(r.aries.spendTier).toBe("none");
    r.aries.purchase({ product_id: "p", product_type: "consumable", price_micros: 990000, currency: "USD", transaction_ref: "t1", validation: "server" });
    r.aries.milestone({ milestone_type: "player_level", value: 2 });
    expect((await pendingEvents(r)).pop()!.state?.spend_tier).toBe("low");
    r.aries.purchase({ product_id: "p", product_type: "consumable", price_micros: 19990000, currency: "BRL", transaction_ref: "t2", validation: "server" }, { usdValue: 4.5 });
    expect(r.aries.spendTier).toBe("mid");
  });

  it("drops events larger than 16 KB", async () => {
    const r = await rig();
    r.aries.track("custom.big", { notes: "x".repeat(20000) });
    const events = await pendingEvents(r);
    expect(events.map((e) => e.event_name)).toEqual(["session_start"]);
    expect(r.warnings.some((w) => w.includes("larger than"))).toBe(true);
  });
});
