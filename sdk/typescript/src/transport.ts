import type { AriesEvent } from "./generated/schema-types.js";
import type { EventQueue } from "./queue.js";

/** Limits from the ingestion protocol. */
export const MAX_BATCH_EVENTS = 500;
export const MAX_BATCH_BYTES = 1024 * 1024;
/** Browsers cap the total size of pending beacon payloads at 64 KB; keep a margin. */
export const MAX_BEACON_BYTES = 60 * 1024;
export const UNAUTHORIZED_PAUSE_MS = 60 * 60 * 1000;
const BACKOFF_BASE_MS = 1000;
const BACKOFF_MAX_MS = 5 * 60 * 1000;

export interface RejectedEvent {
  event_id: string;
  reason: string;
  detail?: string;
}

export interface BatchResult {
  accepted: number;
  duplicates: number;
  rejected: RejectedEvent[];
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: BodyInit }) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}>;

export interface TransportOptions {
  /** Collector base URL, for example https://collector.example.com */
  endpoint: string;
  appKey: string;
  fetch?: FetchLike;
  sendBeacon?: (url: string, data: Blob) => boolean;
  getAttestation?: () => Promise<string | null>;
  now?: () => number;
  random?: () => number;
  /** Use gzip when the runtime supports CompressionStream. Default true. */
  compress?: boolean;
  /** Called with rejection reasons reported by the collector. */
  onRejected?: (rejected: RejectedEvent[]) => void;
  /** Called with the `seq` of events removed from the queue after a response. */
  onSettled?: (seqs: number[]) => void;
}

type Outcome =
  | { kind: "ok"; result: BatchResult }
  | { kind: "too_large" }
  | { kind: "bad_request" }
  | { kind: "unauthorized" }
  | { kind: "retry"; retryAfterMs: number };

export interface FlushSummary {
  sent: number;
  dropped: number;
  stoppedBy?: "retry" | "unauthorized" | "paused" | "in_flight";
}

/** Delivers queued events with the retry rules of the ingestion protocol. */
export class Transport {
  private inFlight = false;
  private failures = 0;
  private nextAttemptAt = 0;
  private attestation: string | null = null;
  private readonly now: () => number;
  private readonly random: () => number;

  constructor(private readonly queue: EventQueue, private readonly opts: TransportOptions) {
    this.now = opts.now ?? Date.now;
    this.random = opts.random ?? Math.random;
  }

  /** Time before which no request is attempted (backoff or 401 pause). */
  get blockedUntil(): number {
    return this.nextAttemptAt;
  }

  async flush(): Promise<FlushSummary> {
    const summary: FlushSummary = { sent: 0, dropped: 0 };
    if (this.inFlight) return { ...summary, stoppedBy: "in_flight" };
    if (this.now() < this.nextAttemptAt) return { ...summary, stoppedBy: "paused" };
    this.inFlight = true;
    try {
      for (;;) {
        const events = await this.queue.peek(MAX_BATCH_EVENTS);
        if (events.length === 0) return summary;
        for (const batch of chunkBySize(events, MAX_BATCH_BYTES)) {
          const stop = await this.deliver(batch, summary);
          if (stop) return { ...summary, stoppedBy: stop };
        }
      }
    } finally {
      this.inFlight = false;
    }
  }

