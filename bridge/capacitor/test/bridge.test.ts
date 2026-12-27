import { describe, expect, it } from "vitest";
import { Aries, MemoryQueue, MemoryStore, type AriesConfig } from "@aries/sdk";
import { billingPurchase, createAriesBridge, maxImpression, playReferrerAttribution, type AriesNativePlugin, type InstallReferrer } from "../src/index";

/** A fake native plugin: SharedPreferences as a Map that survives "restarts", and a lifecycle you drive. */
function fakePlugin(referrer: InstallReferrer = { available: false }) {
  const prefs = new Map<string, string>();
  let state: "foreground" | "background" = "foreground";
  const listeners: Record<string, ((e: never) => void)[]> = {};
  const retained: Record<string, unknown[]> = {};
  let referrerCalls = 0;
  let token: string | null = null;
  let tcf = { applies: false, analytics: false, ads: false };
  const tcfCalls: unknown[] = [];
  const plugin = {
    async get({ key }: { key: string }) { return { value: prefs.get(key) ?? null }; },
    async set({ key, value }: { key: string; value: string }) { prefs.set(key, value); },
    async remove({ key }: { key: string }) { prefs.delete(key); },
    async getLifecycleState() { return { state }; },
    async getInstallReferrer() { referrerCalls++; return referrer; },
    async getAttestation() { return { token }; },
    async getTcfConsent(purposes: unknown) { tcfCalls.push(purposes); return tcf; },
    // Like Capacitor's retainUntilConsumed: events sent before a listener exists are delivered to the first one.
    async addListener(event: string, listener: (e: never) => void) {
      (listeners[event] ??= []).push(listener);
      for (const e of retained[event]?.splice(0) ?? []) listener(e as never);
      return { remove: async () => undefined };
    },
  } as unknown as AriesNativePlugin;
  return {
    plugin, prefs,
    get referrerCalls() { return referrerCalls; },
    setToken(t: string | null) { token = t; },
    tcfCalls,
    setTcf(v: { applies: boolean; analytics: boolean; ads: boolean }) { tcf = v; },
    emit(event: string, data: unknown) {
      if (listeners[event]?.length) for (const l of listeners[event]!) l(data as never);
      else (retained[event] ??= []).push(data);
    },
    setState(s: "foreground" | "background") { state = s; fake_emit(listeners, "lifecycle", { state: s }); },
  };
}

function fake_emit(listeners: Record<string, ((e: never) => void)[]>, event: string, data: unknown) {
  for (const l of listeners[event] ?? []) l(data as never);
}

const T0 = 1763580000000;
function config(over: Partial<AriesConfig>): AriesConfig {
  return {
    endpoint: "https://collector.test", appKey: "k", audience: "general",
    app: { app_id: "com.example.game", app_version: "1.0.0", store: "google_play" },
    consent: { analytics: true, ads: false }, flushIntervalMs: 0, flushAtEvents: 1e9,
    fetch: async () => { throw new Error("offline"); }, ...over,
  };
}
async function queued(aries: Aries, queue: MemoryQueue) {
  await (aries as unknown as { pending: Promise<void> }).pending;
  return queue.peek(1e9);
}

