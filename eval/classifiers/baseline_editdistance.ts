// Baseline 2: spelling distance.
// correct if equal (after light normalisation); phonological if normalised Levenshtein <= 0.5;
// otherwise neologism. It never says semantic and never says none.
import { lightNormalize, normalizedLevenshtein } from "./normalize.ts";
import type { Classifier, NamingItem, NamingPrediction } from "./types.ts";

export const EDIT_RATIO_THRESHOLD = 0.5;

export function classifyEditDistance(target: string, said: string): NamingPrediction {
  const a = lightNormalize(said);
  const b = lightNormalize(target);
  if (a === b) return { label: "correct", source: "rule", extra: { ratio: 0 } };
  const ratio = a.length === 0 ? 1 : normalizedLevenshtein(a, b);
  return {
    label: ratio <= EDIT_RATIO_THRESHOLD ? "phonological" : "neologism",
    source: "rule",
    extra: { ratio: Math.round(ratio * 1000) / 1000 },
  };
}

export const baselineEditDistance: Classifier = {
  name: "baseline_editdistance",
  description: `Normalised Levenshtein: equal -> correct, ratio <= ${EDIT_RATIO_THRESHOLD} -> phonological, else neologism (never semantic).`,
  naming: async (item: NamingItem) => classifyEditDistance(item.target, item.said),
};
