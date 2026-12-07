// Step 1: copy only the source data the test sets need into eval/data/raw/.
//
//   npx tsx data/extract.ts --src <folder with S2_MAPPD12K.csv and mcrae/McRae-BRM-InPress/>
//
// Inputs are treated as data only (parsed, never executed).
// Outputs (committed so the sets can be rebuilt without the original downloads):
//   raw/mappd/S2_MAPPD12K.csv            MAPPD-12K, verbatim copy (CC BY 4.0)
//   raw/mcrae/object_features.tsv        every McRae feature of the objects we test (+ dev objects)
//   raw/mcrae/negative_pool.tsv          candidate "wrong" features from dissimilar concepts
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseTsv, rng, shuffle } from "./util.ts";
import { petalFor, TEST_OBJECTS, DEV_OBJECTS, NEG_MAX_COSINE, NEG_MAX_CPF, NEG_POOL_PER_PETAL, SEED } from "./config.ts";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const srcIdx = args.indexOf("--src");
if (srcIdx < 0 || !args[srcIdx + 1]) {
  console.error("usage: tsx data/extract.ts --src <download folder>");
  process.exit(1);
}
const src = resolve(args[srcIdx + 1]);
const rawDir = join(here, "raw");
mkdirSync(join(rawDir, "mappd"), { recursive: true });
mkdirSync(join(rawDir, "mcrae"), { recursive: true });

// --- MAPPD-12K: verbatim copy -------------------------------------------------------------
const mappdSrc = join(src, "S2_MAPPD12K.csv");
if (!existsSync(mappdSrc)) throw new Error(`missing ${mappdSrc}`);
copyFileSync(mappdSrc, join(rawDir, "mappd", "S2_MAPPD12K.csv"));
console.log("copied MAPPD-12K");

// --- McRae feature norms: subset ----------------------------------------------------------
const mcraeDir = join(src, "mcrae", "McRae-BRM-InPress");
const feats = parseTsv(readFileSync(join(mcraeDir, "CONCS_FEATS_concstats_brm.txt"), "latin1"));
const KEEP_COLS = ["Concept", "Feature", "WB_Label", "BR_Label", "Prod_Freq", "CPF"] as const;

const byConcept = new Map<string, Record<string, string>[]>();
for (const f of feats) {
  const list = byConcept.get(f.Concept) ?? [];
  list.push(f);
  byConcept.set(f.Concept, list);
}
const objects = [...TEST_OBJECTS, ...DEV_OBJECTS];
for (const o of objects) if (!byConcept.has(o)) throw new Error(`McRae has no concept "${o}"`);

// Cosine matrix (three files, columns split 1-200 / 201-400 / 401-541).
const cos = new Map<string, Map<string, number>>();
for (const part of ["1-200", "201-400", "401-541"]) {
  const text = readFileSync(join(mcraeDir, `cos_matrix_brm_IFR_${part}.txt`), "latin1");
  const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
  const header = lines[0].split("\t").slice(1);
  for (const line of lines.slice(1)) {
    const [rowConcept, ...vals] = line.split("\t");
    const m = cos.get(rowConcept) ?? new Map<string, number>();
    header.forEach((col, i) => m.set(col, Number(vals[i])));
    cos.set(rowConcept, m);
  }
}

const tsv = (rows: Record<string, string | number>[], cols: readonly string[]) =>
  [cols.join("\t"), ...rows.map((r) => cols.map((c) => String(r[c] ?? "")).join("\t"))].join("\n") + "\n";

// All features of the objects (all labels: needed to rule out negatives the object really has).
const objectRows = objects.flatMap((o) => byConcept.get(o)!.map((f) => Object.fromEntries(KEEP_COLS.map((c) => [c, f[c]]))));
writeFileSync(join(rawDir, "mcrae", "object_features.tsv"), tsv(objectRows, KEEP_COLS), "utf8");

// Negative pool: for each object, features of dissimilar concepts that map to a petal.
const rand = rng(SEED + 1);
const poolRows: Record<string, string | number>[] = [];
for (const o of objects) {
  const own = new Set(byConcept.get(o)!.map((f) => f.Feature));
  const cosRow = cos.get(o);
  if (!cosRow) throw new Error(`no cosine row for ${o}`);
  const byPetal = new Map<string, Record<string, string | number>[]>();
  for (const [concept, list] of byConcept) {
    if (concept === o) continue;
    const c = cosRow.get(concept);
    if (c === undefined || !(c <= NEG_MAX_COSINE)) continue;
    for (const f of list) {
      const petal = petalFor(f.WB_Label);
      if (!petal) continue;
      if (own.has(f.Feature)) continue;
      // Generic features (e.g. made_of_metal, is_small) could be true of anything: only keep
      // distinctive ones, except for the group petal where category labels are shared by design.
      if (petal !== "group" && Number(f.CPF) > NEG_MAX_CPF) continue;
      const arr = byPetal.get(petal) ?? [];
      arr.push({ object: o, petal, source_concept: concept, cosine: c, ...Object.fromEntries(KEEP_COLS.slice(1).map((k) => [k, f[k]])) });
      byPetal.set(petal, arr);
    }
  }
  for (const [, arr] of [...byPetal].sort(([a], [b]) => a.localeCompare(b))) {
    arr.sort((a, b) => `${a.source_concept}|${a.Feature}`.localeCompare(`${b.source_concept}|${b.Feature}`));
    poolRows.push(...shuffle(arr, rand).slice(0, NEG_POOL_PER_PETAL));
  }
}
const poolCols = ["object", "petal", "source_concept", "cosine", "Feature", "WB_Label", "BR_Label", "Prod_Freq", "CPF"];
writeFileSync(join(rawDir, "mcrae", "negative_pool.tsv"), tsv(poolRows, poolCols), "utf8");
console.log(`McRae subset: ${objectRows.length} object features, ${poolRows.length} negative-pool rows`);
