// Runs every classifier over both test sets and writes results/<classifier>.json + results/summary.json.
//
//   npm run eval                 pilot (20 + 20 items), cost/time estimate, then the full run
//   npm run eval -- --pilot-only stop after the pilot
//   npm run eval -- --skip-ai    deterministic classifiers only (no network)
//   npm run eval -- --dev        use the dev split (results/dev/), for prompt sanity checks
//
// Hard limits: <= 1,500 model calls per run (pilot included), concurrency <= 8,
// one retry (fallback model) on 429/5xx, never a retry on timeout.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { baselineExact } from "./classifiers/baseline_exact.ts";
import { baselineEditDistance, classifyEditDistance } from "./classifiers/baseline_editdistance.ts";
import { baselineAcceptAll, acceptAll } from "./classifiers/baseline_accept.ts";
import { lensDeterministic, classifyLens } from "./classifiers/lens_deterministic.ts";
import { adaptBodyForModel, createAiClassifier, MODELS, namingRequestBody, PROMPT_FILES, PROMPTS_DIR } from "./classifiers/ai.ts";
import { CallBudget, GeminiClient, Pacer, type CallRecord } from "./classifiers/gemini.ts";
import { lightNormalize } from "./classifiers/normalize.ts";
import { cueFor, type Classifier, type FeatureItem, type FeaturePrediction, type NamingItem, type NamingPrediction, type SetupResult } from "./classifiers/types.ts";
import { featureMetrics, namingMetrics, percentile, wilson } from "./metrics.ts";
import { parseCsv, readJsonl, sha256File, sha256Text, toRecords } from "./data/util.ts";
import * as DC from "./data/config.ts";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const opt = (n: string, def: number) => {
  const i = args.findIndex((a) => a === `--${n}` || a.startsWith(`--${n}=`));
  if (i < 0) return def;
  const v = args[i].includes("=") ? args[i].split("=")[1] : args[i + 1];
  return Number(v);
};

const HARD_MAX_CALLS = 1500;
const HARD_MAX_CONCURRENCY = 8;
const DEV = flag("dev");
const SKIP_AI = flag("skip-ai");
const PILOT_ONLY = flag("pilot-only");
const MAX_CALLS = Math.min(opt("max-calls", HARD_MAX_CALLS), HARD_MAX_CALLS);
const CONCURRENCY = Math.max(1, Math.min(opt("concurrency", HARD_MAX_CONCURRENCY), HARD_MAX_CONCURRENCY));
const MAX_USD = opt("max-usd", 1);
const PILOT_SIZE = opt("pilot-size", 20);
const optStr = (n: string): string | undefined => {
  const i = args.findIndex((a) => a === `--${n}` || a.startsWith(`--${n}=`));
  if (i < 0) return undefined;
  return args[i].includes("=") ? args[i].split("=")[1] : args[i + 1];
};
/** Substitute models (only when the shipped models cannot be called with this API key). */
const MODEL_OVERRIDE = optStr("model");
const FALLBACK_OVERRIDE = optStr("fallback-model");
/** Client-side pacing (requests per minute), e.g. 14 for a free-tier key limited to 15/min. 0 = off. */
const RPM = opt("rpm", 0);
/** Ignore the resume cache and call the model for every item again. */
const FRESH = flag("fresh");
/** Re-score from the resume cache only: zero model calls (e.g. after the Lens module changed). */
const CACHE_ONLY = flag("cache-only");

