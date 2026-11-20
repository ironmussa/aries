// Runs the language-neutral conformance vectors in spec/v0.1/conformance against this SDK.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Aries } from "../src/aries";
import type { AriesEvent } from "../src/generated/schema-types";
import { conforms, rig, type Rig } from "./harness";

const dir = join(__dirname, "../../../spec/v0.1/conformance/vectors");
const APP_KEY = "conformance-key";
const T0 = 1763580000000;

interface Vector {
  name: string;
  description: string;
  config: { consent?: { analytics: boolean; ads: boolean }; audience?: "general" | "mixed" | "child"; prestige?: { initial_run_number?: number } };
  responses: { status: number; headers?: Record<string, string>; reject_first?: string }[];
  steps: Step[];
  expect: { events?: Record<string, unknown>[]; requests?: Record<string, unknown>[]; queued_after?: number };
}
type Step = { op: string; [k: string]: any };

const EVENT_OPS: Record<string, (a: Aries, s: Step) => void> = {
  attempt_start: (a, s) => void a.attemptStart(s.props?.context),
  attempt_end: (a, s) => a.attemptEnd(s.props),
  currency_change: (a, s) => a.currencyChange(s.props),
  item_change: (a, s) => a.itemChange(s.props),
  ad_offer: (a, s) => a.adOffer(s.props),
  ad_impression: (a, s) => a.adImpression(s.props),
  ad_reward: (a, s) => a.adReward(s.props),
  offer_shown: (a, s) => a.offerShown(s.props),
  purchase: (a, s) => a.purchase(s.props, { usdValue: s.usd_value }),
  experiment_exposure: (a, s) => a.experimentExposure(s.props),
  milestone: (a, s) => a.milestone(s.props),
  onboarding_step: (a, s) => a.onboardingStep(s.props),
  install_attribution: (a, s) => a.installAttribution(s.props),
  tech_load: (a, s) => a.techLoad(s.props),
  tech_performance: (a, s) => a.techPerformance(s.props),
  custom: (a, s) => a.track(s.name, s.props),
  set_consent: (a, s) => a.setConsent(s.value),
  set_user_id: (a, s) => a.setUserId(s.value),
  set_ad_id: (a, s) => a.setAdId(s.value),
  set_entitlements: (a, s) => a.setEntitlements(s.value),
  set_player_level: (a, s) => a.setPlayerLevel(s.value),
  set_run_number: (a, s) => a.setRunNumber(s.value),
};

async function run(v: Vector) {
  const config = {
    endpoint: "https://collector.test",
    appKey: APP_KEY,
    app: { app_id: "com.example.conformance", app_version: "1.0.0", store: "google_play" as const },
    consent: v.config.consent ?? { analytics: true, ads: true },
    audience: v.config.audience ?? "general",
    prestige: v.config.prestige ? { initialRunNumber: v.config.prestige.initial_run_number } : undefined,
  };
  let r: Rig = await rig(config);
  r.clock.t = T0; // the rig already started at T0
  const responses = [...v.responses];
  const statuses: number[] = [];
  r.collector.responder = (req) => {
    const next = responses.shift();
    let res: { status: number; body?: unknown; headers?: Record<string, string> };
    if (!next) res = { status: 200, body: { accepted: req.body.events.length, duplicates: 0, rejected: [] } };
    else if (next.reject_first)
      res = { status: 200, body: { accepted: req.body.events.length - 1, duplicates: 0, rejected: [{ event_id: req.body.events[0]!.event_id, reason: next.reject_first }] } };
    else res = { status: next.status, headers: next.headers };
    statuses.push(res.status);
    return res;
  };

  const exec = async (s: Step): Promise<void> => {
    switch (s.op) {
      case "advance": r.clock.advance(s.ms); return;
      case "background": r.lifecycle.set("background"); return;
      case "foreground": r.lifecycle.set("foreground"); return;
      case "flush": await r.aries.flush(); return;
      case "relaunch": r = await r.relaunch(s.after_ms ?? 0); return;
      case "repeat": for (let i = 0; i < s.times; i++) await exec(s.step); return;
      default: {
        const fn = EVENT_OPS[s.op];
        if (!fn) throw new Error(`unknown op ${s.op}`);
        fn(r.aries, s);
      }
    }
  };
  for (const s of v.steps) await exec(s);
  await (r.aries as unknown as { pending: Promise<void> }).pending;
  const queued = await r.queue.peek(1e9);
  const byId = new Map<string, AriesEvent>();
  for (const req of r.collector.requests) for (const e of req.body.events) byId.set(e.event_id, e);
  for (const e of queued) byId.set(e.event_id, e);
  const events = [...byId.values()].sort((a, b) => a.seq - b.seq);
  return { events, queued, requests: r.collector.requests.map((q, i) => ({ ...q, status: statuses[i] })) };
}

