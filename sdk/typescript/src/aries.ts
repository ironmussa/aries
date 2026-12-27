import type {
  AdImpressionProperties,
  AdOfferProperties,
  AdRewardProperties,
  AriesEvent,
  AttemptEndProperties,
  Context,
  CoreEventName,
  CurrencyChangeProperties,
  CustomEventName,
  CustomProperties,
  EnvelopeApp,
  EnvelopeDevice,
  EnvelopeIdentity,
  EnvelopePrivacy,
  EnvelopeState,
  EventPropertiesMap,
  ExperimentExposureProperties,
  InstallAttributionProperties,
  ItemChangeProperties,
  MilestoneProperties,
  OfferShownProperties,
  OnboardingStepProperties,
  PurchaseProperties,
  TechLoadProperties,
  TechPerformanceProperties,
} from "./generated/schema-types.js";
import { defaultLifecycle, type Lifecycle, type LifecycleState } from "./lifecycle.js";
import { defaultQueue, type EventQueue } from "./queue.js";
import { CachedStore, defaultStore, storageNamespace, type KeyValueStore } from "./storage.js";
import { byteLength, Transport, type FetchLike, type RejectedEvent } from "./transport.js";
import { uuidv7 } from "./uuid.js";

export const SDK_NAME = "aries-js";
export const SDK_VERSION = "0.2.0";
export const SPEC_VERSION = "0.1";
export const DEFAULT_SESSION_TIMEOUT_MS = 30 * 60 * 1000;
export const MAX_EVENT_BYTES = 16 * 1024;
/** Events a producer may send without analytics consent. */
export const CONSENT_EXEMPT_EVENTS: readonly string[] = ["session_start", "session_pause", "session_end", "purchase"];

export type Consent = EnvelopePrivacy["consent"];
export type Audience = EnvelopePrivacy["audience"];
export type SpendTier = NonNullable<EnvelopeState["spend_tier"]>;

export interface AriesConfig {
  /** Collector base URL, such as https://collector.example.com */
  endpoint: string;
  /** Public app key registered on the collector. */
  appKey: string;
  app: Omit<EnvelopeApp, "sdk">;
  /** Detected from the runtime when omitted. */
  device?: Omit<EnvelopeDevice, "ad_id">;
  audience: Audience;
  /** Defaults to no consent: only consent-exempt events are sent until setConsent() is called. */
  consent?: Consent;
  /** Enables run tracking for games with prestige. */
  prestige?: { initialRunNumber?: number };
  /** Default 30 minutes. A different value is declared on every session_start. */
  sessionTimeoutMs?: number;
  /** Periodic delivery interval. 0 disables the timer. Default 15 s. */
  flushIntervalMs?: number;
  /** Deliver as soon as this many events are queued. Default 50. */
  flushAtEvents?: number;
  /** Logs collector rejections and SDK warnings to the console. */
  debug?: boolean;
  /** Development-only validation, such as `devValidator` from "@aries/sdk/dev". */
  validator?: (event: AriesEvent) => string[];
  /** Overrides, mainly for the Capacitor bridge and for tests. */
  store?: KeyValueStore;
  queue?: EventQueue;
  lifecycle?: Lifecycle;
  fetch?: FetchLike;
  sendBeacon?: (url: string, data: Blob) => boolean;
  getAttestation?: () => Promise<string | null>;
  now?: () => number;
  random?: () => number;
  logger?: Pick<Console, "warn">;
}

interface SessionRecord {
  id: string;
  startedAt: number;
  lastActivity: number;
  foregroundMs: number;
  foregroundSince: number | null;
  hiddenAt: number | null;
}

interface AttemptRecord {
  id: string;
  startedAt: number;
  sessionId: string;
}

interface RunRecord {
  id: string;
  number: number;
}

interface Overrides {
  client_ts?: number;
  identity?: Partial<EnvelopeIdentity>;
}

const KEYS = ["install_id", "seq", "session", "attempt", "run", "spend_usd", "attribution"] as const;

