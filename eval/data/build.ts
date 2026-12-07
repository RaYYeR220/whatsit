// Step 2: build the fixed, seeded test sets from eval/data/raw/ (run data/extract.ts first).
//
//   npx tsx data/build.ts
//
// Writes:
//   data/naming.jsonl        attempt classification test set
//   data/features.jsonl      feature checking test set
//   data/naming_dev.jsonl    small disjoint dev split (prompt sanity checks only, never reported)
//   data/features_dev.jsonl  dev split on different objects
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cueFor, type AttemptLabel, type FeatureItem, type NamingItem, type Petal, type SourceCode } from "../classifiers/types.ts";
import { lightNormalize } from "../classifiers/normalize.ts";
import { parseCsv, parseTsv, rng, shuffle, toRecords, writeJsonl } from "./util.ts";
import { respellIpa } from "./ipa_respell.ts";
import * as C from "./config.ts";

const here = dirname(fileURLToPath(import.meta.url));
const raw = join(here, "raw");
const rand = rng(C.SEED);

// =============================================================== naming set

const mappd = toRecords(parseCsv(readFileSync(join(raw, "mappd", "S2_MAPPD12K.csv"), "utf8")));
type Cand = { target: string; said: string; code: SourceCode; ipa: string; pid: number; origin: NamingItem["said_origin"] };

const candidatesByCode = new Map<SourceCode, Cand[]>();
for (const code of C.NAMING_CODES) {
  const seen = new Set<string>();
  const list: Cand[] = [];
  const rows = mappd
    .filter((r) => r.Code === code)
    // Prefer first occurrences; MAPPD flags repeats of the same (target, production) as "duplicate".
    .sort((a, b) => Number(a.Duplicates === "duplicate") - Number(b.Duplicates === "duplicate") || Number(a.productionID) - Number(b.productionID));
  for (const r of rows) {
    const nonWord = code === "N" || code === "AN";
    const said = nonWord ? respellIpa(r["Production.Unicode"]) : lightNormalize(r["Production.Orthographic"]);
    const target = r.Target.trim().toLowerCase();
    if (!said || said === target) continue;
    const key = `${target}|${said}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({
      target,
      said,
      code,
      ipa: r["Production.Unicode"],
      pid: Number(r.productionID),
      origin: nonWord ? "mappd_ipa_respelled" : "mappd_orthographic",
    });
  }
  candidatesByCode.set(code, shuffle(list, rand));
}

function pickStratified(list: Cand[], n: number, cap: number, used: Set<number>): Cand[] {
  const out: Cand[] = [];
  const perTarget = new Map<string, number>();
  for (const c of list) {
    if (out.length >= n) break;
    if (used.has(c.pid)) continue;
    const k = perTarget.get(c.target) ?? 0;
    if (k >= cap) continue;
    perTarget.set(c.target, k + 1);
    used.add(c.pid);
    out.push(c);
  }
  if (out.length < n) throw new Error(`only ${out.length}/${n} rows available`);
  return out;
}

const usedPids = new Set<number>();
const toItem = (c: Cand): Omit<NamingItem, "id"> => {
  const gold = C.CODE_TO_LABEL[c.code as keyof typeof C.CODE_TO_LABEL];
  return {
    target: c.target,
    said: c.said,
    code: c.code,
    gold_label: gold,
    gold_cue: cueFor(gold),
    said_origin: c.origin,
    ipa: c.ipa,
    mappd_production_id: c.pid,
  };
};

const namingTest: Omit<NamingItem, "id">[] = [];
const namingDev: Omit<NamingItem, "id">[] = [];
for (const code of C.NAMING_CODES) {
  const list = candidatesByCode.get(code)!;
  namingTest.push(...pickStratified(list, C.PER_CODE, C.MAX_PER_TARGET_PER_CODE, usedPids).map(toItem));
}
// Dev rows: disjoint from test rows, and never the same (target, said) pair (dedup above guarantees it).
for (const code of C.NAMING_CODES) {
  namingDev.push(...pickStratified(candidatesByCode.get(code)!, C.DEV_PER_CODE, 1, usedPids).map(toItem));
}

// Correct answers: the 175 Philadelphia Naming Test targets.
const targets = shuffle([...new Set(mappd.map((r) => r.Target.trim().toLowerCase()))].sort(), rand);
const vowelStart = (w: string) => /^[aeiou]/.test(w);
function pluralNoise(t: string): string {
  if (t.endsWith("oes")) return t.slice(0, -2); // dominoes -> domino
  if (t.endsWith("s")) return t.slice(0, -1); // already plural (skis, binoculars): say the singular
  if (/(x|ch|sh)$/.test(t)) return t + "es";
  if (/[^aeiou]y$/.test(t)) return t.slice(0, -1) + "ies";
  return t + "s";
}
function applyNoise(t: string, kind: (typeof C.NOISE_TYPES)[number]): string {
  switch (kind) {
    case "article_a":
      return `${vowelStart(t) ? "an" : "a"} ${t}`;
    case "article_the":
      return `the ${t}`;
    case "plural":
      return pluralNoise(t);
    case "filler":
      return `um ${t}`;
    case "its_a":
      return `it's ${vowelStart(t) ? "an" : "a"} ${t}`;
    case "capital_period":
      return t[0].toUpperCase() + t.slice(1) + ".";
  }
}
const correctItem = (t: string, said: string, noise?: string): Omit<NamingItem, "id"> => ({
  target: t,
  said,
  code: noise ? "CORRECT_NOISY" : "CORRECT",
  gold_label: "correct",
  gold_cue: "confirm",
  said_origin: noise ? "target_noisy" : "target",
  ...(noise ? { noise } : {}),
});
let ti = 0;
for (let i = 0; i < C.CORRECT_EXACT; i++, ti++) namingTest.push(correctItem(targets[ti], targets[ti]));
for (let i = 0; i < C.CORRECT_NOISY; i++, ti++) {
  const kind = C.NOISE_TYPES[i % C.NOISE_TYPES.length];
  namingTest.push(correctItem(targets[ti], applyNoise(targets[ti], kind), kind));
}
for (let i = 0; i < C.DEV_CORRECT; i++, ti++) {
  const kind = C.NOISE_TYPES[i % C.NOISE_TYPES.length];
  namingDev.push(i % 2 === 0 ? correctItem(targets[ti], targets[ti]) : correctItem(targets[ti], applyNoise(targets[ti], kind), kind));
}