/** USD per 1M tokens (Google list prices for paid tier, text). Thinking tokens bill as output. */
const PRICES: Record<string, { input: number; output: number }> = {
  "gemini-2.5-flash-lite": { input: 0.1, output: 0.4 },
  "gemini-2.5-flash": { input: 0.3, output: 2.5 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
};
/** Deliberately high placeholder for models without a known price, so the cost guard stays conservative. */
const UNKNOWN_PRICE = { input: 1.0, output: 5.0 };

const dataDir = join(here, "data");
const namingFile = DEV ? "naming_dev.jsonl" : "naming.jsonl";
const featuresFile = DEV ? "features_dev.jsonl" : "features.jsonl";
const naming = readJsonl<NamingItem>(join(dataDir, namingFile));
const features = readJsonl<FeatureItem>(join(dataDir, featuresFile));
const DATA_SHA = { naming: sha256File(join(dataDir, namingFile)), features: sha256File(join(dataDir, featuresFile)) };
const outDir = DEV ? join(here, "results", "dev") : join(here, "results");
mkdirSync(outDir, { recursive: true });
const now = new Date().toISOString();

const write = (name: string, obj: unknown) => writeFileSync(join(outDir, name), JSON.stringify(obj, null, 2) + "\n", "utf8");
const log = (...a: unknown[]) => console.log(...a);

// ------------------------------------------------------------------ per-item records
const namingRecord = (x: NamingItem, p: NamingPrediction) => ({
  id: x.id,
  target: x.target,
  said: x.said,
  code: x.code,
  gold_label: x.gold_label,
  gold_cue: x.gold_cue,
  pred_label: p.label,
  pred_cue: cueFor(p.label),
  source: p.source,
  ...(p.model ? { model: p.model } : {}),
  ...(p.latency_ms !== undefined ? { latency_ms: p.latency_ms } : {}),
  ...(p.failure ? { failure: p.failure } : {}),
  ...(p.raw ? { raw: p.raw } : {}),
  ...(p.extra ? { extra: p.extra } : {}),
});
const featureRecord = (x: FeatureItem, p: FeaturePrediction) => ({
  id: x.id,
  object: x.object,
  petal: x.petal,
  said: x.said,
  style: x.style,
  gold_fits: x.gold_fits,
  pred_fits: p.fits,
  source: p.source,
  ...(p.model ? { model: p.model } : {}),
  ...(p.latency_ms !== undefined ? { latency_ms: p.latency_ms } : {}),
  ...(p.failure ? { failure: p.failure } : {}),
  ...(p.raw ? { raw: p.raw } : {}),
});

interface ClassifierResult {
  classifier: string;
  description: string;
  available: boolean;
  reason?: string;
  setup_detail?: Record<string, unknown>;
  generated_at: string;
  dataset_sha256?: { naming: string; features: string };
  /** True when only part of a set was evaluated (e.g. a per-day quota ran out); metrics cover that part only. */
  partial?: boolean;
  coverage?: { naming: { evaluated: number; total: number }; features: { evaluated: number; total: number } };
  naming: null | { metrics: ReturnType<typeof namingMetrics>; items: ReturnType<typeof namingRecord>[] };
  features: null | { metrics: ReturnType<typeof featureMetrics>; items: ReturnType<typeof featureRecord>[] };
  ai?: unknown;
}

function finish(
  c: Classifier,
  setup: SetupResult,
  nPreds: NamingPrediction[] | null,
  fPreds: FeaturePrediction[] | null,
  extra?: unknown,
  subset?: { n: number[]; f: number[] },
): ClassifierResult {
  const idxN = subset?.n ?? naming.map((_, i) => i);
  const idxF = subset?.f ?? features.map((_, i) => i);
  const res: ClassifierResult = {
    classifier: c.name,
    description: c.description,
    available: setup.available,
    ...(setup.reason ? { reason: setup.reason } : {}),
    ...(setup.detail ? { setup_detail: setup.detail } : {}),
    generated_at: now,
    dataset_sha256: DATA_SHA,
    ...(subset
      ? { partial: true, coverage: { naming: { evaluated: idxN.length, total: naming.length }, features: { evaluated: idxF.length, total: features.length } } }
      : {}),
    naming:
      nPreds && idxN.length
        ? { metrics: namingMetrics(idxN.map((i) => naming[i]), idxN.map((i) => nPreds[i])), items: idxN.map((i) => namingRecord(naming[i], nPreds[i])) }
        : null,
    features:
      fPreds && idxF.length
        ? { metrics: featureMetrics(idxF.map((i) => features[i]), idxF.map((i) => fPreds[i])), items: idxF.map((i) => featureRecord(features[i], fPreds[i])) }
        : null,
    ...(extra ? { ai: extra } : {}),
  };
  write(`${c.name}.json`, res);
  return res;
}

async function runDeterministic(c: Classifier): Promise<ClassifierResult> {
  const setup = c.setup ? await c.setup() : { available: true };
  if (!setup.available) {
    log(`- ${c.name}: skipped (${setup.reason})`);
    return finish(c, setup, null, null);
  }
  const nPreds = c.naming ? await Promise.all(naming.map((x) => c.naming!(x))) : null;
  const fPreds = c.features ? await Promise.all(features.map((x) => c.features!(x))) : null;
  log(`- ${c.name}: done`);
  return finish(c, setup, nPreds, fPreds);
}

// ------------------------------------------------------------------ AI run
async function runPool<T>(tasks: T[], n: number, fn: (t: T) => Promise<void>, label: string) {
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const t = tasks[next++];
      await fn(t);
      done++;
      if (done % 100 === 0 || done === tasks.length) log(`  ${label}: ${done}/${tasks.length}`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, tasks.length) }, worker));
}

