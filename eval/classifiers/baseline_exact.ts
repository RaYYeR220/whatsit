// Baseline 1: exact match only.
// "correct" if the transcript equals the target after light normalisation (case, spaces,
// punctuation); everything else goes to the own-words-hint branch, reported as `neologism`.
import { lightNormalize } from "./normalize.ts";
import type { Classifier, NamingItem, NamingPrediction } from "./types.ts";

export function classifyExact(target: string, said: string): NamingPrediction {
  const match = lightNormalize(said) === lightNormalize(target);
  return { label: match ? "correct" : "neologism", source: "rule" };
}

export const baselineExact: Classifier = {
  name: "baseline_exact",
  description: "Exact match after case/punctuation normalisation; anything else gets the own-words hint.",
  naming: async (item: NamingItem) => classifyExact(item.target, item.said),
};
