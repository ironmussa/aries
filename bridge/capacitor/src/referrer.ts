import type { InstallAttributionProperties } from "@aries/sdk";
import type { InstallReferrer } from "./definitions.js";

const LABEL_MAX = 256;
const REFERRER_MAX = 2048;
const CLICK_ID_MAX = 512;

const label = (v: string | null): string | undefined => (v && v.length <= LABEL_MAX ? v : undefined);
const seconds = (v: number | undefined): number | undefined => (Number.isFinite(v) && (v as number) > 0 ? Math.round((v as number) * 1000) : undefined);

/**
 * Meta's Play referrer for installs from its ads carries the campaign encrypted in utm_content:
 * a JSON object whose `source` has `data` and `nonce`. It is not a creative name; the collector
 * decrypts it from `referrer` with the app's key and fills campaign, ad set and ad.
 */
function isMetaPayload(v: string | null): boolean {
  if (!v || !v.trimStart().startsWith("{")) return false;
  try {
    const source = (JSON.parse(v) as { source?: { data?: unknown; nonce?: unknown } } | null)?.source;
    return typeof source?.data === "string" && typeof source?.nonce === "string";
  } catch {
    return false;
  }
}

/** The whole referrer, or only its utm_* parameters (which carry Meta's payload) when it is too long. */
function rawReferrer(referrer: string, q: URLSearchParams): string | undefined {
  if (referrer.length <= REFERRER_MAX) return referrer;
  const utm = new URLSearchParams([...q].filter(([k]) => k.startsWith("utm_"))).toString();
  return utm && utm.length <= REFERRER_MAX ? utm : undefined;
}

function clean(o: Record<string, unknown>): InstallAttributionProperties {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as InstallAttributionProperties;
}

/**
 * Translates a Play Install Referrer response into `install_attribution` properties, or null
 * when there is nothing to report. An empty referrer means unknown, never organic: only Play's
 * explicit `utm_medium=organic` is reported as organic. Mapping: spec/v0.1/core-events.md.
 */
export function playReferrerAttribution(r: InstallReferrer | null | undefined): InstallAttributionProperties | null {
  if (!r || r.available !== true) return null;
  const referrer = typeof r.referrer === "string" ? r.referrer.trim() : "";
  if (!referrer) return null;
  const q = new URLSearchParams(referrer);
  const installBegin = seconds(r.installTs);
  if (q.get("utm_medium") === "organic") {
    return clean({ source: "organic", network: label(q.get("utm_source")), medium: "organic", install_begin_ts: installBegin });
  }
  const clickTs = seconds(r.clickTs);
  const clickId = q.get("gclid");
  return clean({
    source: "play_referrer",
    network: label(q.get("utm_source")),
    medium: label(q.get("utm_medium")),
    campaign: label(q.get("utm_campaign")),
    adgroup: label(q.get("utm_term")),
    creative: isMetaPayload(q.get("utm_content")) ? undefined : label(q.get("utm_content")),
    touch_type: clickTs ? "click" : undefined,
    touch_ts: clickTs,
    install_begin_ts: installBegin,
    // Raw values: the SDK sends them only with ad consent and a general audience.
    referrer: rawReferrer(referrer, q),
    click_id: clickId && clickId.length <= CLICK_ID_MAX ? clickId : undefined,
  });
}
