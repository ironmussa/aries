import { describe, expect, it } from "vitest";
import { Aries, MemoryQueue, type AriesConfig } from "@aries/sdk";
import { createAriesBridge, playReferrerAttribution, type AriesNativePlugin, type InstallReferrer } from "../src/index";

/** A fake native plugin: SharedPreferences as a Map that survives "restarts", and a lifecycle you drive. */
function fakePlugin(referrer: InstallReferrer = { available: false }) {
  const prefs = new Map<string, string>();
  let state: "foreground" | "background" = "foreground";
  const listeners: ((e: { state: "foreground" | "background" }) => void)[] = [];
  let referrerCalls = 0;
  const plugin: AriesNativePlugin = {
    async get({ key }) { return { value: prefs.get(key) ?? null }; },
    async set({ key, value }) { prefs.set(key, value); },
    async remove({ key }) { prefs.delete(key); },
    async getLifecycleState() { return { state }; },
    async getInstallReferrer() { referrerCalls++; return referrer; },
    async addListener(_event, listener) { listeners.push(listener); return { remove: async () => undefined }; },
  };
  return {
    plugin, prefs,
    get referrerCalls() { return referrerCalls; },
    setState(s: "foreground" | "background") { state = s; for (const l of listeners) l({ state: s }); },
  };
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
    const bridge = (await createAriesBridge({ plugin: fake.plugin }))!;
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
    expect(names).toEqual(["session_start", "session_end", "session_start"]);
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

  it("leaves out raw values over their limits", () => {
    const p = playReferrerAttribution({ available: true, referrer: `utm_source=x&gclid=${"g".repeat(600)}` })!;
    expect(p.click_id).toBeUndefined();
    expect(playReferrerAttribution({ available: true, referrer: `utm_source=x&pad=${"p".repeat(2100)}` })!.referrer).toBeUndefined();
  });
});