/** Persisted install attribution bookkeeping: what was sent, and what waits for consent. */
interface AttributionRecord {
  sent: string[];
  pending: InstallAttributionProperties[];
}

/** Fields of install_attribution that need ad consent and a general audience. */
const RAW_ATTRIBUTION_FIELDS = ["referrer", "click_id"] as const;

function attributionKey(props: InstallAttributionProperties): string {
  return `${props.source}\u0000${props.provider ?? ""}`;
}

type Props<N extends CoreEventName> = Omit<EventPropertiesMap[N], never>;

/** The Aries producer. Create it with `await Aries.init(config)`. */
export class Aries {
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly timeoutMs: number;
  private readonly logger: Pick<Console, "warn">;
  private readonly transport: Transport;
  private readonly unsent = new Map<number, AriesEvent>();
  private readonly seenExperiments = new Set<string>();
  private pending: Promise<void> = Promise.resolve();
  private unsubscribe: () => void = () => undefined;
  private timer: ReturnType<typeof setInterval> | undefined;

  private installId = "";
  private seq = 0;
  private session!: SessionRecord;
  private attempt: AttemptRecord | null = null;
  private run: RunRecord | null = null;
  private spendUsd = 0;
  private consent: Consent;
  private userId: string | null = null;
  private adId: string | null = null;
  private entitlements: string[] | null = null;
  private playerLevel: number | null = null;
  private readonly device: Omit<EnvelopeDevice, "ad_id">;

  private constructor(
    private readonly config: AriesConfig,
    private readonly store: CachedStore,
    private readonly queue: EventQueue,
    private readonly lifecycle: Lifecycle,
  ) {
    this.now = config.now ?? Date.now;
    this.random = config.random ?? Math.random;
    this.timeoutMs = config.sessionTimeoutMs ?? DEFAULT_SESSION_TIMEOUT_MS;
    this.logger = config.logger ?? console;
    this.consent = config.consent ?? { analytics: false, ads: false };
    this.device = config.device ?? detectDevice();
    this.transport = new Transport(queue, {
      endpoint: config.endpoint,
      appKey: config.appKey,
      fetch: config.fetch,
      sendBeacon: config.sendBeacon,
      getAttestation: config.getAttestation,
      now: this.now,
      random: this.random,
      onRejected: (rejected) => this.reportRejected(rejected),
      onSettled: (seqs) => seqs.forEach((s) => this.unsent.delete(s)),
    });
  }

  static async init(config: AriesConfig): Promise<Aries> {
    const namespace = config.store && config.queue ? "aries" : storageNamespace(config.app.app_id);
    const store = await CachedStore.load(config.store ?? defaultStore(namespace), KEYS);
    const queue = config.queue ?? (await defaultQueue(namespace));
    const aries = new Aries(config, store, queue, config.lifecycle ?? defaultLifecycle());
    await aries.start();
    return aries;
  }

  // --- Lifecycle -------------------------------------------------------------

  private async start(): Promise<void> {
    const now = this.now();
    let firstOpen = false;
    this.installId = this.store.get("install_id") ?? "";
    if (!this.installId) {
      this.installId = uuidv7(now, this.randomBytes);
      this.store.set("install_id", this.installId);
      firstOpen = true;
    }
    // The queue holds the newest events, so it guards against a sequence number that
    // was used but not yet persisted when the app was killed.
    this.seq = Math.max(Number(this.store.get("seq") ?? 0), await this.queue.maxSeq());
    this.spendUsd = Number(this.store.get("spend_usd") ?? 0);
    if (this.config.prestige) {
      this.run = this.store.getJson<RunRecord>("run") ?? {
        id: uuidv7(now, this.randomBytes),
        number: this.config.prestige.initialRunNumber ?? 1,
      };
      this.store.setJson("run", this.run);
    }

    const previous = this.store.getJson<SessionRecord>("session");
    const openAttempt = this.store.getJson<AttemptRecord>("attempt");
    if (openAttempt && previous) {
      // The game restarted, so the attempt cannot continue.
      this.emit("attempt_end", { result: "interrupted", duration_ms: Math.max(0, previous.lastActivity - openAttempt.startedAt) }, {
        client_ts: previous.lastActivity,
        identity: { session_id: openAttempt.sessionId, attempt_id: openAttempt.id },
      });
    }
    this.attempt = null;
    this.store.remove("attempt");

    if (previous && now - previous.lastActivity <= this.timeoutMs) {
      this.session = { ...previous, foregroundSince: now, hiddenAt: null, lastActivity: now };
      this.saveSession();
    } else {
      if (previous) {
        const duration = previous.foregroundMs + (previous.foregroundSince !== null ? previous.lastActivity - previous.foregroundSince : 0);
        this.emit("session_end", { duration_ms: Math.max(0, duration), recovered: true }, {
          client_ts: previous.lastActivity,
          identity: { session_id: previous.id },
        });
      }
      this.beginSession(firstOpen);
    }

    this.sendPendingAttribution();

    this.unsubscribe = this.lifecycle.subscribe((state) => this.onLifecycle(state));
    const interval = this.config.flushIntervalMs ?? 15000;
    if (interval > 0) this.timer = setInterval(() => void this.flush(), interval);
  }