  /** Returns a reason to stop flushing, or undefined to continue. */
  private async deliver(batch: AriesEvent[], summary: FlushSummary): Promise<FlushSummary["stoppedBy"]> {
    const outcome = await this.post(batch);
    switch (outcome.kind) {
      case "ok":
        await this.settle(batch);
        this.failures = 0;
        summary.sent += batch.length;
        if (outcome.result.rejected.length) this.opts.onRejected?.(outcome.result.rejected);
        return undefined;
      case "too_large": {
        if (batch.length === 1) {
          await this.settle(batch);
          summary.dropped += 1;
          return undefined;
        }
        const mid = Math.ceil(batch.length / 2);
        return (await this.deliver(batch.slice(0, mid), summary)) ?? (await this.deliver(batch.slice(mid), summary));
      }
      case "bad_request":
        await this.settle(batch);
        summary.dropped += batch.length;
        return undefined;
      case "unauthorized":
        this.nextAttemptAt = this.now() + UNAUTHORIZED_PAUSE_MS;
        return "unauthorized";
      case "retry": {
        this.failures += 1;
        const cap = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (this.failures - 1));
        const backoff = cap / 2 + (this.random() * cap) / 2;
        this.nextAttemptAt = this.now() + Math.max(backoff, outcome.retryAfterMs);
        return "retry";
      }
    }
  }

  private async settle(batch: AriesEvent[]): Promise<void> {
    const seqs = batch.map((e) => e.seq);
    await this.queue.remove(seqs);
    this.opts.onSettled?.(seqs);
  }

  private async post(batch: AriesEvent[]): Promise<Outcome> {
    const fetchFn = this.opts.fetch ?? (globalThis.fetch as unknown as FetchLike | undefined);
    if (!fetchFn) return { kind: "retry", retryAfterMs: 0 };
    const json = JSON.stringify({ sent_at: this.now(), events: batch });
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Aries-App-Key": this.opts.appKey,
    };
    const token = await this.refreshAttestation();
    if (token) headers["X-Aries-Attestation"] = token;
    let body: BodyInit = json;
    if (this.opts.compress !== false) {
      const gz = await gzip(json);
      if (gz) {
        body = gz as BodyInit;
        headers["Content-Encoding"] = "gzip";
      }
    }
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await fetchFn(batchUrl(this.opts.endpoint), { method: "POST", headers, body });
    } catch {
      return { kind: "retry", retryAfterMs: 0 };
    }
    if (res.status === 200) {
      const parsed = (await res.json().catch(() => ({}))) as Partial<BatchResult>;
      return {
        kind: "ok",
        result: { accepted: parsed.accepted ?? 0, duplicates: parsed.duplicates ?? 0, rejected: parsed.rejected ?? [] },
      };
    }
    if (res.status === 413) return { kind: "too_large" };
    if (res.status === 400) return { kind: "bad_request" };
    if (res.status === 401) return { kind: "unauthorized" };
    return { kind: "retry", retryAfterMs: parseRetryAfter(res.headers.get("Retry-After"), this.now()) };
  }

  private async refreshAttestation(): Promise<string | null> {
    if (!this.opts.getAttestation) return null;
    try {
      this.attestation = await this.opts.getAttestation();
    } catch {
      // keep the previous token
    }
    return this.attestation;
  }

  /**
   * Last-chance delivery when the page is hidden. Beacons cannot carry custom headers
   * or compression, so the app key and attestation travel as query parameters and the
   * body is sent as text/plain to avoid a CORS preflight. Events stay queued: if they
   * arrived, the next regular flush reports them as duplicates.
   */
  beacon(events: readonly AriesEvent[]): boolean {
    const send = this.opts.sendBeacon ?? defaultSendBeacon();
    if (!send || events.length === 0) return false;
    const chosen: AriesEvent[] = [];
    let size = 40;
    for (const e of events) {
      const bytes = byteLength(JSON.stringify(e)) + 1;
      if (size + bytes > MAX_BEACON_BYTES || chosen.length >= MAX_BATCH_EVENTS) break;
      chosen.push(e);
      size += bytes;
    }
    if (chosen.length === 0) return false;
    const params = new URLSearchParams({ app_key: this.opts.appKey });
    if (this.attestation) params.set("attestation", this.attestation);
    const body = new Blob([JSON.stringify({ sent_at: this.now(), events: chosen })], { type: "text/plain;charset=UTF-8" });
    try {
      return send(`${batchUrl(this.opts.endpoint)}?${params}`, body);
    } catch {
      return false;
    }
  }
}

export function batchUrl(endpoint: string): string {
  return `${endpoint.replace(/\/+$/, "")}/v1/batch`;
}

export function byteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

/** Splits events into batches whose request body stays under maxBytes. */
export function chunkBySize(events: readonly AriesEvent[], maxBytes: number): AriesEvent[][] {
  const batches: AriesEvent[][] = [];
  let current: AriesEvent[] = [];
  let size = 64; // envelope of the batch body
  for (const e of events) {
    const bytes = byteLength(JSON.stringify(e)) + 1;
    if (current.length > 0 && size + bytes > maxBytes) {
      batches.push(current);
      current = [];
      size = 64;
    }
    current.push(e);
    size += bytes;
  }
  if (current.length) batches.push(current);
  return batches;
}

export function parseRetryAfter(value: string | null, nowMs: number): number {
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? 0 : Math.max(0, date - nowMs);
}

async function gzip(text: string): Promise<Uint8Array | null> {
  const CS = (globalThis as { CompressionStream?: typeof CompressionStream }).CompressionStream;
  if (!CS) return null;
  try {
    const stream = new Blob([text]).stream().pipeThrough(new CS("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

function defaultSendBeacon(): ((url: string, data: Blob) => boolean) | undefined {
  const nav = (globalThis as { navigator?: Navigator }).navigator;
  return nav?.sendBeacon ? nav.sendBeacon.bind(nav) : undefined;
}