describe("createAriesBridge", () => {
  it("returns null outside a native Android app", async () => {
    expect(await createAriesBridge()).toBeNull();
  });

  it("keeps the SDK's install id and sequence in native storage across restarts", async () => {
    const fake = fakePlugin();
    let t = T0;
    const queue = new MemoryQueue();
    const bridge = (await createAriesBridge({ plugin: fake.plugin, legacyStore: null }))!;
    const first = await Aries.init(config({ store: bridge.store, lifecycle: bridge.lifecycle, queue, now: () => t }));
    first.milestone({ milestone_type: "player_level", value: 2 });
    const before = await queued(first, queue);
    await first.shutdown();
    expect(fake.prefs.get("install_id")).toBe(before[0]!.identity.install_id);
    expect(fake.prefs.get("seq")).toBe("2");

    // A new process with an empty WebView queue: the native store still knows the install and seq.
    t += 60 * 60_000;
    const queue2 = new MemoryQueue();
    const bridge2 = (await createAriesBridge({ plugin: fake.plugin }))!;
    const second = await Aries.init(config({ store: bridge2.store, lifecycle: bridge2.lifecycle, queue: queue2, now: () => t }));
    const after = await queued(second, queue2);
    expect(after.every((e) => e.identity.install_id === before[0]!.identity.install_id)).toBe(true);
    expect(after.map((e) => e.seq)).toEqual([3, 4]); // recovered session_end, then the new session_start
    expect(after.map((e) => e.event_name)).toEqual(["session_end", "session_start"]);
    await second.shutdown();
  });

  it("migrates an install that ran Aries before the bridge, keeping its install_id and seq", async () => {
    let t = T0;
    // Before: the SDK alone, state in WebView storage.
    const webview = new MemoryStore();
    const queue = new MemoryQueue();
    const before = await Aries.init(config({ store: webview, queue, now: () => t }));
    before.milestone({ milestone_type: "player_level", value: 2 });
    const old = await queued(before, queue);
    await before.shutdown();

    // After: same WebView, now with the bridge and empty native storage.
    t += 60 * 60_000;
    const fake = fakePlugin();
    const queue2 = new MemoryQueue();
    const bridge = (await createAriesBridge({ plugin: fake.plugin, legacyStore: webview }))!;
    const after = await Aries.init(config({ store: bridge.store, lifecycle: bridge.lifecycle, queue: queue2, now: () => t }));
    const events = await queued(after, queue2);
    expect(events.every((e) => e.identity.install_id === old[0]!.identity.install_id)).toBe(true);
    expect(events.map((e) => e.seq)).toEqual([3, 4]);
    expect(events.some((e) => e.event_name === "session_start" && (e.properties as { first_open: boolean }).first_open)).toBe(false);
    expect(fake.prefs.get("install_id")).toBe(old[0]!.identity.install_id);
    await after.shutdown();
  });

  it("prefers native storage over the WebView once a key exists natively", async () => {
    const fake = fakePlugin();
    fake.prefs.set("install_id", "native-id");
    const webview = new MemoryStore();
    webview.set("install_id", "webview-id");
    const bridge = (await createAriesBridge({ plugin: fake.plugin, legacyStore: webview }))!;
    expect(await bridge.store.get("install_id")).toBe("native-id");
  });

  it("follows Android's lifecycle: a long background ends the session", async () => {
    const fake = fakePlugin();
    let t = T0;
    const queue = new MemoryQueue();
    const bridge = (await createAriesBridge({ plugin: fake.plugin }))!;
    expect(bridge.lifecycle.isForeground()).toBe(true);
    const aries = await Aries.init(config({ store: bridge.store, lifecycle: bridge.lifecycle, queue, now: () => t }));
    t += 10_000;
    fake.setState("background");
    expect(bridge.lifecycle.isForeground()).toBe(false);
    t += 31 * 60_000;
    fake.setState("foreground");
    const names = (await queued(aries, queue)).map((e) => e.event_name);
    expect(names).toEqual(["session_start", "session_pause", "session_end", "session_start"]);
    await aries.shutdown();
  });

  it("attach reports the Play referrer once, and only after analytics consent", async () => {
    const fake = fakePlugin({ available: true, referrer: "utm_source=google&utm_medium=cpc&utm_campaign=launch_us&gclid=abc", clickTs: 1763579400, installTs: 1763579460 });
    const queue = new MemoryQueue();
    const bridge = (await createAriesBridge({ plugin: fake.plugin }))!;
    const aries = await Aries.init(config({ store: bridge.store, lifecycle: bridge.lifecycle, queue, consent: { analytics: false, ads: false }, now: () => T0 }));
    await bridge.attach(aries);
    await bridge.attach(aries);
    expect((await queued(aries, queue)).filter((e) => e.event_name === "install_attribution")).toHaveLength(0);
    aries.setConsent({ analytics: true, ads: false });
    const sent = (await queued(aries, queue)).filter((e) => e.event_name === "install_attribution");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.properties).toEqual({
      source: "play_referrer", network: "google", medium: "cpc", campaign: "launch_us",
      touch_type: "click", touch_ts: 1763579400000, install_begin_ts: 1763579460000,
    });
    expect(fake.referrerCalls).toBe(2);
    await aries.shutdown();
  });

  it("attach sends nothing when the referrer is unavailable or the call fails", async () => {
    const queue = new MemoryQueue();
    const fake = fakePlugin({ available: false });
    fake.plugin.getInstallReferrer = async () => { throw new Error("no Play Store"); };
    const bridge = (await createAriesBridge({ plugin: fake.plugin }))!;
    const aries = await Aries.init(config({ store: bridge.store, lifecycle: bridge.lifecycle, queue, now: () => T0 }));
    await bridge.attach(aries);
    expect((await queued(aries, queue)).map((e) => e.event_name)).toEqual(["session_start"]);
    await aries.shutdown();
  });
});