  private beginSession(firstOpen: boolean): void {
    const now = this.now();
    this.session = { id: uuidv7(now, this.randomBytes), startedAt: now, lastActivity: now, foregroundMs: 0, foregroundSince: now, hiddenAt: null };
    this.seenExperiments.clear();
    this.saveSession();
    const props: Props<"session_start"> = { first_open: firstOpen };
    if (this.timeoutMs !== DEFAULT_SESSION_TIMEOUT_MS) props.inactivity_timeout_s = Math.round(this.timeoutMs / 1000);
    this.emit("session_start", props);
  }

  private onLifecycle(state: LifecycleState): void {
    const now = this.now();
    const s = this.session;
    if (state === "background") {
      // visibilitychange and pagehide can both report one move to the background.
      const wasForeground = s.foregroundSince !== null;
      if (s.foregroundSince !== null) s.foregroundMs += now - s.foregroundSince;
      s.foregroundSince = null;
      s.hiddenAt = now;
      s.lastActivity = now;
      this.saveSession();
      const older = [...this.unsent.values()];
      const pause = wasForeground ? this.emit("session_pause", { duration_ms: Math.max(0, s.foregroundMs) }) : null;
      // The beacon's size is limited and the player may never come back: the pause goes first, with
      // its session's start, without which the metrics layer cannot use it.
      const isStart = (e: AriesEvent) => e.event_name === "session_start" && e.identity.session_id === s.id;
      this.transport.beacon(pause ? [pause, ...older.filter(isStart), ...older.filter((e) => !isStart(e))] : older);
      return;
    }
    if (s.hiddenAt !== null && now - s.hiddenAt > this.timeoutMs) {
      this.emit("session_end", { duration_ms: s.foregroundMs }, { client_ts: s.hiddenAt });
      this.beginSession(false);
    } else {
      s.foregroundSince = now;
      s.hiddenAt = null;
      s.lastActivity = now;
      this.saveSession();
    }
    void this.flush();
  }

  private saveSession(): void {
    this.store.setJson("session", this.session);
  }

  /** Sends queued events now. Resolves when this delivery attempt finishes. */
  async flush(): Promise<void> {
    await this.pending;
    await this.transport.flush();
  }