// No response.
const noneItem = (t: string, said: string): Omit<NamingItem, "id"> => ({
  target: t,
  said,
  code: "NONE",
  gold_label: "none",
  gold_cue: "own_words_hint",
  said_origin: "no_response_phrase",
});
const phraseOrder = shuffle(C.NONE_PHRASES, rand);
for (let i = 0; i < C.NONE_ROWS; i++) {
  const t = targets[Math.floor(rand() * targets.length)];
  namingTest.push(noneItem(t, phraseOrder[i % phraseOrder.length]));
}
for (let i = 0; i < C.DEV_NONE; i++) {
  const t = targets[Math.floor(rand() * targets.length)];
  namingDev.push(noneItem(t, ["hmm I don't know", "can't get it", "uh", "no no", "I can't", "dunno"][i]));
}

const withIds = <T>(items: T[], prefix: string) => shuffle(items, rand).map((x, i) => ({ id: `${prefix}${String(i + 1).padStart(4, "0")}`, ...x }));
const namingOut = withIds(namingTest, "n") as NamingItem[];
const namingDevOut = withIds(namingDev, "nd") as NamingItem[];
writeJsonl(join(here, "naming.jsonl"), namingOut);
writeJsonl(join(here, "naming_dev.jsonl"), namingDevOut);

// =============================================================== feature set

const objFeats = parseTsv(readFileSync(join(raw, "mcrae", "object_features.tsv"), "utf8"));
const pool = parseTsv(readFileSync(join(raw, "mcrae", "negative_pool.tsv"), "utf8"));