describe("playReferrerAttribution", () => {
  it("maps UTM parameters, and organic only on utm_medium=organic", () => {
    expect(playReferrerAttribution({ available: true, referrer: "utm_source=meta&utm_medium=cpi&utm_campaign=c1&utm_term=g1&utm_content=v1" }))
      .toEqual({ source: "play_referrer", network: "meta", medium: "cpi", campaign: "c1", adgroup: "g1", creative: "v1",
        referrer: "utm_source=meta&utm_medium=cpi&utm_campaign=c1&utm_term=g1&utm_content=v1" });
    expect(playReferrerAttribution({ available: true, referrer: "utm_source=google-play&utm_medium=organic", installTs: 1763579460 }))
      .toEqual({ source: "organic", network: "google-play", medium: "organic", install_begin_ts: 1763579460000 });
  });

  it("reports nothing for an empty or unavailable referrer (unknown, not organic)", () => {
    expect(playReferrerAttribution({ available: true, referrer: "  " })).toBeNull();
    expect(playReferrerAttribution({ available: false })).toBeNull();
    expect(playReferrerAttribution(null)).toBeNull();
  });

  it("keeps Meta's encrypted utm_content in the raw referrer, not as a creative", () => {
    // Made-up payload: the collector decrypts it with the app's key.
    const content = JSON.stringify({ app: 1234567890, t: 1763579400, source: { data: "ab".repeat(300), nonce: "00".repeat(12) } });
    const referrer = `utm_source=apps.facebook.com&utm_campaign=fb4a&utm_content=${encodeURIComponent(content)}`;
    const p = playReferrerAttribution({ available: true, referrer })!;
    expect(p).toEqual({ source: "play_referrer", network: "apps.facebook.com", campaign: "fb4a", referrer });
    const short = JSON.stringify({ source: { data: "abcd", nonce: "00" } });
    expect(playReferrerAttribution({ available: true, referrer: `utm_source=apps.instagram.com&utm_content=${encodeURIComponent(short)}` })!.creative)
      .toBeUndefined();
    // Too long as a whole: the utm_* parameters are kept.
    const long = playReferrerAttribution({ available: true, referrer: `${referrer}&pad=${"p".repeat(2100)}` })!;
    expect(new URLSearchParams(long.referrer!).get("utm_content")).toBe(content);
    expect(long.referrer!.length).toBeLessThanOrEqual(2048);
    expect(new URLSearchParams(long.referrer!).has("pad")).toBe(false);
  });

  it("leaves out raw values over their limits", () => {
    const p = playReferrerAttribution({ available: true, referrer: `utm_source=x&gclid=${"g".repeat(600)}` })!;
    expect(p.click_id).toBeUndefined();
    expect(playReferrerAttribution({ available: true, referrer: `utm_source=x&pad=${"p".repeat(2100)}` })!.referrer).toBe("utm_source=x");
    expect(playReferrerAttribution({ available: true, referrer: `utm_source=x&utm_content=${"p".repeat(2100)}` })!.referrer).toBeUndefined();
  });
});

describe("adapters", () => {
  const TX = "play:" + "a".repeat(64);

  it("turns MAX impressions and Play purchases into conforming events, including ones sent before attach", async () => {
    const { devValidator } = await import("@aries/sdk/dev");
    const fake = fakePlugin();
    const queue = new MemoryQueue();
    const bridge = (await createAriesBridge({ plugin: fake.plugin, legacyStore: null }))!;
    const aries = await Aries.init(config({ store: bridge.store, lifecycle: bridge.lifecycle, queue, now: () => T0 }));
    // Arrives before attach: retained natively, delivered on attach.
    fake.emit("adRevenue", { format: "REWARDED", placement: "", adUnit: "rv_main", network: "AppLovin", revenue: 0.012, precision: "estimated" });
    await bridge.attach(aries);
    fake.emit("adRevenue", { format: "ODD", placement: "menu", adUnit: "u", network: "", revenue: -1, precision: "undefined" });
    fake.emit("purchase", { productId: "gems_100", productType: "consumable", priceMicros: 19900000, currency: "BRL", transactionRef: TX, validation: "local" });
    const events = await queued(aries, queue);
    const ads = events.filter((e) => e.event_name === "ad_impression");
    expect(ads.map((e) => e.properties)).toEqual([
      { format: "rewarded", placement: "rv_main", network: "AppLovin", revenue: 0.012, revenue_currency: "USD", revenue_precision: "estimated" },
      { format: "other", format_detail: "odd", placement: "menu", network: "unknown" },
    ]);
    const [purchase] = events.filter((e) => e.event_name === "purchase");
    expect(purchase!.properties).toEqual({ product_id: "gems_100", product_type: "consumable", price_micros: 19900000, currency: "BRL", transaction_ref: TX, validation: "local" });
    for (const e of events) expect(devValidator(e), e.event_name).toEqual([]);
    await aries.shutdown();
  });

  it("drops purchases it cannot describe correctly", () => {
    const ok = { productId: "p", productType: "consumable", priceMicros: 990000, currency: "USD", transactionRef: TX, validation: "server" };
    expect(billingPurchase(ok)).not.toBeNull();
    expect(billingPurchase({ ...ok, currency: "usd" })).toBeNull();
    expect(billingPurchase({ ...ok, priceMicros: 1.5 })).toBeNull();
    expect(billingPurchase({ ...ok, transactionRef: "GPA.1234" })).toBeNull();
    expect(billingPurchase({ ...ok, validation: "maybe" })!.validation).toBe("local");
    expect(maxImpression({ format: "INTER", placement: "x".repeat(200), adUnit: "unit_1", network: "AdMob", revenue: 0, precision: "exact" })!.placement).toBe("unit_1");
  });

  it("gives the SDK the App Check token, or null without App Check", async () => {
    const fake = fakePlugin();
    const bridge = (await createAriesBridge({ plugin: fake.plugin, legacyStore: null }))!;
    expect(await bridge.getAttestation()).toBeNull();
    fake.setToken("app-check-token");
    expect(await bridge.getAttestation()).toBe("app-check-token");
  });
});

