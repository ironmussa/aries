import { describe, expect, it } from "vitest";
import { conforms, pendingEvents, rig } from "./harness";

const PLAY = { source: "play_referrer", network: "google", campaign: "launch_us", referrer: "utm_source=google&gclid=abc", click_id: "abc" } as const;

describe("installAttribution", () => {
  it("keeps attribution read without consent across a restart, and sends it once consent is granted", async () => {
    const first = await rig({ consent: { analytics: false, ads: false } });
    first.aries.installAttribution(PLAY);
    expect((await pendingEvents(first)).map((e) => e.event_name)).toEqual(["session_start"]);

    const second = await first.relaunch(60 * 60_000, { consent: { analytics: false, ads: false } });
    second.aries.installAttribution(PLAY); // the game reports it again on every launch
    second.aries.setConsent({ analytics: true, ads: false });
    second.aries.setConsent({ analytics: true, ads: false });

    const sent = (await pendingEvents(second)).filter((e) => e.event_name === "install_attribution");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.properties).toEqual({ source: "play_referrer", network: "google", campaign: "launch_us" });
    for (const e of sent) expect(conforms(e)).toEqual([]);
  });

  it("never sends the raw referrer or click id for a child audience, even with ad consent", async () => {
    const r = await rig({ audience: "child", consent: { analytics: true, ads: true } });
    r.aries.installAttribution(PLAY);
    const [event] = (await pendingEvents(r)).filter((e) => e.event_name === "install_attribution");
    expect(event!.properties).not.toHaveProperty("referrer");
    expect(event!.properties).not.toHaveProperty("click_id");
    expect(event!.properties).toMatchObject({ network: "google" });
  });

  it("drops fields left undefined", async () => {
    const r = await rig();
    r.aries.installAttribution({ source: "mmp", provider: "appsflyer", network: "unityads_int", campaign: undefined });
    const [event] = (await pendingEvents(r)).filter((e) => e.event_name === "install_attribution");
    expect(Object.keys(event!.properties)).toEqual(["source", "provider", "network"]);
    expect(conforms(event!)).toEqual([]);
  });

  it("sends attributions already granted at startup after the new session starts", async () => {
    const first = await rig({ consent: { analytics: false, ads: false } });
    first.aries.installAttribution({ source: "organic" });
    const second = await first.relaunch(60 * 60_000, { consent: { analytics: true, ads: false } });
    const names = (await pendingEvents(second)).map((e) => e.event_name);
    expect(names.slice(-2)).toEqual(["session_start", "install_attribution"]);
  });
});