function callStats(calls: CallRecord[]) {
  const ok = calls.filter((c) => c.status === "ok");
  const lat = ok.map((c) => c.latency_ms);
  const byStatus: Record<string, number> = {};
  const byModel: Record<string, number> = {};
  for (const c of calls) {
    const k = c.status === "http_error" ? `http_${c.http}` : c.status;
    byStatus[k] = (byStatus[k] ?? 0) + 1;
    byModel[c.model] = (byModel[c.model] ?? 0) + 1;
  }
  let cost = 0;
  let tin = 0;
  let tout = 0;
  for (const c of calls) {
    if (!c.usage) continue;
    const p = PRICES[c.model] ?? UNKNOWN_PRICE;
    tin += c.usage.prompt;
    tout += c.usage.output + c.usage.thoughts;
    cost += (c.usage.prompt * p.input + (c.usage.output + c.usage.thoughts) * p.output) / 1e6;
  }
  const timeouts = calls.filter((c) => c.status === "timeout").length;
  return {
    calls: calls.length,
    by_status: byStatus,
    by_model: byModel,
    timeouts,
    timeout_rate_per_call: { k: timeouts, n: calls.length, value: calls.length ? Math.round((timeouts / calls.length) * 10000) / 10000 : 0, ci95: wilson(timeouts, calls.length) },
    latency_ms_ok: { p50: percentile(lat, 50), p95: percentile(lat, 95), max: lat.length ? Math.max(...lat) : 0, mean: lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : 0 },
    tokens: { input: tin, output_incl_thinking: tout },
    cost_usd_estimate: Math.round(cost * 1e6) / 1e6,
  };
}

type CacheEntry = { key: string; kind: "n" | "f"; id: string; pred: NamingPrediction | FeaturePrediction; calls: CallRecord[] };
const NOT_CACHED = /daily_quota|budget_exhausted/;

