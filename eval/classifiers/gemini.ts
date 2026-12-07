// Minimal Gemini REST client that mirrors how the Lens calls the model:
//  - one request per item, 3 s client timeout per call
//  - timeout = failure (no retry; the caller falls back to the deterministic layer)
//  - HTTP 429 / 5xx: back off once (honouring the server's retry hint, max 60 s), then retry ONCE
//    on the fallback model
//  - a hard budget on the number of network calls, an optional requests-per-minute pacer, and a
//    stop switch when a per-day quota is exhausted (no point burning the rest as fallbacks)
// The API key is sent in the x-goog-api-key header (not the URL) and is never logged.

export const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

export interface Usage {
  prompt: number;
  output: number;
  thoughts: number;
}

export interface CallRecord {
  tag: string;
  model: string;
  attempt: number;
  status: "ok" | "timeout" | "http_error" | "network_error" | "bad_response";
  http?: number;
  latency_ms: number;
  usage?: Usage;
  error?: string;
  /** Quota ids from a 429's QuotaFailure details, e.g. "GenerateRequestsPerMinute...-FreeTier=15". */
  quota?: string[];
  retry_delay_ms?: number;
}

export type GenerateOutcome =
  | { ok: true; text: string; model: string; latency_ms: number; attempts: number; usage: Usage }
  | { ok: false; failure: string; model: string; latency_ms: number; attempts: number };

export class CallBudget {
  used = 0;
  constructor(readonly max: number) {}
  take(): boolean {
    if (this.used >= this.max) return false;
    this.used++;
    return true;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Shared across clients: spaces request starts and remembers a per-day quota hit. */
export class Pacer {
  private next = 0;
  dailyQuotaHit: string | null = null;
  constructor(readonly rpm: number | null) {}
  async acquire(): Promise<void> {
    if (!this.rpm) return;
    const now = Date.now();
    const slot = Math.max(now, this.next);
    this.next = slot + Math.ceil(60000 / this.rpm);
    if (slot > now) await sleep(slot - now);
  }
  /** Push everyone back (after a per-minute 429). */
  pauseUntil(t: number): void {
    this.next = Math.max(this.next, t);
  }
}

export interface GeminiOptions {
  apiKey: string;
  primary: string;
  fallback: string;
  timeoutMs: number;
  budget: CallBudget;
  pacer?: Pacer;
  onCall?: (rec: CallRecord) => void;
  /** Per-model request tweaks (e.g. Gemini 3.x rejects thinkingConfig.thinkingBudget). */
  adaptBody?: (model: string, body: unknown) => unknown;
}

const MAX_BACKOFF_MS = 60000;

export class GeminiClient {
  constructor(private readonly opts: GeminiOptions) {}

  private scrub(s: string): string {
    return this.opts.apiKey ? s.split(this.opts.apiKey).join("[key]") : s;
  }

  private async once(model: string, body: unknown, tag: string, attempt: number) {
    await this.opts.pacer?.acquire();
    const started = performance.now();
    const rec: CallRecord = { tag, model, attempt, status: "ok", latency_ms: 0 };
    try {
      const res = await fetch(`${GEMINI_BASE}/${model}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": this.opts.apiKey },
        body: JSON.stringify(this.opts.adaptBody ? this.opts.adaptBody(model, body) : body),
        signal: AbortSignal.timeout(this.opts.timeoutMs),
      });
      const text = await res.text();
      rec.latency_ms = Math.round(performance.now() - started);
      rec.http = res.status;
      if (!res.ok) {
        rec.status = "http_error";
        try {
          const err = JSON.parse(text) as {
            error?: { message?: string; details?: { retryDelay?: string; violations?: { quotaId?: string; quotaValue?: string }[] }[] };
          };
          rec.error = this.scrub(String(err.error?.message ?? "").slice(0, 200));
          const delay = err.error?.details?.find((d) => d.retryDelay)?.retryDelay;
          if (delay) rec.retry_delay_ms = Math.round(parseFloat(delay) * 1000);
          const quota = err.error?.details?.flatMap((d) => d.violations ?? []).map((v) => `${v.quotaId}${v.quotaValue ? `=${v.quotaValue}` : ""}`);
          if (quota?.length) rec.quota = quota;
        } catch {
          rec.error = this.scrub(text.slice(0, 200));
        }
        return { rec };
      }
      const json = JSON.parse(text) as {
        candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
        promptFeedback?: { blockReason?: string };
      };
      rec.usage = {
        prompt: json.usageMetadata?.promptTokenCount ?? 0,
        output: json.usageMetadata?.candidatesTokenCount ?? 0,
        thoughts: json.usageMetadata?.thoughtsTokenCount ?? 0,
      };
      const out = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
      if (!out) {
        rec.status = "bad_response";
        rec.error = `empty (${json.promptFeedback?.blockReason ?? json.candidates?.[0]?.finishReason ?? "no candidates"})`;
        return { rec };
      }
      return { rec, text: out };
    } catch (e) {
      rec.latency_ms = Math.round(performance.now() - started);
      const name = (e as Error).name;
      if (name === "TimeoutError" || name === "AbortError") rec.status = "timeout";
      else {
        rec.status = "network_error";
        rec.error = this.scrub(String((e as Error).message).slice(0, 200));
      }
      return { rec };
    }
  }

  async generate(body: unknown, tag: string): Promise<GenerateOutcome> {
    const models = [this.opts.primary, this.opts.fallback];
    const pacer = this.opts.pacer;
    let totalLatency = 0;
    let lastFailure = "unknown";
    let attemptsMade = 0;
    let lastModel = models[0];
    for (let attempt = 1; attempt <= 2; attempt++) {
      const model = models[attempt - 1];
      if (pacer?.dailyQuotaHit) return { ok: false, failure: "daily_quota", model: lastModel, latency_ms: totalLatency, attempts: attemptsMade };
      if (!this.opts.budget.take()) {
        return { ok: false, failure: attempt === 1 ? "budget_exhausted" : `${lastFailure}+budget_exhausted`, model: lastModel, latency_ms: totalLatency, attempts: attemptsMade };
      }
      attemptsMade = attempt;
      lastModel = model;
      const { rec, text } = await this.once(model, body, tag, attempt);
      this.opts.onCall?.(rec);
      totalLatency += rec.latency_ms;
      if (rec.status === "ok" && text !== undefined) {
        return { ok: true, text, model, latency_ms: totalLatency, attempts: attempt, usage: rec.usage! };
      }
      lastFailure = rec.status === "http_error" ? `http_${rec.http}` : rec.status;
      if (rec.http === 429 && rec.quota?.some((q) => /PerDay/i.test(q))) {
        if (pacer) pacer.dailyQuotaHit = rec.quota.join(",");
        return { ok: false, failure: "daily_quota", model, latency_ms: totalLatency, attempts: attempt };
      }
      const retryable = rec.status === "http_error" && (rec.http === 429 || (rec.http ?? 0) >= 500);
      if (!retryable || attempt === 2) break;
      // Back off (server hint, capped), then one retry on the fallback model.
      const wait = Math.min(Math.max(rec.retry_delay_ms ?? 1000, 500), MAX_BACKOFF_MS) + Math.random() * 500;
      pacer?.pauseUntil(Date.now() + wait);
      await sleep(wait);
    }
    return { ok: false, failure: attemptsMade === 2 ? `retry:${lastFailure}` : lastFailure, model: lastModel, latency_ms: totalLatency, attempts: attemptsMade };
  }
}
