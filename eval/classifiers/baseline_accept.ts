// Feature-checking floor: accept every spoken feature. This is also what the Lens does when the
// AI layer is unavailable (it never tells someone a feature is wrong because the network is slow).
import type { Classifier, FeatureItem, FeaturePrediction } from "./types.ts";

export function acceptAll(_item: FeatureItem): FeaturePrediction {
  return { fits: true, source: "rule" };
}

export const baselineAcceptAll: Classifier = {
  name: "baseline_accept_all",
  description: "Accepts every feature (the offline behaviour of the feature check).",
  features: async (item: FeatureItem) => acceptAll(item),
};