  /** Stops timers and listeners. Queued events stay persisted. */
  async shutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.unsubscribe();
    await this.pending;
  }

  // --- Player state ------------------------------------------------------------

  setConsent(consent: Consent): void {
    this.consent = { ...consent };
    this.sendPendingAttribution();
  }
  setUserId(userId: string | null): void {
    this.userId = userId;
  }
  /** Only sent when ad consent is granted and the audience is general. */
  setAdId(adId: string | null): void {
    this.adId = adId;
  }
  setEntitlements(entitlements: string[]): void {
    this.entitlements = [...new Set(entitlements)];
  }
  setPlayerLevel(level: number): void {
    this.playerLevel = level;
  }
  /** Aligns the run counter with the game's own prestige count (for existing players). */
  setRunNumber(runNumber: number): void {
    if (!this.run) throw new Error("Run tracking is disabled: pass `prestige` in the config");
    this.run = { ...this.run, number: runNumber };
    this.store.setJson("run", this.run);
  }

  get spendTier(): SpendTier {
    return spendTier(this.spendUsd);
  }

  // --- Core events -----------------------------------------------------------------

  /** Starts an attempt and returns its id. An attempt still open is closed with `quit`. */
  attemptStart(context?: Context): string {
    if (this.attempt) {
      this.warn("attemptStart called while an attempt is open; closing it with result 'quit'");
      this.attemptEnd({ result: "quit", duration_ms: this.now() - this.attempt.startedAt });
    }
    const now = this.now();
    this.attempt = { id: uuidv7(now, this.randomBytes), startedAt: now, sessionId: this.session.id };
    this.store.setJson("attempt", this.attempt);
    this.emit("attempt_start", context ? { context } : {});
    return this.attempt.id;
  }

  /** Ends the open attempt. `duration_ms` defaults to the time since attemptStart. */
  attemptEnd(props: Omit<AttemptEndProperties, "duration_ms"> & { duration_ms?: number }): void {
    if (!this.attempt) {
      this.warn("attemptEnd called without an open attempt; ignored");
      return;
    }
    const duration = props.duration_ms ?? this.now() - this.attempt.startedAt;
    this.emit("attempt_end", { ...props, duration_ms: duration });
    this.attempt = null;
    this.store.remove("attempt");
  }

  currencyChange(props: CurrencyChangeProperties): void {
    this.emit("currency_change", props);
  }
  itemChange(props: ItemChangeProperties): void {
    this.emit("item_change", props);
  }
  adOffer(props: AdOfferProperties): void {
    this.emit("ad_offer", props);
  }
  adImpression(props: AdImpressionProperties): void {
    this.emit("ad_impression", props);
  }
  adReward(props: AdRewardProperties): void {
    this.emit("ad_reward", props);
  }
  offerShown(props: OfferShownProperties): void {
    this.emit("offer_shown", props);
  }

  /**
   * Records a purchase. Validated purchases update the spend tier: USD prices count
   * directly; for other currencies pass `usdValue` (an approximate USD amount).
   */
  purchase(props: PurchaseProperties, options: { usdValue?: number } = {}): void {
    if (props.validation !== "none") {
      const usd = props.currency === "USD" ? props.price_micros / 1e6 : options.usdValue;
      if (usd === undefined) {
        this.warn(`purchase in ${props.currency} without usdValue: spend tier not updated`);
      } else {
        this.spendUsd += usd;
        this.store.set("spend_usd", String(this.spendUsd));
      }
    }
    this.emit("purchase", props);
  }

  /** Emitted once per session for each experiment and variant. */
  experimentExposure(props: ExperimentExposureProperties): void {
    const key = `${props.experiment_id}\u0000${props.variant_id}`;
    if (this.seenExperiments.has(key)) return;
    this.seenExperiments.add(key);
    this.emit("experiment_exposure", props);
  }

  /** Records permanent progress. A `prestige` milestone also starts a new run. */
  milestone(props: MilestoneProperties): void {
    this.emit("milestone", props);
    if (props.milestone_type === "prestige" && this.run) {
      this.run = { id: uuidv7(this.now(), this.randomBytes), number: this.run.number + 1 };
      this.store.setJson("run", this.run);
    }
  }

  onboardingStep(props: OnboardingStepProperties): void {
    this.emit("onboarding_step", props);
  }
  techLoad(props: TechLoadProperties): void {
    this.emit("tech.load", props);
  }
  techPerformance(props: TechPerformanceProperties): void {
    this.emit("tech.performance", props);
  }

  /**
   * Reports where this install came from, as one provider says (the Play Install Referrer,
   * an MMP's conversion data, or an explicit organic signal). Call it whenever the data is
   * available, on every launch if that is simpler: the event is sent at most once per
   * `source` and `provider` for an install. Without analytics consent it is kept and sent
   * once consent is granted. `referrer` and `click_id` are sent only with ad consent and a
   * `general` audience, judged when the event is sent.
   */
  installAttribution(props: InstallAttributionProperties): void {
    const record = this.attributionRecord();
    const key = attributionKey(props);
    if (record.sent.includes(key) || record.pending.some((p) => attributionKey(p) === key)) return;
    // Drop keys left undefined (convenient when mapping a provider's optional fields).
    record.pending.push(Object.fromEntries(Object.entries(props).filter(([, v]) => v !== undefined)) as InstallAttributionProperties);
    this.store.setJson("attribution", record);
    this.sendPendingAttribution();
  }

  private attributionRecord(): AttributionRecord {
    const r = this.store.getJson<AttributionRecord>("attribution");
    return { sent: r?.sent ?? [], pending: r?.pending ?? [] };
  }

  private sendPendingAttribution(): void {
    if (!this.consent.analytics || !this.session) return;
    const record = this.attributionRecord();
    if (!record.pending.length) return;
    const rawAllowed = this.consent.ads && this.config.audience === "general";
    for (const pending of record.pending) {
      const props: InstallAttributionProperties = { ...pending };
      if (!rawAllowed) for (const f of RAW_ATTRIBUTION_FIELDS) delete props[f];
      // An event dropped as invalid or oversized is not retried: retrying would never succeed.
      this.emit("install_attribution", props);
      record.sent.push(attributionKey(pending));
    }
    record.pending = [];
    this.store.setJson("attribution", record);
  }

  /** Records a game-defined event named `custom.<name>`. */
  track(name: CustomEventName, props: CustomProperties = {}): void {
    if (!/^custom\.[a-z][a-z0-9_]{0,63}$/.test(name)) {
      this.warn(`invalid custom event name "${name}"; ignored`);
      return;
    }
    this.emit(name, props);
  }

  // --- Envelope ----------------------------------------------------------------

  /** Builds, checks and queues one event. Returns it, or null when not sent. */
  private emit(name: string, properties: Record<string, unknown>, overrides: Overrides = {}): AriesEvent | null {
    if (!this.consent.analytics && !CONSENT_EXEMPT_EVENTS.includes(name)) return null;
    const now = this.now();
    const event = this.envelope(name, properties, overrides, now);

    if (byteLength(JSON.stringify(event)) > MAX_EVENT_BYTES) {
      this.warn(`event ${name} is larger than ${MAX_EVENT_BYTES} bytes; dropped`);
      return null;
    }
    if (this.config.validator) {
      const errors = this.config.validator(event);
      if (errors.length) this.logger.warn(`[aries] ${name} does not conform to the spec:\n  ${errors.join("\n  ")}`);
    }

    this.seq = event.seq;
    this.store.set("seq", String(this.seq));
    if (!overrides.client_ts) {
      this.session.lastActivity = now;
      this.saveSession();
    }
    this.unsent.set(event.seq, event);
    this.pending = this.pending.then(() => this.queue.add(event)).catch(() => undefined);
    const threshold = this.config.flushAtEvents ?? 50;
    if (this.unsent.size >= threshold) void this.flush();
    return event;
  }

  private envelope(name: string, properties: Record<string, unknown>, overrides: Overrides, now: number): AriesEvent {
    const identity: EnvelopeIdentity = { install_id: this.installId, session_id: this.session?.id ?? "" };
    if (this.userId) identity.user_id = this.userId;
    if (this.run) identity.run_id = this.run.id;
    if (this.attempt) identity.attempt_id = this.attempt.id;
    Object.assign(identity, overrides.identity);

    const device: EnvelopeDevice = { ...this.device };
    if (this.adId && this.consent.ads && this.config.audience === "general") device.ad_id = this.adId;

    const state: EnvelopeState = { spend_tier: spendTier(this.spendUsd) };
    if (this.entitlements) state.entitlements = [...this.entitlements];
    if (this.playerLevel !== null) state.player_level = this.playerLevel;
    if (this.run) state.run_number = this.run.number;

    return {
      spec_version: SPEC_VERSION,
      event_id: uuidv7(now, this.randomBytes),
      event_name: name,
      seq: this.seq + 1,
      time: { client_ts: overrides.client_ts ?? now },
      identity,
      app: { ...this.config.app, sdk: { name: SDK_NAME, version: SDK_VERSION } },
      device,
      privacy: { audience: this.config.audience, consent: { ...this.consent } },
      state,
      properties,
    } as AriesEvent;
  }

  private readonly randomBytes = (bytes: Uint8Array): Uint8Array => {
    if (!this.config.random) {
      const c = (globalThis as { crypto?: Crypto }).crypto;
      if (c?.getRandomValues) return c.getRandomValues(bytes);
    }
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(this.random() * 256);
    return bytes;
  };

  private reportRejected(rejected: RejectedEvent[]): void {
    if (!this.config.debug) return;
    for (const r of rejected) this.logger.warn(`[aries] collector rejected ${r.event_id}: ${r.reason}${r.detail ? ` (${r.detail})` : ""}`);
  }

  private warn(message: string): void {
    if (this.config.debug) this.logger.warn(`[aries] ${message}`);
  }
}