export function toPhrase(feature: string): string {
  if (C.PHRASE_OVERRIDES[feature]) return C.PHRASE_OVERRIDES[feature];
  return feature
    .replace(/^(in)?beh_-_/, "it_")
    .replace(/^used_by_/, "for_")
    .replace(/^is_/, "it's_")
    .replace(/_?\([^)]*\)/g, "")
    .replace(/\//g, "_or_")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function toTelegraphic(phrase: string): string {
  const p = phrase
    .replace(/^(it's|it|you) /, "")
    .replace(/^(used for|used on|used with|used by|used in|used as|worn for|worn on|worn with|worn by|found in|found on|found at|found near|made of|associated with|comes in|has|have|for|is|are|lives in|lives on) /, "")
    .replace(/^(a|an|the) /, "")
    .trim();
  return p || phrase;
}

type Pos = { object: string; petal: Petal; feature: string; wb: string; pf: number };

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

function positivesFor(object: string): Pos[] {
  const excluded = new Set(C.EXCLUDED_FEATURES[object] ?? []);
  const rows = objFeats
    .filter((r) => r.Concept === object && C.petalFor(r.WB_Label) && Number(r.Prod_Freq) >= C.MIN_PROD_FREQ && !excluded.has(r.Feature))
    .map((r) => ({ object, petal: C.petalFor(r.WB_Label)!, feature: r.Feature, wb: r.WB_Label, pf: Number(r.Prod_Freq) }))
    .sort((a, b) => b.pf - a.pf || a.feature.localeCompare(b.feature));
  const perPetal = new Map<Petal, number>();
  return rows.filter((r) => {
    const n = perPetal.get(r.petal) ?? 0;
    const cap = C.PETAL_CAP[r.petal];
    if (cap !== undefined && n >= cap) return false;
    perPetal.set(r.petal, n + 1);
    return true;
  });
}

function buildFeatureItems(objects: string[], limitPerObject?: number): Omit<FeatureItem, "id">[] {
  const items: Omit<FeatureItem, "id">[] = [];
  for (const object of objects) {
    const ownPhrases = new Set(objFeats.filter((r) => r.Concept === object).map((r) => toPhrase(r.Feature).toLowerCase()));
    const usedNeg = new Set<string>(C.NEG_VETO[object] ?? []);
    let positives = positivesFor(object);
    if (limitPerObject) positives = positives.slice(0, limitPerObject);
    for (const p of positives) {
      // Per-item RNG: a veto or tweak for one item never reshuffles the others.
      const local = rng(C.SEED ^ fnv1a(`${object}|${p.feature}`));
      const style: FeatureItem["style"] = local() < C.TELEGRAPHIC_SHARE ? "telegraphic" : "phrase";
      const render = (f: string) => (style === "telegraphic" ? toTelegraphic(toPhrase(f)) : toPhrase(f));
      items.push({
        object,
        petal: p.petal,
        said: render(p.feature),
        gold_fits: true,
        style,
        source_concept: object,
        source_feature: p.feature,
        wb_label: p.wb,
        prod_freq: p.pf,
        cosine: 1,
      });
      const negs = shuffle(
        pool.filter(
          (r) =>
            r.object === object &&
            r.petal === p.petal &&
            !usedNeg.has(r.Feature) &&
            !ownPhrases.has(toPhrase(r.Feature).toLowerCase()) &&
            !toPhrase(r.Feature).toLowerCase().includes(object),
        ),
        local,
      );
      const n = negs[0];
      if (!n) throw new Error(`no negative left for ${object}/${p.petal}`);
      usedNeg.add(n.Feature);
      items.push({
        object,
        petal: p.petal,
        said: render(n.Feature),
        gold_fits: false,
        style,
        source_concept: n.source_concept,
        source_feature: n.Feature,
        wb_label: n.WB_Label,
        prod_freq: Number(n.Prod_Freq),
        cosine: Number(n.cosine),
      });
    }
  }
  return items;
}

const featuresOut = withIds(buildFeatureItems(C.TEST_OBJECTS), "f") as FeatureItem[];
const featuresDevOut = withIds(buildFeatureItems(C.DEV_OBJECTS, C.DEV_FEATURES_PER_OBJECT), "fd") as FeatureItem[];
writeJsonl(join(here, "features.jsonl"), featuresOut);
writeJsonl(join(here, "features_dev.jsonl"), featuresDevOut);

// =============================================================== summary
const count = <T>(xs: T[], key: (x: T) => string) => xs.reduce<Record<string, number>>((m, x) => ((m[key(x)] = (m[key(x)] ?? 0) + 1), m), {});
console.log("naming.jsonl", namingOut.length, count(namingOut, (x) => x.code));
console.log("naming_dev.jsonl", namingDevOut.length, count(namingDevOut, (x) => x.code));
console.log("features.jsonl", featuresOut.length, count(featuresOut, (x) => `${x.petal}:${x.gold_fits ? "pos" : "neg"}`));
console.log("features styles", count(featuresOut, (x) => x.style));
console.log("features_dev.jsonl", featuresDevOut.length);
const _labels: AttemptLabel[] = namingOut.map((x) => x.gold_label);
console.log("gold labels", count(_labels, (x) => x));