async function runAi(fallbackName: string, namingFallback: (x: NamingItem) => Promise<NamingPrediction>) {
  const key = process.env.GEMINI_API_KEY ?? "";
  const newCalls: CallRecord[] = [];
  const callsByTag = new Map<string, CallRecord[]>();
  const budget = new CallBudget(CACHE_ONLY ? 0 : MAX_CALLS);
  const pacer = new Pacer(RPM > 0 ? RPM : null);
  const used = {
    primary: MODEL_OVERRIDE ?? MODELS.primary,
    fallback: FALLBACK_OVERRIDE ?? MODEL_OVERRIDE ?? MODELS.fallback,
    timeoutMs: MODELS.timeoutMs,
  };
  const substitute = used.primary !== MODELS.primary || used.fallback !== MODELS.fallback;
  const onCall = (r: CallRecord) => {
    newCalls.push(r);
    const list = callsByTag.get(r.tag) ?? [];
    list.push(r);
    callsByTag.set(r.tag, list);
  };
  const client = new GeminiClient({ apiKey: key, primary: used.primary, fallback: used.fallback, timeoutMs: used.timeoutMs, budget, pacer, onCall, adaptBody: adaptBodyForModel });
  const ai = createAiClassifier({ client, models: used, namingFallback, namingFallbackName: fallbackName, featureFallback: acceptAll });
  if (!key) {
    log("- ai: skipped (GEMINI_API_KEY is not set)");
    return { result: null, status: { status: "skipped", reason: "GEMINI_API_KEY is not set" } };
  }

  // ---- resume cache: finished items keyed by models + prompt files + input (never the API key)
  const promptHash = sha256Text(PROMPT_FILES.map((f) => readFileSync(join(PROMPTS_DIR, f), "utf8")).join("\n---\n"));
  const cachePath = join(outDir, "ai_cache.jsonl");
  const cache = new Map<string, CacheEntry>();
  if (!FRESH && existsSync(cachePath)) for (const e of readJsonl<CacheEntry>(cachePath)) cache.set(e.key, e);
  const keyFor = (kind: "n" | "f", input: unknown) => sha256Text(JSON.stringify({ models: used, promptHash, kind, input }));
  let fromCache = 0;

  // ---- when substituting, record (one call each) what the shipped models answer with this key
  const preflight: CallRecord[] = [];
  const prevAi = existsSync(join(outDir, "ai.json")) ? (JSON.parse(readFileSync(join(outDir, "ai.json"), "utf8")) as { ai?: { shipped_model_preflight?: CallRecord[]; partial?: { reason?: string } | null } }) : null;
  if (substitute && CACHE_ONLY) {
    preflight.push(...(prevAi?.ai?.shipped_model_preflight ?? []));
    log("Cache-only re-score: no model calls; shipped-model preflight carried over from the previous ai.json.");
  } else if (substitute) {
    for (const model of [...new Set([MODELS.primary, MODELS.fallback])]) {
      const probe = new GeminiClient({ apiKey: key, primary: model, fallback: model, timeoutMs: used.timeoutMs, budget, pacer, onCall: (r) => preflight.push(r), adaptBody: adaptBodyForModel });
      await probe.generate(namingRequestBody("kettle", "kettle"), `preflight:${model}`);
    }
    log(`Shipped-model preflight: ${preflight.map((p) => `${p.model} -> ${p.status === "ok" ? "ok" : `${p.status} ${p.http ?? ""}`}`).join(", ")}`);
    log(`Running the AI layer on substitute model ${used.primary} (fallback ${used.fallback}).`);
  }

  const nPreds: NamingPrediction[] = new Array(naming.length);
  const fPreds: FeaturePrediction[] = new Array(features.length);
  const nCalls: CallRecord[][] = new Array(naming.length);
  const fCalls: CallRecord[][] = new Array(features.length);
  type Task = { kind: "n" | "f"; i: number };
  const tasks: Task[] = [...naming.map((_, i) => ({ kind: "n" as const, i })), ...features.map((_, i) => ({ kind: "f" as const, i }))];
  const exec = async (t: Task) => {
    const item = t.kind === "n" ? naming[t.i] : features[t.i];
    const input = t.kind === "n" ? { target: naming[t.i].target, said: item.said } : { object: features[t.i].object, petal: features[t.i].petal, said: item.said };
    const k = keyFor(t.kind, input);
    const hit = cache.get(k);
    let pred: NamingPrediction | FeaturePrediction;
    let calls: CallRecord[];
    if (hit) {
      fromCache++;
      pred = hit.pred;
      calls = hit.calls;
      // A cached failure keeps its failure record, but its label always comes from the CURRENT
      // deterministic layer (the Lens module may have appeared since the item was cached).
      if (pred.source === "fallback") {
        pred =
          t.kind === "n"
            ? { ...(pred as NamingPrediction), ...(await namingFallback(naming[t.i])), source: "fallback" as const, failure: pred.failure, model: pred.model, latency_ms: pred.latency_ms }
            : { ...(pred as FeaturePrediction), fits: acceptAll(features[t.i]).fits, source: "fallback" as const };
      }
    } else {
      pred = t.kind === "n" ? await ai.naming!(naming[t.i]) : await ai.features!(features[t.i]);
      calls = callsByTag.get(item.id) ?? [];
      if (!NOT_CACHED.test(pred.failure ?? "")) {
        const entry: CacheEntry = { key: k, kind: t.kind, id: item.id, pred, calls };
        cache.set(k, entry);
        appendFileSync(cachePath, JSON.stringify(entry) + "\n", "utf8");
      }
    }
    if (t.kind === "n") {
      nPreds[t.i] = pred as NamingPrediction;
      nCalls[t.i] = calls;
    } else {
      fPreds[t.i] = pred as FeaturePrediction;
      fCalls[t.i] = calls;
    }
  };
  const pilotTasks = tasks.filter((t) => t.i < PILOT_SIZE);
  // Feature items first: if a quota window ends mid-run, Task 2 completes before Task 1.
  const restTasks = [...tasks.filter((t) => t.i >= PILOT_SIZE && t.kind === "f"), ...tasks.filter((t) => t.i >= PILOT_SIZE && t.kind === "n")];
  const callsOf = (ts: Task[]) => ts.flatMap((t) => (t.kind === "n" ? nCalls[t.i] : fCalls[t.i]) ?? []);

  // ---- pilot
  log(`\nAI pilot: ${pilotTasks.length} items (concurrency ${CONCURRENCY}, cap ${MAX_CALLS} calls${RPM > 0 ? `, paced to ${RPM}/min` : ""}${cache.size ? `, ${cache.size} cached items available` : ""})`);
  const t0 = performance.now();
  await runPool(pilotTasks, CONCURRENCY, exec, "pilot");
  const pilotWall = Math.round(performance.now() - t0);
  const pCalls = callsOf(pilotTasks);
  const pStats = callStats(pCalls);
  const okCalls = pCalls.filter((c) => c.status === "ok").length;
  const configErrors = pCalls.filter((c) => c.status === "http_error" && [400, 401, 403, 404].includes(c.http ?? 0));
  const uncachedRest = restTasks.filter((t) => {
    const it = t.kind === "n" ? naming[t.i] : features[t.i];
    const input = t.kind === "n" ? { target: naming[t.i].target, said: it.said } : { object: features[t.i].object, petal: features[t.i].petal, said: it.said };
    return !cache.has(keyFor(t.kind, input)) && lightNormalize(it.said) !== "";
  }).length;
  const callsPerItem = pCalls.length / Math.max(1, pilotTasks.length);
  const estCalls = Math.round(uncachedRest * callsPerItem);
  const costPerCall = pCalls.length ? pStats.cost_usd_estimate / pCalls.length : 0;
  const estCost = pStats.cost_usd_estimate + costPerCall * estCalls;
  const latencyBound = (pStats.latency_ms_ok.mean * estCalls) / CONCURRENCY / 1000;
  const estSeconds = Math.round(RPM > 0 ? Math.max(latencyBound, (estCalls * 60) / RPM) : latencyBound);
  const pilot = {
    items: pilotTasks.length,
    wall_ms: pilotWall,
    ...pStats,
    estimate_full_run: { remaining_items: restTasks.length, uncached_items: uncachedRest, calls: estCalls, cost_usd_list_price: Math.round(estCost * 1e6) / 1e6, seconds: estSeconds },
  };
  log(`  pilot calls ${pStats.calls} (ok ${okCalls}), statuses ${JSON.stringify(pStats.by_status)}`);
  log(`  latency p50 ${pStats.latency_ms_ok.p50} ms, p95 ${pStats.latency_ms_ok.p95} ms; tokens in ${pStats.tokens.input}, out ${pStats.tokens.output_incl_thinking}`);
  log(`  pilot cost ~$${pStats.cost_usd_estimate.toFixed(6)} at list price; full run estimate: ~${estCalls} more calls, ~$${estCost.toFixed(4)} total, ~${Math.round(estSeconds / 60)} min`);
  if (configErrors.length) log(`  config errors: ${[...new Set(configErrors.map((c) => `${c.http} ${c.error}`))].join(" | ")}`);

  let abort: string | null = null;
  if (okCalls === 0 && pCalls.length > 0) abort = "pilot produced no successful model call";
  else if (configErrors.length >= Math.max(1, pCalls.length * 0.25)) abort = "pilot hit request/config errors (4xx) on >= 25% of calls";
  else if (pacer.dailyQuotaHit) abort = `daily quota exhausted during the pilot (${pacer.dailyQuotaHit})`;
  else if (estCost > MAX_USD) abort = `estimated cost $${estCost.toFixed(4)} exceeds --max-usd ${MAX_USD}`;
  else if (newCalls.length + (CACHE_ONLY ? 0 : preflight.length) + estCalls > MAX_CALLS) log(`  note: estimate exceeds the ${MAX_CALLS}-call cap; items beyond it stop and can be resumed`);

  if (PILOT_ONLY || abort) {
    if (abort) log(`  ABORT: ${abort}`);
    write("ai_pilot.json", { generated_at: now, aborted: abort, models_used: used, preflight, pilot, calls: pCalls });
    return { result: null, status: { status: abort ? "aborted" : "pilot_only", reason: abort ?? "pilot only", models_used: used, preflight, pilot } };
  }

  // ---- full run (pilot answers are reused, not re-requested)
  log(`AI full run: ${restTasks.length} more items (${uncachedRest} not cached)`);
  const t1 = performance.now();
  await runPool(restTasks, CONCURRENCY, exec, "full");
  const fullWall = Math.round(performance.now() - t1);

  const isDone = (p: NamingPrediction | FeaturePrediction) => !NOT_CACHED.test(p.failure ?? "");
  const finN = nPreds.map((p, i) => (isDone(p) ? i : -1)).filter((i) => i >= 0);
  const finF = fPreds.map((p, i) => (isDone(p) ? i : -1)).filter((i) => i >= 0);
  const unfinished = naming.length - finN.length + features.length - finF.length;
  let partialInfo: Record<string, unknown> | null = null;
  if (unfinished > 0) {
    const reason = pacer.dailyQuotaHit
      ? `daily quota exhausted (${pacer.dailyQuotaHit})`
      : CACHE_ONLY
        ? `cache-only re-score of earlier runs; ${(prevAi?.ai?.partial?.reason ?? "earlier run stopped early").replace(/^(cache-only re-score of earlier runs; )+/, "")}`
        : `call cap of ${MAX_CALLS} reached`;
    log(`  PARTIAL: ${unfinished} items not evaluated (${reason}). Finished items are cached in ${cachePath.replace(here, "eval")}; re-run the same command to resume.`);
    partialInfo = { reason, unfinished, finished: finN.length + finF.length, naming_evaluated: finN.length, features_evaluated: finF.length };
    write("ai_partial.json", { generated_at: now, ...partialInfo, models_used: used, calls_this_run: newCalls.length, preflight });
  }

  const items = [...finN.map((i) => nPreds[i]), ...finF.map((i) => fPreds[i])];
  const allCalls = [...finN.flatMap((i) => nCalls[i]), ...finF.flatMap((i) => fCalls[i])];
  writeFileSync(join(outDir, "ai_calls.jsonl"), allCalls.map((c) => JSON.stringify(c)).join("\n") + "\n", "utf8");
  const stats = callStats(allCalls);
  const itemFailures: Record<string, number> = {};
  for (const p of items) if (p.failure) itemFailures[p.failure] = (itemFailures[p.failure] ?? 0) + 1;
  const timedOutItems = items.filter((p) => p.failure?.includes("timeout")).length;
  const networkItems = items.filter((p) => p.source !== "gate").length;
  const modelIdxN = finN.filter((i) => nPreds[i].source === "model");
  const modelIdxF = finF.filter((i) => fPreds[i].source === "model");
  const quotaIds = [...new Set(allCalls.flatMap((c) => c.quota ?? []).concat(preflight.flatMap((c) => c.quota ?? [])))];
  const aiExtra = {
    models_shipped: MODELS,
    models_used: used,
    substitute,
    partial: partialInfo,
    shipped_model_preflight: preflight,
    prices_assumed_for: [...new Set(allCalls.map((c) => c.model))].filter((m) => !PRICES[m]),
    quota_ids_seen: quotaIds,
    deterministic_fallback_naming: fallbackName,
    deterministic_fallback_features: "accept",
    call_cap: MAX_CALLS,
    concurrency: CONCURRENCY,
    rpm_pacing: RPM > 0 ? RPM : null,
    calls_this_run: newCalls.length + (CACHE_ONLY ? 0 : preflight.length),
    items_from_cache: fromCache,
    wall_ms: { pilot: pilotWall, full: fullWall },
    pilot,
    calls: stats,
    items: {
      sent_to_model: networkItems,
      gated_without_call: items.length - networkItems,
      answered_by_model: items.filter((p) => p.source === "model").length,
      fell_back: items.filter((p) => p.source === "fallback").length,
      timed_out: timedOutItems,
      timeout_rate_per_item: { k: timedOutItems, n: networkItems, value: networkItems ? Math.round((timedOutItems / networkItems) * 10000) / 10000 : 0, ci95: wilson(timedOutItems, networkItems) },
      failures: itemFailures,
      answered_by_fallback_model: used.fallback !== used.primary ? items.filter((p) => p.source === "model" && p.model === used.fallback).length : null,
    },
    model_only: {
      note: "Metrics restricted to items the model actually answered (no fallback, no gate).",
      naming: modelIdxN.length ? namingMetrics(modelIdxN.map((i) => naming[i]), modelIdxN.map((i) => nPreds[i])) : null,
      features: modelIdxF.length ? featureMetrics(modelIdxF.map((i) => features[i]), modelIdxF.map((i) => fPreds[i])) : null,
    },
  };
  log(`  calls ${stats.calls} (${newCalls.length} this run, ${fromCache} items from cache), timeouts ${stats.timeouts}, statuses ${JSON.stringify(stats.by_status)}, ~$${stats.cost_usd_estimate.toFixed(4)} at list price`);
  return {
    result: finish(ai, { available: true }, nPreds, fPreds, aiExtra, partialInfo ? { n: finN, f: finF } : undefined),
    status: { status: partialInfo ? "partial" : "ran", ...(partialInfo ?? {}), models_used: used, substitute, calls_this_run: newCalls.length + (CACHE_ONLY ? 0 : preflight.length) },
  };
}