export function spendTier(usd: number): SpendTier {
  if (usd <= 0) return "none";
  if (usd < 5) return "low";
  if (usd < 50) return "mid";
  if (usd < 500) return "high";
  return "top";
}

/** Best-effort device descriptor from the runtime. */
export function detectDevice(): Omit<EnvelopeDevice, "ad_id"> {
  const g = globalThis as {
    navigator?: Navigator;
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
  };
  const ua = g.navigator?.userAgent ?? "";
  const locale = g.navigator?.language;
  const cap = g.Capacitor;
  const native = cap?.isNativePlatform?.() === true;
  const capPlatform = cap?.getPlatform?.();
  let platform: EnvelopeDevice["platform"] = "web";
  if (capPlatform === "android" || /Android/i.test(ua)) platform = "android";
  else if (capPlatform === "ios" || /iPhone|iPad|iPod/i.test(ua)) platform = "ios";
  const device: Omit<EnvelopeDevice, "ad_id"> = { platform, runtime: native ? "webview" : "browser", ...deviceFromUserAgent(ua) };
  if (locale && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(locale)) device.locale = locale;
  return device;
}

/** The "; model Build/..." part after "Android 14", up to ";", " Build/" or the comment's closing ")". */
function androidModel(rest: string): string | undefined {
  if (!rest.startsWith(";")) return undefined;
  let depth = 0;
  let end = 1;
  for (; end < rest.length; end++) {
    const c = rest[end];
    if (c === "(") depth++;
    else if (c === ")" && depth-- === 0) break;
    else if (c === ";" && depth === 0) break;
  }
  return rest.slice(1, end).split(" Build/")[0]!.trim() || undefined;
}

/**
 * OS version and model from a user agent. Android WebViews keep the full user agent
 * ("Linux; Android 14; SM-A556E Build/...; wv"); Chrome's reduced one ("Android 10; K")
 * gives no model. iOS reports only the device family.
 */
export function deviceFromUserAgent(ua: string): Pick<EnvelopeDevice, "os_version" | "model"> {
  const out: Pick<EnvelopeDevice, "os_version" | "model"> = {};
  const android = /Android (\d+(?:\.\d+)*)/.exec(ua);
  if (android) {
    out.os_version = android[1]!;
    const model = androidModel(ua.slice(android.index + android[0].length));
    if (model && model !== "K" && model !== "wv" && !/^[a-z]{2}[-_][A-Za-z]{2}$/.test(model)) out.model = model.slice(0, 128);
    return out;
  }
  const ios = /(iPhone|iPad|iPod)(?:;.*?)? OS (\d+(?:_\d+)*)/.exec(ua);
  if (ios) {
    out.os_version = ios[2]!.replace(/_/g, ".");
    out.model = ios[1]!;
  }
  return out;
}
