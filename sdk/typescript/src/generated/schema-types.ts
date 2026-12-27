// Generated from spec/v0.1/schema by scripts/generate.mjs. Do not edit.

export type Scalar = string | number | boolean;
/** Game-defined attributes of a core event: flat, at most 20 snake_case keys. */
export type Context = { [key: string]: Scalar };
export type AdFormat = "rewarded" | "interstitial" | "banner" | "native" | "app_open" | "other";

export type EnvelopeTime = {
  client_ts: number;
  /** Set by the receiver; any producer value is overwritten. */
  server_ts?: number | null;
};

export type EnvelopeIdentity = {
  install_id: string;
  session_id: string;
  user_id?: string;
  run_id?: string;
  attempt_id?: string;
};

export type EnvelopeApp = {
  app_id: string;
  app_version: string;
  build?: string;
  store: "google_play" | "apple_app_store" | "amazon" | "huawei" | "steam" | "web" | "other";
  store_detail?: string;
  sdk: {
    name: string;
    version: string;
  };
};

export type EnvelopeDevice = {
  platform: "android" | "ios" | "web" | "windows" | "macos" | "linux" | "console" | "other";
  platform_detail?: string;
  runtime: "native" | "webview" | "browser";
  os_version?: string;
  model?: string;
  locale?: string;
  ad_id?: string;
};

export type EnvelopePrivacy = {
  audience: "general" | "mixed" | "child";
  consent: {
    analytics: boolean;
    ads: boolean;
  };
};

export type EnvelopeGeo = {
  country?: string;
};

export type EnvelopeState = {
  entitlements?: Array<string>;
  player_level?: number;
  run_number?: number;
  spend_tier?: "none" | "low" | "mid" | "high" | "top";
};

/** Fields every Aries event carries. */
export interface Envelope<N extends string = string, P = Record<string, unknown>> {
  spec_version: string;
  event_id: string;
  event_name: N;
  seq: number;
  time: EnvelopeTime;
  identity: EnvelopeIdentity;
  app: EnvelopeApp;
  device: EnvelopeDevice;
  privacy: EnvelopePrivacy;
  geo?: EnvelopeGeo;
  state?: EnvelopeState;
  properties: P;
}

/** An ad is displayed. */
export type AdImpressionProperties = {
  format: AdFormat;
  format_detail?: string;
  placement: string;
  network: string;
  revenue?: number;
  revenue_currency?: string;
  revenue_precision?: "exact" | "estimated" | "publisher_defined" | "unknown";
  context?: Context;
};

/** The player is shown an opt-in prompt for an ad. */
export type AdOfferProperties = {
  placement: string;
  format: AdFormat;
  format_detail?: string;
  accepted: boolean;
  context?: Context;
};

/** A reward is granted for an ad. */
export type AdRewardProperties = {
  placement: string;
  verification: "server" | "client";
  context?: Context;
};

/** An attempt ends. */
export type AttemptEndProperties = {
  result: "win" | "fail" | "quit" | "timeout" | "interrupted" | "other";
  result_detail?: string;
  duration_ms: number;
  completion?: number;
  score?: number;
  rank?: number;
  rank_total?: number;
  context?: Context;
};

/** An attempt begins. */
export type AttemptStartProperties = {
  context?: Context;
};

/** A fungible balance changes. */
export type CurrencyChangeProperties = {
  currency_id: string;
  direction: "gain" | "spend";
  amount: number;
  balance_after: number;
  reason: string;
  transaction_id?: string;
  context?: Context;
};

/** The player is first exposed to an experiment variant in this session. */
export type ExperimentExposureProperties = {
  experiment_id: string;
  variant_id: string;
  source: string;
  context?: Context;
};

/** Where an install came from, as reported by one provider: the store's install referrer, an MMP or an explicit organic signal. Sent at most once per source and provider for an install. */
export type InstallAttributionProperties = {
  source: "play_referrer" | "mmp" | "organic" | "other";
  source_detail?: string;
  provider?: string;
  network?: string;
  campaign?: string;
  campaign_id?: string;
  adgroup?: string;
  adgroup_id?: string;
  creative?: string;
  creative_id?: string;
  medium?: string;
  touch_type?: "click" | "view" | "unknown";
  touch_ts?: number;
  install_begin_ts?: number;
  /** The provider's raw payload. Only with consent.ads true and audience general; receivers remove it otherwise. */
  referrer?: string;
  /** A click identifier such as gclid. Only with consent.ads true and audience general; receivers remove it otherwise. */
  click_id?: string;
  context?: Context;
};

