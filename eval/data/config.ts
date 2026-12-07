// Every data-construction choice in one place. See README.md ("How the test sets are built").
import type { AttemptLabel, Petal, SourceCode } from "../classifiers/types.ts";

export const SEED = 1207;

// ---------------------------------------------------------------- naming set (MAPPD-12K)

/** Rows sampled per MAPPD code. 6 codes x 125 = 750 errors (keeps the full run under 1,500 model calls). */
export const PER_CODE = 125;
/** At most this many sampled rows share the same target within one code (spreads targets). */
export const MAX_PER_TARGET_PER_CODE = 2;
/** Dev split (disjoint rows) for prompt sanity checks; never used for reported numbers. */
export const DEV_PER_CODE = 6;

/** MAPPD code -> our label. */
export const CODE_TO_LABEL: Record<"S" | "M" | "F" | "N" | "AN" | "O", AttemptLabel> = {
  S: "semantic", // semantic substitution (real word related in meaning)
  M: "semantic", // mixed: related in meaning AND sound; the meaning link decides the cue (first sound)
  F: "phonological", // formal: a real word that sounds like the target
  N: "phonological", // neologism that shares sounds with the target (close non-word)
  AN: "neologism", // abstruse neologism: non-word with little overlap
  O: "unrelated", // real word, no meaning or sound link; reported on its own, cue = own-words hint
};

export const CORRECT_EXACT = 100;
export const CORRECT_NOISY = 50;
export const NONE_ROWS = 75;
export const DEV_CORRECT = 6;
export const DEV_NONE = 6;

/** Light speech-to-text style noise applied to correct answers. */
export const NOISE_TYPES = ["article_a", "article_the", "plural", "filler", "its_a", "capital_period"] as const;

/** No-response phrases (what a transcript looks like when nobody names anything). */
export const NONE_PHRASES = [
  "",
  "I don't know",
  "don't know",
  "dunno",
  "um",
  "uh",
  "hmm",
  "er",
  "no",
  "can't",
  "I can't",
  "I can't say it",
  "I know it but I can't say it",
  "I forget",
  "no idea",
  "um I don't know",
  "uh uh",
  "pass",
  "not sure",
  "I don't remember",
  "um it's um",
  "oh",
  "nope",
  "I can't think of it",
  "oh no",
];

export const NAMING_CODES: SourceCode[] = ["S", "M", "F", "N", "AN", "O"];

// ---------------------------------------------------------------- feature set (McRae 2005)

/** Household objects tested. All exist in the McRae norms (couch is skipped as a duplicate of sofa). */
export const TEST_OBJECTS = [
  "kettle", "toaster", "mug", "cup", "spoon", "scissors", "fork", "knife", "plate", "bowl", "pan",
  "pot", "stove", "fridge", "microwave", "chair", "sofa", "lamp", "pillow", "broom", "key", "telephone",
];
/** Dev-only objects (disjoint from the test objects). */
export const DEV_OBJECTS = ["blender", "clock", "umbrella", "mirror"];

/** McRae WB_Label (Wu & Barsalou taxonomy) -> SFA petal. Anything else is skipped. */
export const WB_TO_PETAL: Record<string, Petal> = {
  superordinate: "group",
  function: "use",
  action: "action",
  entity_behavior: "action",
  external_surface_property: "properties",
  made_of: "properties",
  external_component: "properties",
  location: "location",
  associated_entity: "association",
  participant: "association",
};

export function petalFor(wbLabel: string): Petal | undefined {
  return WB_TO_PETAL[wbLabel];
}

/** Positives per object per petal are capped for these petals (they dominate the norms). */
export const PETAL_CAP: Partial<Record<Petal, number>> = { properties: 3, use: 3 };
/** McRae only lists features named by >= 5 of 30 participants; we keep that floor explicitly. */
export const MIN_PROD_FREQ = 5;

/** Features dropped because they describe a different sense of the word. */
export const EXCLUDED_FEATURES: Record<string, string[]> = {
  pan: ["used_for_finding_gold"], // gold panning, not the cooking pan
};

/** Negatives: source concept must be this dissimilar (McRae feature-vector cosine). */
export const NEG_MAX_COSINE = 0.02;
/** Negatives (except group): feature must occur in at most this many McRae concepts. */
export const NEG_MAX_CPF = 3;
/** Candidate negatives kept per object per petal in raw/mcrae/negative_pool.tsv. */
export const NEG_POOL_PER_PETAL = 30;
/** Share of items rendered in telegraphic style ("boiling water" rather than "used for boiling water"). */
export const TELEGRAPHIC_SHARE = 1 / 3;
/** Dev feature items per dev object (positives; same number of negatives). */
export const DEV_FEATURES_PER_OBJECT = 3;

/**
 * Reviewer veto: candidate negatives that are plausibly TRUE of the object despite coming from
 * a dissimilar concept (e.g. a spoon really is found on tables). Removed so they cannot act as
 * wrong gold labels; the next candidate in the seeded pool is used instead.
 */
export const NEG_VETO: Record<string, string[]> = {
  bowl: ["found_in_buildings", "made_of_iron", "is_beige", "used_as_presents"],
  chair: ["made_of_stainless_steel"],
  cup: ["is_dusty", "used_on_ships", "used_for_wine", "has_a_cap"],
  fork: ["is_cylindrical", "used_with_cups", "eaten_with_food"],
  fridge: ["is_thick", "is_curved"],
  key: ["worn", "has_words_on_it", "is_sparkly", "is_light_weight", "has_a_brown_outside", "has_a_name_on_it", "has_a_cover"],
  knife: ["has_food", "used_for_separating", "has_sides"],
  lamp: ["found_at_funerals", "made_of_different_fabrics", "found_in_bars", "has_different_heads", "has_2_pieces", "inbeh_-_produces_smoke", "used_by_turning"],
  mug: ["is_solid", "smells_nice"],
  pan: ["has_a_switch"],
  pillow: ["found_in_grocery_stores"],
  plate: ["used_at_school", "has_4_sides", "found_in_schools", "bought/sold_in_hardware_stores", "found_in_large_cities", "found_in_buildings"],
  pot: ["is_curved", "is_fat"],
  scissors: ["used_for_making_things"],
  sofa: ["is_curved", "found_in_hallways", "is_bright", "has_2_arms", "is_thick", "has_wires"],
  spoon: ["found_on_tables", "worn_by_rich_people", "different_designs"],
  stove: ["used_for_tea", "found_in_the_country", "is_straight"],
  telephone: ["beh_-_makes_noises", "found_in_cities", "has_glass", "has_hinges", "has_a_plug"],
  toaster: ["found_in_closets"],
};

/** Hand rewrites where the mechanical rewrite reads badly. */
export const PHRASE_OVERRIDES: Record<string, string> = {
  different_colours: "comes in different colours",
  different_sizes: "comes in different sizes",
  different_shapes: "comes in different shapes",
  "has_a_concave_end/ladle": "has a scooped end",
  requires_washing: "needs washing",
  used_by_hanging_from_ceilings: "hangs from the ceiling",
  "used_for_locking/unlocking_cars": "for locking cars",
  "used_for_locking/unlocking_doors": "for locking doors",
  associated_with_Bell: "Alexander Graham Bell",
};
