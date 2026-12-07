// Shared types, label sets and the cue policy used by every classifier and by the metrics.

/** The five attempt classes the Lens works with. */
export const LENS_LABELS = ["correct", "semantic", "phonological", "neologism", "none"] as const;
export type LensLabel = (typeof LENS_LABELS)[number];

/**
 * Labels a classifier may output. `unrelated` (a real word with no link to the target) is
 * optional: the AI layer may use it, the Lens folds it into the neologism branch.
 */
export const ATTEMPT_LABELS = ["correct", "semantic", "phonological", "neologism", "unrelated", "none"] as const;
export type AttemptLabel = (typeof ATTEMPT_LABELS)[number];

/** The cue the Lens gives next. */
export const CUES = ["confirm", "first_sound", "hear_word", "own_words_hint"] as const;
export type Cue = (typeof CUES)[number];

/**
 * Cue policy:
 *  correct                     -> confirm (no cue)
 *  semantic                    -> first_sound
 *  phonological                -> hear_word
 *  neologism / unrelated / none -> own_words_hint (built from the person's own feature words)
 */
export function cueFor(label: AttemptLabel): Cue {
  switch (label) {
    case "correct":
      return "confirm";
    case "semantic":
      return "first_sound";
    case "phonological":
      return "hear_word";
    default:
      return "own_words_hint";
  }
}

/** Fold the optional `unrelated` label into the Lens's five classes (same cue branch). */
export function foldToLens(label: AttemptLabel): LensLabel {
  return label === "unrelated" ? "neologism" : label;
}

export const PETALS = ["group", "use", "action", "properties", "location", "association"] as const;
export type Petal = (typeof PETALS)[number];

/** MAPPD-12K codes plus the two synthetic row types we add. */
export type SourceCode = "S" | "M" | "F" | "N" | "AN" | "O" | "CORRECT" | "CORRECT_NOISY" | "NONE";

export interface NamingItem {
  id: string;
  target: string;
  said: string;
  code: SourceCode;
  gold_label: AttemptLabel;
  gold_cue: Cue;
  /** How `said` was produced: MAPPD orthography, IPA respelling, the target itself, etc. */
  said_origin: "mappd_orthographic" | "mappd_ipa_respelled" | "target" | "target_noisy" | "no_response_phrase";
  ipa?: string;
  mappd_production_id?: number;
  noise?: string;
}

export interface FeatureItem {
  id: string;
  object: string;
  petal: Petal;
  said: string;
  gold_fits: boolean;
  style: "phrase" | "telegraphic";
  /** McRae concept the feature came from (the object itself for positives). */
  source_concept: string;
  source_feature: string;
  wb_label: string;
  prod_freq: number;
  /** Cosine similarity (McRae) between object and source concept; 1 for positives. */
  cosine: number;
}

export type PredictionSource = "rule" | "model" | "gate" | "fallback";

export interface NamingPrediction {
  label: AttemptLabel;
  source: PredictionSource;
  model?: string;
  latency_ms?: number;
  failure?: string;
  raw?: string;
  /** Anything extra a classifier wants to keep for auditing. */
  extra?: Record<string, unknown>;
}

export interface FeaturePrediction {
  fits: boolean;
  source: PredictionSource;
  model?: string;
  latency_ms?: number;
  failure?: string;
  raw?: string;
  extra?: Record<string, unknown>;
}

export interface SetupResult {
  available: boolean;
  reason?: string;
  detail?: Record<string, unknown>;
}

export interface Classifier {
  name: string;
  description: string;
  /** Whether this classifier needs network calls (paid). */
  usesNetwork?: boolean;
  setup?: () => Promise<SetupResult>;
  naming?: (item: NamingItem) => Promise<NamingPrediction>;
  features?: (item: FeatureItem) => Promise<FeaturePrediction>;
}