// ------------------------------------------------------------------ ParAlg context (no network)
function paralgContext(subsetIds?: Set<string>) {
  const p = join(dataDir, "raw", "paralg_s3", "S3_JSLHR-22-00255Casilio.csv");
  if (!existsSync(p)) return { available: false, reason: "S3 file not downloaded (see data/SOURCES.md)" };
  const rows = toRecords(parseCsv(readFileSync(p, "utf8"))).filter((r) => r["human-annotated_code"]);
  const MAP: Record<string, "S" | "M" | "F" | "N" | "AN" | "O"> = { Semantic: "S", Mixed: "M", Formal: "F", Neologism: "N", "A.Neologism": "AN", Unrelated: "O" };
  const variants = { phonemic_only: "phonemic-only_code", orthographic_lexical: "orthographic-lexical_code" } as const;
  const byId = new Map(rows.map((r) => [Number(r.productionID), r]));
  const sample = naming.filter((x) => x.mappd_production_id !== undefined);
  const out: Record<string, unknown> = {
    available: true,
    citation: "Casilio et al. (2023), ParAlg, doi:10.23641/asha.22087763 (supplement S3: ParAlg outputs and human codes)",
    note: "ParAlg codes from the published supplement, scored by this harness. ParAlg reads the clinician's IPA transcription, not speech-to-text output.",
  };
  for (const [name, col] of Object.entries(variants)) {
    const agree = rows.filter((r) => r[col] === r["human-annotated_code"]).length;
    let codeHits = 0;
    let cueHits = 0;
    let n = 0;
    for (const x of sample) {
      const r = byId.get(x.mappd_production_id!);
      const code = r ? MAP[r[col]] : undefined;
      if (!code) continue;
      n++;
      if (code === x.code) codeHits++;
      if (cueFor(DC.CODE_TO_LABEL[code]) === x.gold_cue) cueHits++;
    }
    let sk = 0;
    let sn = 0;
    if (subsetIds) {
      for (const x of sample) {
        if (!subsetIds.has(x.id)) continue;
        const r = byId.get(x.mappd_production_id!);
        const code = r ? MAP[r[col]] : undefined;
        if (!code) continue;
        sn++;
        if (cueFor(DC.CODE_TO_LABEL[code]) === x.gold_cue) sk++;
      }
    }
    out[name] = {
      ...(subsetIds ? { ai_subset_cue_accuracy: { k: sk, n: sn, value: sn ? Math.round((sk / sn) * 10000) / 10000 : 0, ci95: wilson(sk, sn) } } : {}),
      full_dataset_6way_agreement: { k: agree, n: rows.length, value: Math.round((agree / rows.length) * 10000) / 10000 },
      our_sample_6way_agreement: { k: codeHits, n, value: n ? Math.round((codeHits / n) * 10000) / 10000 : 0, ci95: wilson(codeHits, n) },
      our_sample_cue_accuracy: { k: cueHits, n, value: n ? Math.round((cueHits / n) * 10000) / 10000 : 0, ci95: wilson(cueHits, n) },
    };
  }
  return out;
}