/** Partial deep match with $bindings, {$offset} and "absent" paths. */
function match(actual: unknown, expected: unknown, bindings: Map<string, unknown>, path: string, errors: string[]) {
  if (typeof expected === "string" && expected.startsWith("$")) {
    if (bindings.has(expected)) {
      if (bindings.get(expected) !== actual) errors.push(`${path}: expected ${expected}=${String(bindings.get(expected))}, got ${String(actual)}`);
    } else {
      for (const [k, val] of bindings) if (val === actual) errors.push(`${path}: ${expected} has the same value as ${k}`);
      bindings.set(expected, actual);
    }
    return;
  }
  if (expected && typeof expected === "object" && !Array.isArray(expected)) {
    const exp = expected as Record<string, unknown>;
    if ("$offset" in exp) {
      const base = bindings.get(exp.$offset as string) as number;
      if (actual !== base + (exp.ms as number)) errors.push(`${path}: expected ${exp.$offset} + ${exp.ms}, got ${String(actual)}`);
      return;
    }
    for (const [k, val] of Object.entries(exp)) {
      if (k === "absent") {
        for (const p of val as string[]) {
          const found = p.split(".").reduce<any>((n, key) => (n == null ? undefined : n[key]), actual);
          if (found !== undefined) errors.push(`${path}.${p}: expected absent, got ${JSON.stringify(found)}`);
        }
        continue;
      }
      match((actual as Record<string, unknown> | undefined)?.[k], val, bindings, `${path}.${k}`, errors);
    }
    return;
  }
  if (JSON.stringify(actual) !== JSON.stringify(expected)) errors.push(`${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const vectors: Vector[] = readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")));

describe("conformance vectors", () => {
  it.each(vectors.map((v) => [v.name, v] as const))("%s", async (_name, v) => {
    const { events, queued, requests } = await run(v);
    const errors: string[] = [];
    const bindings = new Map<string, unknown>([["$app_key", APP_KEY]]);
    for (const e of events) expect(conforms(e), `${e.event_name} conforms`).toEqual([]);
    if (v.expect.events) {
      if (events.length !== v.expect.events.length) errors.push(`expected ${v.expect.events.length} events, got ${events.length}: ${events.map((e) => e.event_name).join(", ")}`);
      v.expect.events.forEach((exp, i) => match(events[i], exp, bindings, `events[${i}]`, errors));
    }
    if (v.expect.requests) {
      if (requests.length !== v.expect.requests.length) errors.push(`expected ${v.expect.requests.length} requests, got ${requests.length}`);
      v.expect.requests.forEach((exp, i) => {
        const req = requests[i];
        const { event_count, path, ...rest } = exp as { event_count?: number; path?: string };
        if (event_count !== undefined && req?.body.events.length !== event_count) errors.push(`requests[${i}].event_count: expected ${event_count}, got ${req?.body.events.length}`);
        if (path !== undefined && req && new URL(req.url).pathname !== path) errors.push(`requests[${i}].path: expected ${path}`);
        match(req, rest, bindings, `requests[${i}]`, errors);
      });
    }
    if (v.expect.queued_after !== undefined && queued.length !== v.expect.queued_after) errors.push(`expected ${v.expect.queued_after} queued events, got ${queued.length}`);
    expect(errors, v.description).toEqual([]);
  });
});
