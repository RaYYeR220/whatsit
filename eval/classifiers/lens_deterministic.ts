// Thin adapter around the Lens's own on-device classifier: `classifyAttempt(target, said)`.
//
// It looks under ../Assets/Scripts/ for a module that exports `classifyAttempt`, imports it and
// maps whatever it returns onto our labels. If no such module exists yet (or it cannot be loaded
// outside Lens Studio), setup() reports "unavailable" and the runner skips it.
//
// TODO(lens): once the Lens ships a pure feature checker, wire it into `features` here too.
//
// Note: the Lens module only knows related words for the Lens's own practice objects, so on
// Philadelphia Naming Test targets its semantic recall is expected to be low.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ATTEMPT_LABELS, type AttemptLabel, type Classifier, type NamingItem, type NamingPrediction, type SetupResult } from "./types.ts";

const here = dirname(fileURLToPath(import.meta.url));
export const LENS_SCRIPTS_DIR = process.env.WHATSIT_LENS_SCRIPTS_DIR ? resolve(process.env.WHATSIT_LENS_SCRIPTS_DIR) : resolve(here, "..", "..", "Assets", "Scripts");
const EXPORT_RE = /export\s+(async\s+)?function\s+classifyAttempt\b|export\s+(const|let)\s+classifyAttempt\b|export\s*\{[^}]*\bclassifyAttempt\b[^}]*\}/;

type LensFn = (target: string, said: string) => unknown;
let lensFn: LensFn | null = null;
let modulePath: string | null = null;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|js|mjs)$/.test(name) && !name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

export function findLensModule(): { file: string | null; searched: number } {
  if (!existsSync(LENS_SCRIPTS_DIR)) return { file: null, searched: 0 };
  const files = walk(LENS_SCRIPTS_DIR);
  const file = files.find((f) => EXPORT_RE.test(readFileSync(f, "utf8"))) ?? null;
  return { file, searched: files.length };
}

const SYNONYMS: Record<string, AttemptLabel> = {
  correct: "correct",
  right: "correct",
  semantic: "semantic",
  phonological: "phonological",
  phonemic: "phonological",
  formal: "phonological",
  neologism: "neologism",
  nonword: "neologism",
  "non-word": "neologism",
  unrelated: "unrelated",
  none: "none",
  no_response: "none",
  noresponse: "none",
  "no-response": "none",
  silence: "none",
  dont_know: "none",
};

/** Accepts a bare label string or an object with a label-like field. */
export function toLabel(out: unknown): { label: AttemptLabel | null; rawLabel: string; cue?: string } {
  let raw: unknown = out;
  let cue: string | undefined;
  if (out && typeof out === "object") {
    const o = out as Record<string, unknown>;
    raw = o.label ?? o.kind ?? o.class ?? o.category ?? o.type ?? o.result;
    cue = typeof o.cue === "string" ? o.cue : undefined;
  }
  const s = String(raw ?? "").trim().toLowerCase();
  const label = (ATTEMPT_LABELS as readonly string[]).includes(s) ? (s as AttemptLabel) : (SYNONYMS[s] ?? null);
  return { label, rawLabel: s, cue };
}

async function setup(): Promise<SetupResult> {
  const { file, searched } = findLensModule();
  if (!file) {
    return {
      available: false,
      reason: existsSync(LENS_SCRIPTS_DIR)
        ? `no module exporting classifyAttempt under Assets/Scripts (${searched} script files searched)`
        : "Assets/Scripts does not exist yet",
    };
  }
  // Lens scripts may call print(); give them a harmless stand-in.
  const g = globalThis as Record<string, unknown>;
  if (typeof g.print !== "function") g.print = () => {};
  try {
    const mod = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
    if (typeof mod.classifyAttempt !== "function") {
      return { available: false, reason: `${relative(resolve(here, ".."), file)} does not export a callable classifyAttempt` };
    }
    lensFn = mod.classifyAttempt as LensFn;
    modulePath = file;
    return {
      available: true,
      detail: {
        module: relative(resolve(here, "..", ".."), file).replace(/\\/g, "/"),
        sha256: createHash("sha256").update(readFileSync(file)).digest("hex"),
      },
    };
  } catch (e) {
    return { available: false, reason: `found ${relative(resolve(here, "..", ".."), file)} but it failed to load outside Lens Studio: ${(e as Error).message.split("\n")[0]}` };
  }
}

export async function classifyLens(target: string, said: string): Promise<NamingPrediction> {
  if (!lensFn) throw new Error("lens_deterministic used before setup()");
  const out = await Promise.resolve(lensFn(target, said));
  const { label, rawLabel, cue } = toLabel(out);
  if (!label) return { label: "neologism", source: "rule", failure: `unmapped_label:${rawLabel}`, extra: { lens_cue: cue } };
  return { label, source: "rule", extra: cue ? { lens_cue: cue } : undefined };
}

export const lensDeterministic: Classifier = {
  name: "lens_deterministic",
  description: "The Lens's own on-device classifyAttempt(target, said), imported from Assets/Scripts.",
  setup,
  naming: (item: NamingItem) => classifyLens(item.target, item.said),
};

export function lensModulePath(): string | null {
  return modulePath;
}