describe("TCF consent", () => {
  async function setup(initial: { applies: boolean; analytics: boolean; ads: boolean }) {
    const fake = fakePlugin();
    fake.setTcf(initial);
    const queue = new MemoryQueue();
    const bridge = (await createAriesBridge({ plugin: fake.plugin, legacyStore: null }))!;
    const aries = await Aries.init(config({ store: bridge.store, lifecycle: bridge.lifecycle, queue, consent: { analytics: false, ads: false }, now: () => T0 }));
    const consent = () => (aries as unknown as { consent: { analytics: boolean; ads: boolean } }).consent;
    return { fake, bridge, aries, consent };
  }

  it("applies TCF consent on attach and follows the player's changes live", async () => {
    const { fake, bridge, aries, consent } = await setup({ applies: true, analytics: true, ads: false });
    await bridge.attach(aries, { tcf: true });
    expect(consent()).toEqual({ analytics: true, ads: false });
    fake.setTcf({ applies: true, analytics: false, ads: false });
    fake.emit("tcfChange", {});
    await new Promise((r) => setTimeout(r, 0));
    expect(consent()).toEqual({ analytics: false, ads: false });
    await aries.shutdown();
  });

  it("leaves the app's consent alone where TCF does not apply", async () => {
    const { bridge, aries, consent } = await setup({ applies: false, analytics: false, ads: false });
    aries.setConsent({ analytics: true, ads: true });
    await bridge.attach(aries, { tcf: true });
    expect(consent()).toEqual({ analytics: true, ads: true });
    await aries.shutdown();
  });

  it("does nothing with TCF unless asked", async () => {
    const { fake, bridge, aries, consent } = await setup({ applies: true, analytics: true, ads: true });
    await bridge.attach(aries);
    expect(consent()).toEqual({ analytics: false, ads: false });
    expect(fake.tcfCalls).toHaveLength(0);
    await aries.shutdown();
  });

  it("passes the app's purposes to the native side", async () => {
    const { fake, bridge, aries } = await setup({ applies: true, analytics: true, ads: false });
    await bridge.attach(aries, { tcf: { analyticsPurposes: [1, 8, 9] } });
    expect(fake.tcfCalls[0]).toEqual({ analyticsPurposes: [1, 8, 9] });
    await aries.shutdown();
  });

  it("an explicit override wins over TCF until cleared, including one set before attach", async () => {
    const { fake, bridge, aries, consent } = await setup({ applies: true, analytics: true, ads: true });
    await bridge.overrideConsent({ analytics: true, ads: false });
    await bridge.attach(aries, { tcf: true });
    expect(consent()).toEqual({ analytics: true, ads: false });
    fake.setTcf({ applies: true, analytics: false, ads: false });
    fake.emit("tcfChange", {});
    await new Promise((r) => setTimeout(r, 0));
    expect(consent(), "TCF changes are ignored while overridden").toEqual({ analytics: true, ads: false });
    await bridge.overrideConsent(null);
    expect(consent(), "clearing the override returns to TCF").toEqual({ analytics: false, ads: false });
    await aries.shutdown();
  });
});
