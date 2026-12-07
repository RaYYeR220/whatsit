// The AI layer, exactly as the Lens will run it: the prompt files in ../prompts/ are sent
// verbatim as the system instruction, the user turn is JSON.stringify of the inputs, and the
// generation config + response schema come from the same folder.
//
// Lens side (Remote Service Gateway), the request is:
//   Gemini.models({ model: "gemini-2.5-flash-lite", type: "generateContent", body: <namingRequestBody(...)> })
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { lightNormalize } from "./normalize.ts";
import { GeminiClient } from "./gemini.ts";
import {
  ATTEMPT_LABELS,
  type AttemptLabel,
  type Classifier,
  type FeatureItem,
  type FeaturePrediction,
  type NamingItem,
  type NamingPrediction,
  type Petal,
} from "./types.ts";

const here = dirname(fileURLToPath(import.meta.url));
export const PROMPTS_DIR = join(here, "..", "prompts");
const read = (f: string) => readFileSync(join(PROMPTS_DIR, f), "utf8");

export const PROMPT_FILES = [
  "classify_attempt.system.txt",
  "classify_attempt.schema.json",
  "check_feature.system.txt",
  "check_feature.schema.json",
  "generation_config.json",
  "models.json",
] as const;

const CLASSIFY_SYSTEM = read("classify_attempt.system.txt").trim();
const CLASSIFY_SCHEMA = JSON.parse(read("classify_attempt.schema.json"));
const FEATURE_SYSTEM = read("check_feature.system.txt").trim();
const FEATURE_SCHEMA = JSON.parse(read("check_feature.schema.json"));
const GEN_CONFIG = JSON.parse(read("generation_config.json"));
export const MODELS = JSON.parse(read("models.json")) as { primary: string; fallback: string; timeoutMs: number };

export function namingRequestBody(target: string, said: string) {
  return {
    systemInstruction: { parts: [{ text: CLASSIFY_SYSTEM }] },
    contents: [{ role: "user", parts: [{ text: JSON.stringify({ target, said }) }] }],
    generationConfig: { ...GEN_CONFIG, responseSchema: CLASSIFY_SCHEMA },
  };
}

export function featureRequestBody(object: string, petal: Petal, said: string) {
  return {
    systemInstruction: { parts: [{ text: FEATURE_SYSTEM }] },
    contents: [{ role: "user", parts: [{ text: JSON.stringify({ object, petal, said }) }] }],
    generationConfig: { ...GEN_CONFIG, responseSchema: FEATURE_SCHEMA },
  };
}

/**
 * The shipped config targets Gemini 2.5 (thinkingBudget: 0 turns thinking off). Gemini 3.x
 * rejects thinkingBudget with HTTP 400, so it is dropped for those models only; everything else
 * (system prompt, schema, temperature, token cap) is sent unchanged.
 */
export function adaptBodyForModel(model: string, body: unknown): unknown {
  if (!/^gemini-3/.test(model)) return body;
  const b = body as { generationConfig?: Record<string, unknown> };
  const { thinkingConfig, ...gen } = b.generationConfig ?? {};
  const tc = { ...(thinkingConfig as Record<string, unknown> | undefined) };
  delete tc.thinkingBudget;
  return { ...b, generationConfig: Object.keys(tc).length ? { ...gen, thinkingConfig: tc } : gen };
}

function parseJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
}

export function parseLabel(text: string): AttemptLabel | null {
  const o = parseJson(text) as { label?: unknown } | null;
  const l = typeof o?.label === "string" ? o.label.trim().toLowerCase() : "";
  return (ATTEMPT_LABELS as readonly string[]).includes(l) ? (l as AttemptLabel) : null;
}

export function parseFits(text: string): boolean | null {
  const o = parseJson(text) as { fits?: unknown } | null;
  return typeof o?.fits === "boolean" ? o.fits : null;
}

export interface AiOptions {
  client: GeminiClient;
  /** Models actually called (the shipped ones unless the run substitutes). */
  models: { primary: string; fallback: string; timeoutMs: number };
  /** Deterministic layer used when the model times out or fails (the Lens's own, if available). */
  namingFallback: (item: NamingItem) => Promise<NamingPrediction>;
  namingFallbackName: string;
  /** Feature fallback: accept (never reject a feature because the network failed). */
  featureFallback: (item: FeatureItem) => FeaturePrediction;
}

export function createAiClassifier(opts: AiOptions): Classifier {
  return {
    name: "ai",
    description: `Gemini ${opts.models.primary} (fallback ${opts.models.fallback}) with the shipped prompts; ${opts.models.timeoutMs} ms timeout; on failure falls back to ${opts.namingFallbackName} (naming) / accept (features).`,
    usesNetwork: true,
    async naming(item) {
      if (lightNormalize(item.said) === "") return { label: "none", source: "gate" };
      const r = await opts.client.generate(namingRequestBody(item.target, item.said), item.id);
      if (r.ok) {
        const label = parseLabel(r.text);
        if (label) return { label, source: "model", model: r.model, latency_ms: r.latency_ms, raw: r.text.trim() };
        const fb = await opts.namingFallback(item);
        return { ...fb, source: "fallback", failure: "invalid_json", model: r.model, latency_ms: r.latency_ms, raw: r.text.trim().slice(0, 120) };
      }
      const fb = await opts.namingFallback(item);
      return { ...fb, source: "fallback", failure: r.failure, model: r.model, latency_ms: r.latency_ms };
    },
    async features(item) {
      if (lightNormalize(item.said) === "") return { fits: false, source: "gate" };
      const r = await opts.client.generate(featureRequestBody(item.object, item.petal, item.said), item.id);
      if (r.ok) {
        const fits = parseFits(r.text);
        if (fits !== null) return { fits, source: "model", model: r.model, latency_ms: r.latency_ms, raw: r.text.trim() };
        return { ...opts.featureFallback(item), source: "fallback", failure: "invalid_json", model: r.model, latency_ms: r.latency_ms, raw: r.text.trim().slice(0, 120) };
      }
      return { ...opts.featureFallback(item), source: "fallback", failure: r.failure, model: r.model, latency_ms: r.latency_ms };
    },
  };
}
