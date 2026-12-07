// Metrics for both tasks. Pure functions; no IO.
import {
  ATTEMPT_LABELS,
  LENS_LABELS,
  PETALS,
  cueFor,
  foldToLens,
  type FeatureItem,
  type FeaturePrediction,
  type NamingItem,
  type NamingPrediction,
  type SourceCode,
} from "./classifiers/types.ts";

const r4 = (x: number) => Math.round(x * 10000) / 10000;

/** Wilson score interval (95%) for a proportion. */
export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 0];
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [r4((c - m) / d), r4((c + m) / d)];
}

export interface Rate {
  k: number;
  n: number;
  value: number;
  ci95: [number, number];
}
const rate = (k: number, n: number): Rate => ({ k, n, value: n ? r4(k / n) : 0, ci95: wilson(k, n) });

export function confusion(gold: string[], pred: string[], rows: readonly string[], cols: readonly string[]) {
  const m: Record<string, Record<string, number>> = {};
  for (const r of rows) m[r] = Object.fromEntries(cols.map((c) => [c, 0]));
  gold.forEach((g, i) => {
    if (m[g] && pred[i] in m[g]) m[g][pred[i]]++;
  });
  return { rows: [...rows], cols: [...cols], counts: m };
}

export function perClass(gold: string[], pred: string[], labels: readonly string[]) {
  const out: Record<string, { precision: number; recall: number; f1: number; support: number; predicted: number }> = {};
  for (const l of labels) {
    const tp = gold.filter((g, i) => g === l && pred[i] === l).length;
    const support = gold.filter((g) => g === l).length;
    const predicted = pred.filter((p) => p === l).length;
    const precision = predicted ? tp / predicted : 0;
    const recall = support ? tp / support : 0;
    const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
    out[l] = { precision: r4(precision), recall: r4(recall), f1: r4(f1), support, predicted };
  }
  return out;
}

const countBy = <T>(xs: T[], key: (x: T) => string) =>
  xs.reduce<Record<string, number>>((m, x) => ((m[key(x)] = (m[key(x)] ?? 0) + 1), m), {});

export const CODE_ORDER: SourceCode[] = ["S", "M", "F", "N", "AN", "O", "CORRECT", "CORRECT_NOISY", "NONE"];

export function namingMetrics(items: NamingItem[], preds: NamingPrediction[]) {
  const n = items.length;
  const goldCue = items.map((x) => x.gold_cue);
  const predCue = preds.map((p) => cueFor(p.label));
  const cueHits = goldCue.filter((c, i) => c === predCue[i]).length;

  const gold5 = items.map((x) => foldToLens(x.gold_label));
  const pred5 = preds.map((p) => foldToLens(p.label));
  const pc5 = perClass(gold5, pred5, LENS_LABELS);
  const macroF1 = LENS_LABELS.reduce((s, l) => s + pc5[l].f1, 0) / LENS_LABELS.length;
  const acc5 = gold5.filter((g, i) => g === pred5[i]).length;

  const errIdx = items.map((x, i) => (x.gold_label !== "correct" ? i : -1)).filter((i) => i >= 0);
  const corrIdx = items.map((x, i) => (x.gold_label === "correct" ? i : -1)).filter((i) => i >= 0);
  const mappdIdx = items.map((x, i) => (x.mappd_production_id !== undefined ? i : -1)).filter((i) => i >= 0);

  const byCode: Record<string, { n: number; cue_accuracy: Rate; predicted: Record<string, number> }> = {};
  for (const code of CODE_ORDER) {
    const idx = items.map((x, i) => (x.code === code ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) continue;
    byCode[code] = {
      n: idx.length,
      cue_accuracy: rate(idx.filter((i) => goldCue[i] === predCue[i]).length, idx.length),
      predicted: Object.fromEntries(ATTEMPT_LABELS.map((l) => [l, idx.filter((i) => preds[i].label === l).length])),
    };
  }

  return {
    n,
    cue_accuracy: rate(cueHits, n),
    cue_accuracy_mappd_errors_only: rate(mappdIdx.filter((i) => goldCue[i] === predCue[i]).length, mappdIdx.length),
    accuracy_5class: rate(acc5, n),
    macro_f1_5class: r4(macroF1),
    per_class_5class: pc5,
    confusion_5class: confusion(gold5, pred5, LENS_LABELS, LENS_LABELS),
    confusion_cue: confusion(goldCue, predCue, ["confirm", "first_sound", "hear_word", "own_words_hint"], ["confirm", "first_sound", "hear_word", "own_words_hint"]),
    /** Said it was right when it was not (gold != correct, predicted correct). */
    false_praise: rate(errIdx.filter((i) => preds[i].label === "correct").length, errIdx.length),
    /** Said it was wrong when it was right. */
    missed_correct: rate(corrIdx.filter((i) => preds[i].label !== "correct").length, corrIdx.length),
    by_code: byCode,
    prediction_sources: countBy(preds, (p) => p.source),
  };
}

export function featureMetrics(items: FeatureItem[], preds: FeaturePrediction[]) {
  const pairs = items.map((x, i) => ({ g: x.gold_fits, p: preds[i].fits, x }));
  const tp = pairs.filter((q) => q.g && q.p).length;
  const tn = pairs.filter((q) => !q.g && !q.p).length;
  const fp = pairs.filter((q) => !q.g && q.p).length;
  const fn = pairs.filter((q) => q.g && !q.p).length;
  const precision = tp + fp ? tp / (tp + fp) : 0;
  const recall = tp + fn ? tp / (tp + fn) : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  const slice = (keep: (x: FeatureItem) => boolean) => {
    const s = pairs.filter((q) => keep(q.x));
    const pos = s.filter((q) => q.g);
    const neg = s.filter((q) => !q.g);
    return {
      n: s.length,
      accuracy: rate(s.filter((q) => q.g === q.p).length, s.length),
      false_reject: rate(pos.filter((q) => !q.p).length, pos.length),
      false_accept: rate(neg.filter((q) => q.p).length, neg.length),
    };
  };
  return {
    n: items.length,
    accuracy: rate(tp + tn, items.length),
    f1_accept: r4(f1),
    precision_accept: r4(precision),
    recall_accept: r4(recall),
    /** A true feature the person said was rejected (the gentle "try again" when they were right). */
    false_reject: rate(fn, tp + fn),
    /** A wrong feature was accepted. */
    false_accept: rate(fp, fp + tn),
    confusion: { tp, fn, fp, tn },
    by_petal: Object.fromEntries(PETALS.map((p) => [p, slice((x) => x.petal === p)])),
    by_style: { phrase: slice((x) => x.style === "phrase"), telegraphic: slice((x) => x.style === "telegraphic") },
    prediction_sources: countBy(preds, (p) => p.source),
  };
}

export function percentile(xs: number[], p: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
}