/** A discrete item is gained or consumed. */
export type ItemChangeProperties = {
  item_id: string;
  item_type: string;
  direction: "gain" | "consume";
  quantity: number;
  reason: string;
  transaction_id?: string;
  context?: Context;
};

/** The player makes permanent progress. */
export type MilestoneProperties = {
  milestone_type: "player_level" | "content_unlock" | "chapter_complete" | "prestige" | "other";
  milestone_type_detail?: string;
  value: number | string;
  name?: string;
  context?: Context;
};

/** A paid offer is displayed. */
export type OfferShownProperties = {
  offer_id: string;
  product_ids: Array<string>;
  trigger: "player" | "system";
  context?: Context;
};

/** The player completes or skips a step of a first-time experience. */
export type OnboardingStepProperties = {
  funnel_id: string;
  step_index: number;
  step_name: string;
  status: "complete" | "skip";
  context?: Context;
};

/** A real-money purchase completes. */
export type PurchaseProperties = {
  product_id: string;
  product_type: "consumable" | "non_consumable" | "subscription";
  price_micros: number;
  currency: string;
  transaction_ref: string;
  validation: "server" | "local" | "none";
  context?: Context;
};

/** A session ends; duration counts foreground time only. */
export type SessionEndProperties = {
  duration_ms: number;
  recovered?: boolean;
  context?: Context;
};

/** The app goes to the background; duration is the session's foreground time so far. The session may continue. */
export type SessionPauseProperties = {
  duration_ms: number;
  context?: Context;
};

/** A new session begins. */
export type SessionStartProperties = {
  first_open: boolean;
  inactivity_timeout_s?: number;
  context?: Context;
};

/** Optional tech module: something finished loading. */
export type TechLoadProperties = {
  phase: string;
  duration_ms: number;
  context?: Context;
};

/** Optional tech module: frame-rate and memory summary for a sampling window. */
export type TechPerformanceProperties = {
  window_ms: number;
  fps_p50: number;
  fps_p5: number;
  memory_mb?: number;
  context?: Context;
};

/** Properties of a custom.* event: scalars, arrays of scalars or objects of scalars. */
export type CustomProperties = { [key: string]: Scalar | Scalar[] | { [key: string]: Scalar } };

/** Properties by event name for every core and module event. */
export interface EventPropertiesMap {
  "ad_impression": AdImpressionProperties;
  "ad_offer": AdOfferProperties;
  "ad_reward": AdRewardProperties;
  "attempt_end": AttemptEndProperties;
  "attempt_start": AttemptStartProperties;
  "currency_change": CurrencyChangeProperties;
  "experiment_exposure": ExperimentExposureProperties;
  "install_attribution": InstallAttributionProperties;
  "item_change": ItemChangeProperties;
  "milestone": MilestoneProperties;
  "offer_shown": OfferShownProperties;
  "onboarding_step": OnboardingStepProperties;
  "purchase": PurchaseProperties;
  "session_end": SessionEndProperties;
  "session_pause": SessionPauseProperties;
  "session_start": SessionStartProperties;
  "tech.load": TechLoadProperties;
  "tech.performance": TechPerformanceProperties;
}

export type CoreEventName = keyof EventPropertiesMap;
export type CustomEventName = `custom.${string}`;
export const CORE_EVENT_NAMES: readonly CoreEventName[] = ["ad_impression","ad_offer","ad_reward","attempt_end","attempt_start","currency_change","experiment_exposure","install_attribution","item_change","milestone","offer_shown","onboarding_step","purchase","session_end","session_pause","session_start","tech.load","tech.performance"];

/** Any Aries event. */
export type AriesEvent =
  | { [N in CoreEventName]: Envelope<N, EventPropertiesMap[N]> }[CoreEventName]
  | Envelope<CustomEventName, CustomProperties>;