// ------------------------------------------------------------------ main
async function main() {
  log(`Whatsit eval (${DEV ? "dev split" : "test sets"}): ${naming.length} naming items, ${features.length} feature items`);
  const results: ClassifierResult[] = [];
  for (const c of [baselineExact, baselineEditDistance, baselineAcceptAll, lensDeterministic]) results.push(await runDeterministic(c));

  const lens = results.find((r) => r.classifier === "lens_deterministic")!;
  const fallbackName = lens.available ? "lens_deterministic" : "baseline_editdistance";
  const namingFallback = lens.available
    ? (x: NamingItem) => classifyLens(x.target, x.said)
    : async (x: NamingItem) => classifyEditDistance(x.target, x.said);

  let aiStatus: Record<string, unknown> = { status: "skipped", reason: "--skip-ai" };
  if (!SKIP_AI) {
    const { result, status } = await runAi(fallbackName, namingFallback);
    aiStatus = status;
    if (result) results.push(result);
    else if (status.status !== "skipped") {
      // Keep the previous ai.json untouched; record why this run did not produce one.
      log("- ai: no full results this run");
    }
  } else if (existsSync(join(outDir, "ai.json"))) {
    log("- ai: --skip-ai, keeping the existing ai.json from the last full run");
  }

  const allNames = [...results.map((r) => r.classifier)];
  if (!allNames.includes("ai") && existsSync(join(outDir, "ai.json"))) {
    const prev = JSON.parse(readFileSync(join(outDir, "ai.json"), "utf8")) as ClassifierResult;
    if (prev.dataset_sha256?.naming === DATA_SHA.naming && prev.dataset_sha256?.features === DATA_SHA.features) {
      results.push(prev);
      const prevPartial = (prev.ai as { partial?: { reason?: string } | null } | undefined)?.partial;
      aiStatus = {
        status: prev.partial ? "partial" : "ran",
        ...(prevPartial ? { reason: prevPartial.reason } : {}),
        this_run: aiStatus,
        reused_previous_results_from: prev.generated_at,
      };
    } else log("- ai: previous ai.json was built on different test sets; not reused");
  }

  const count = <T>(xs: T[], key: (x: T) => string) => xs.reduce<Record<string, number>>((m, x) => ((m[key(x)] = (m[key(x)] ?? 0) + 1), m), {});

  // If the AI layer only covered part of the sets, score every classifier on exactly that part.
  const aiRes = results.find((r) => r.classifier === "ai");
  let subsetComparison: unknown = null;
  if (aiRes?.partial) {
    const idsN = new Set((aiRes.naming?.items ?? []).map((x) => x.id));
    const idsF = new Set((aiRes.features?.items ?? []).map((x) => x.id));
    const subN = naming.filter((x) => idsN.has(x.id));
    const subF = features.filter((x) => idsF.has(x.id));
    subsetComparison = {
      note: "Every classifier scored on exactly the items the AI layer evaluated (the sets are shuffled, so this is a random subset).",
      naming_items: subN.length,
      features_items: subF.length,
      classifiers: results
        .filter((r) => r.available)
        .map((r) => {
          const byIdN = new Map((r.naming?.items ?? []).map((x) => [x.id, x]));
          const byIdF = new Map((r.features?.items ?? []).map((x) => [x.id, x]));
          const nOk = r.naming && subN.every((x) => byIdN.has(x.id));
          const fOk = r.features && subF.length > 0 && subF.every((x) => byIdF.has(x.id));
          const nm = nOk ? namingMetrics(subN, subN.map((x) => ({ label: byIdN.get(x.id)!.pred_label, source: byIdN.get(x.id)!.source }))) : null;
          const fm = fOk ? featureMetrics(subF, subF.map((x) => ({ fits: byIdF.get(x.id)!.pred_fits, source: byIdF.get(x.id)!.source }))) : null;
          return {
            name: r.classifier,
            naming: nm
              ? {
                  cue_accuracy: nm.cue_accuracy,
                  cue_accuracy_mappd_errors_only: nm.cue_accuracy_mappd_errors_only,
                  macro_f1_5class: nm.macro_f1_5class,
                  accuracy_5class: nm.accuracy_5class,
                  false_praise: nm.false_praise,
                  missed_correct: nm.missed_correct,
                  by_code_cue_accuracy: Object.fromEntries(Object.entries(nm.by_code).map(([k, v]) => [k, v.cue_accuracy])),
                }
              : null,
            features: fm ? { accuracy: fm.accuracy, f1_accept: fm.f1_accept, false_reject: fm.false_reject, false_accept: fm.false_accept } : null,
          };
        }),
    };
  }
  const summary = {
    generated_at: now,
    mode: DEV ? "dev" : "test",
    config: {
      seed: DC.SEED,
      models_shipped: MODELS,
      call_cap: MAX_CALLS,
      concurrency: CONCURRENCY,
      pilot_size: PILOT_SIZE,
      retries: "one retry on HTTP 429/5xx, on the fallback model, after backoff (server hint, max 60 s); no retry on timeout",
      rpm_pacing: RPM > 0 ? RPM : null,
      prices_usd_per_1m_tokens: PRICES,
      unknown_model_price_placeholder: UNKNOWN_PRICE,
      edit_distance_threshold: 0.5,
    },
    datasets: {
      naming: {
        file: `data/${namingFile}`,
        sha256: sha256File(join(dataDir, namingFile)),
        n: naming.length,
        by_code: count(naming, (x) => x.code),
        by_gold_label: count(naming, (x) => x.gold_label),
        by_said_origin: count(naming, (x) => x.said_origin),
        distinct_targets: new Set(naming.map((x) => x.target)).size,
      },
      features: {
        file: `data/${featuresFile}`,
        sha256: sha256File(join(dataDir, featuresFile)),
        n: features.length,
        objects: [...new Set(features.map((x) => x.object))],
        positives: features.filter((x) => x.gold_fits).length,
        negatives: features.filter((x) => !x.gold_fits).length,
        by_petal: count(features, (x) => x.petal),
        by_style: count(features, (x) => x.style),
        negative_max_cosine: DC.NEG_MAX_COSINE,
        negative_max_cpf: DC.NEG_MAX_CPF,
        vetoed_negative_candidates: Object.entries(DC.NEG_VETO)
          .filter(([o]) => (DEV ? DC.DEV_OBJECTS : DC.TEST_OBJECTS).includes(o))
          .reduce((s, [, v]) => s + v.length, 0),
      },
    },
    prompts: PROMPT_FILES.map((f) => ({ file: `prompts/${f}`, sha256: sha256File(join(PROMPTS_DIR, f)) })),
    classifiers: results.map((r) => ({
      name: r.classifier,
      description: r.description,
      available: r.available,
      ...(r.reason ? { reason: r.reason } : {}),
      ...(r.setup_detail ? { setup_detail: r.setup_detail } : {}),
      generated_at: r.generated_at,
      ...(r.partial ? { partial: true, coverage: r.coverage } : {}),
      naming: r.naming
        ? {
            n: r.naming.metrics.n,
            cue_accuracy: r.naming.metrics.cue_accuracy,
            cue_accuracy_mappd_errors_only: r.naming.metrics.cue_accuracy_mappd_errors_only,
            macro_f1_5class: r.naming.metrics.macro_f1_5class,
            accuracy_5class: r.naming.metrics.accuracy_5class,
            false_praise: r.naming.metrics.false_praise,
            missed_correct: r.naming.metrics.missed_correct,
          }
        : null,
      features: r.features
        ? {
            n: r.features.metrics.n,
            accuracy: r.features.metrics.accuracy,
            f1_accept: r.features.metrics.f1_accept,
            false_reject: r.features.metrics.false_reject,
            false_accept: r.features.metrics.false_accept,
          }
        : null,
    })),
    ai_run: aiStatus,
    ai_models_used: aiRes ? ((aiRes.ai as { models_used?: unknown } | undefined)?.models_used ?? null) : null,
    ai_subset_comparison: subsetComparison,
    paralg_context: DEV ? null : paralgContext(aiRes?.partial ? new Set((aiRes.naming?.items ?? []).map((x) => x.id)) : undefined),
  };
  write("summary.json", summary);
  log(`\nwrote ${outDir.replace(here, "eval")}/summary.json`);
  for (const c of summary.classifiers) {
    const n = c.naming ? `naming cue-acc ${c.naming.cue_accuracy.value} macroF1 ${c.naming.macro_f1_5class}` : "naming n/a";
    const f = c.features ? `features acc ${c.features.accuracy.value} F1 ${c.features.f1_accept}` : "features n/a";
    log(`  ${c.name.padEnd(22)} ${c.available ? "" : "(unavailable) "}${n} | ${f}`);
  }
}

main().catch((e) => {
  console.error((e as Error).stack ?? e);
  process.exit(1);
});
