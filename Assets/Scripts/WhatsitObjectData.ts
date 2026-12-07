// WhatsitObjectData.ts — PURE catalog + shared pure types for Whatsit.
//
// Owns: PETAL_IDS / PETAL_PROMPTS, the per-object SFA catalog (aliases, related
// words, feature words, 3 help choices per petal, prewritten hint, first sound),
// COMMON_WORDS / FILLER_WORDS, the default and sample target lists, and every
// pure type shared by the logic modules (Vec3, PetalMap, AttemptKind, Hint,
// TagRecord, AttemptRecord, seam function types).
// Inputs: none. Must not: touch any Lens global (vec3, print, global.*, require),
// use enums/namespaces/decorators/parameter properties. Runs under Node 24.

// ---------------------------------------------------------------- shared types

export type Vec3 = { x: number; y: number; z: number };

export const PETAL_IDS = ["group", "use", "action", "looks", "place", "goes_with"] as const;
export type PetalId = (typeof PETAL_IDS)[number];
export type PetalMap = Record<PetalId, string>;

export const PETAL_PROMPTS: Record<PetalId, string> = {
    group: "What group?",
    use: "Used for?",
    action: "What it does?",
    looks: "Looks like?",
    place: "Where is it?",
    goes_with: "Goes with?",
};

/**
 * correct | semantic (close in meaning) | phonological (sounds close) | neologism (a non-word)
 * | unrelated (a real word with no link to the target, e.g. "sofa" for kettle)
 * | none (no response only: silence, fillers, "I don't know", "no", "can't").
 */
export type AttemptKind = "correct" | "semantic" | "phonological" | "neologism" | "unrelated" | "none";
export type HintSource = "ai" | "template" | "prewritten";
export type HintLevel = 1 | 2 | 3;
export type Hint = { text: string; source: HintSource; level: HintLevel };
/** NameCard hint icon kind: level 1 -> 'words', 2 -> 'sound', 3 -> 'listen'. */
export type HintKind = "words" | "sound" | "listen";

export type TagSource = "scene" | "caregiver";
export type TagRecord = {
    word: string;
    /** Where the gaze dot sits (front-face centre +1 cm, or top +2 cm for flat items). */
    anchor: Vec3;
    /** World AABB centre of the tagged object. */
    center: Vec3;
    /** World AABB half extents (cm). */
    halfSize: Vec3;
    /** Top of the supporting surface (counter top), or null when unknown. */
    surfaceTopY: number | null;
    source: TagSource;
};

export type AttemptRecord = {
    word: string;
    said: string;
    kind: AttemptKind;
    hint_level: 0 | 1 | 2 | 3;
    hint_source: HintSource | null;
    petals_filled: number;
};

/** Seam: replace the local classifier (e.g. a later Gemini layer). Sync or async. */
export type AttemptClassifier = (target: string, said: string) => AttemptKind | Promise<AttemptKind>;
/** Seam: validate a spoken feature before it fills a petal. Sync or async. null checker = accept. */
export type FeatureChecker = (word: string, petal: PetalId, text: string) => boolean | Promise<boolean>;

export type PetalChoices = { choices: string[]; correctIndex: number };

export type ObjectEntry = {
    word: string;
    aliases: string[];
    related: string[];
    featureWords: string[];
    choices: Record<PetalId, PetalChoices>;
    prewrittenHint: string;
    firstSound: string;
};

// ---------------------------------------------------------------- catalog

export const OBJECTS: Record<string, ObjectEntry> = {
    kettle: {
        word: "kettle",
        aliases: ["electric kettle", "tea kettle"],
        related: ["jug", "teapot", "pot", "urn", "pan", "saucepan", "boiler", "percolator", "coffee pot", "flask", "cup", "mug"],
        featureWords: ["water", "boil", "boiling", "hot", "steam", "tea", "coffee", "spout", "handle", "lid", "metal", "steel", "plug", "switch", "click", "pour", "heat"],
        choices: {
            group: { choices: ["a kitchen appliance", "a piece of furniture", "a garden tool"], correctIndex: 0 },
            use: { choices: ["you cut paper with it", "you boil water in it", "you sit on it"], correctIndex: 1 },
            action: { choices: ["it makes things cold", "it gives light", "it heats water and clicks off"], correctIndex: 2 },
            looks: { choices: ["shiny metal jug with a handle and spout", "flat with two sharp blades", "tall with a shade on top"], correctIndex: 0 },
            place: { choices: ["in the bathroom", "on the worktop by the sink", "in the garden shed"], correctIndex: 1 },
            goes_with: { choices: ["paper and glue", "a pillow and a blanket", "tea bags and a mug"], correctIndex: 2 },
        },
        prewrittenHint: "You use it to boil water for a cup of tea.",
        firstSound: "k…",
    },
    mug: {
        word: "mug",
        aliases: ["coffee mug", "tea mug"],
        related: ["cup", "glass", "beaker", "teacup", "tumbler", "bowl", "jug", "flask", "kettle"],
        featureWords: ["coffee", "tea", "drink", "drinking", "handle", "hot", "ceramic", "green", "sip", "hold"],
        choices: {
            group: { choices: ["something you drink from", "something you cook in", "something you cut with"], correctIndex: 0 },
            use: { choices: ["you stir soup with it", "you drink tea or coffee from it", "you toast bread in it"], correctIndex: 1 },
            action: { choices: ["it holds a hot drink", "it pops up toast", "it boils water"], correctIndex: 0 },
            looks: { choices: ["long and thin with a bowl at the end", "square and silver with slots", "round and green with a loop handle"], correctIndex: 2 },
            place: { choices: ["in the cupboard or on the table", "in the bathroom cabinet", "in the garage"], correctIndex: 0 },
            goes_with: { choices: ["a hammer and nails", "coffee and a saucer", "a pillow"], correctIndex: 1 },
        },
        prewrittenHint: "You drink your morning coffee from it.",
        firstSound: "m…",
    },
    toaster: {
        word: "toaster",
        aliases: ["pop up toaster", "bread toaster"],
        related: ["grill", "oven", "microwave", "toastie maker", "sandwich maker", "kettle", "hob", "cooker"],
        featureWords: ["bread", "toast", "slice", "slices", "pop", "crumbs", "lever", "slot", "slots", "breakfast", "brown", "crispy", "metal", "hot"],
        choices: {
            group: { choices: ["a kind of cutlery", "a kitchen appliance", "a piece of furniture"], correctIndex: 1 },
            use: { choices: ["you make toast in it", "you drink from it", "you cut paper with it"], correctIndex: 0 },
            action: { choices: ["it boils water", "it keeps food cold", "it browns bread and pops it up"], correctIndex: 2 },
            looks: { choices: ["a silver box with two slots on top", "a round green cup with a handle", "two blades joined in the middle"], correctIndex: 0 },
            place: { choices: ["in the bedroom", "on the worktop by the plug", "in a drawer"], correctIndex: 1 },
            goes_with: { choices: ["needle and thread", "soap and a towel", "bread and butter"], correctIndex: 2 },
        },
        prewrittenHint: "You put bread in it for breakfast.",
        firstSound: "t…",
    },
    spoon: {
        word: "spoon",
        aliases: ["tablespoon", "teaspoon", "soup spoon"],
        related: ["fork", "knife", "ladle", "scoop", "spatula", "whisk", "chopsticks", "bowl"],
        featureWords: ["eat", "eating", "soup", "stir", "cereal", "sugar", "metal", "silver", "cutlery", "drawer"],
        choices: {
            group: { choices: ["cutlery", "a kitchen appliance", "stationery"], correctIndex: 0 },
            use: { choices: ["you boil water in it", "you eat soup or cereal with it", "you sit on it"], correctIndex: 1 },
            action: { choices: ["it scoops and stirs", "it cuts paper", "it toasts bread"], correctIndex: 0 },
            looks: { choices: ["a box with two slots", "a round belly with a spout", "long and silver with a round end"], correctIndex: 2 },
            place: { choices: ["in the cutlery drawer", "on the bedroom floor", "in the car"], correctIndex: 0 },
            goes_with: { choices: ["a lamp and a bulb", "a bowl and a fork", "a pen and paper"], correctIndex: 1 },
        },
        prewrittenHint: "You stir your tea or eat soup with it.",
        firstSound: "s…",
    },
    scissors: {
        word: "scissors",
        aliases: ["scissor", "pair of scissors"],
        related: ["knife", "shears", "clippers", "blade", "cutter", "razor", "secateurs"],
        featureWords: ["cut", "cutting", "paper", "sharp", "blades", "handles", "snip", "craft", "hair", "metal"],
        choices: {
            group: { choices: ["something you drink from", "a tool for cutting", "a kitchen appliance"], correctIndex: 1 },
            use: { choices: ["you cut paper with it", "you boil water in it", "you sit on it"], correctIndex: 0 },
            action: { choices: ["it pops up toast", "it pours tea", "two blades snip together"], correctIndex: 2 },
            looks: { choices: ["two sharp blades and two finger loops", "a round bowl with a green band", "a tall shade on a stand"], correctIndex: 0 },
            place: { choices: ["on the hob", "in a drawer or a pen pot", "in the bath"], correctIndex: 1 },
            goes_with: { choices: ["paper and sticky tape", "tea and biscuits", "cereal and milk"], correctIndex: 0 },
        },
        prewrittenHint: "You cut paper or open packets with them.",
        firstSound: "s…",
    },
    teapot: {
        word: "teapot",
        aliases: ["tea pot"],
        related: ["kettle", "jug", "pot", "urn", "coffee pot", "cafetiere", "mug", "cup"],
        featureWords: ["tea", "pour", "spout", "lid", "handle", "hot", "brew", "leaves", "china", "round"],
        choices: {
            group: { choices: ["a tool for cutting", "something for serving tea", "a piece of furniture"], correctIndex: 1 },
            use: { choices: ["you brew and pour tea with it", "you cut paper with it", "you eat cereal with it"], correctIndex: 0 },
            action: { choices: ["it pops up toast", "it lights the room", "it pours tea from its spout"], correctIndex: 2 },
            looks: { choices: ["a round belly with a spout and a lid", "flat and silver with a scoop", "four legs and a seat"], correctIndex: 0 },
            place: { choices: ["in the garage", "on the table or a tray", "in the shower"], correctIndex: 1 },
            goes_with: { choices: ["cups and a milk jug", "nails and a hammer", "a pillow"], correctIndex: 0 },
        },
        prewrittenHint: "You make a pot of tea in it to share.",
        firstSound: "t…",
    },
    bowl: {
        word: "bowl",
        aliases: ["cereal bowl", "soup bowl"],
        related: ["dish", "plate", "basin", "cup", "mug", "saucer", "pot", "pan"],
        featureWords: ["cereal", "soup", "eat", "round", "deep", "milk", "porridge", "ceramic", "salad", "fruit"],
        choices: {
            group: { choices: ["crockery", "a kitchen appliance", "a tool for cutting"], correctIndex: 0 },
            use: { choices: ["you toast bread in it", "you eat cereal or soup from it", "you sit on it"], correctIndex: 1 },
            action: { choices: ["it boils water", "it cuts paper", "it holds food to eat"], correctIndex: 2 },
            looks: { choices: ["round and open with a low rim", "square with two slots", "tall with a shade"], correctIndex: 0 },
            place: { choices: ["in the wardrobe", "in the cupboard or on the table", "in the garden"], correctIndex: 1 },
            goes_with: { choices: ["a spoon and cereal", "a pen and paper", "a bulb and a plug"], correctIndex: 0 },
        },
        prewrittenHint: "You pour your cereal and milk into it.",
        firstSound: "b…",
    },
    chair: {
        word: "chair",
        aliases: ["kitchen chair", "dining chair"],
        related: ["stool", "seat", "armchair", "sofa", "bench", "couch", "table", "recliner"],
        featureWords: ["sit", "sitting", "legs", "back", "wood", "rest", "cushion"],
        choices: {
            group: { choices: ["a piece of furniture", "a kitchen appliance", "cutlery"], correctIndex: 0 },
            use: { choices: ["you boil water in it", "you sit on it", "you cut paper with it"], correctIndex: 1 },
            action: { choices: ["it gives light", "it pops up toast", "it holds you up when you sit"], correctIndex: 2 },
            looks: { choices: ["four legs, a seat and a back", "a shiny jug with a spout", "two blades"], correctIndex: 0 },
            place: { choices: ["in the sink", "at the table", "in the cutlery drawer"], correctIndex: 1 },
            goes_with: { choices: ["a table and a cushion", "bread and butter", "tea bags"], correctIndex: 0 },
        },
        prewrittenHint: "You sit on it at the table.",
        firstSound: "ch…",
    },
    lamp: {
        word: "lamp",
        aliases: ["table lamp", "reading lamp"],
        related: ["light", "torch", "lantern", "bulb", "light bulb", "candle", "lampshade"],
        featureWords: ["bright", "shade", "switch", "plug", "dark", "read", "reading", "glow", "night"],
        choices: {
            group: { choices: ["something you drink from", "something that gives light", "a tool for cutting"], correctIndex: 1 },
            use: { choices: ["you turn it on to see in the dark", "you stir soup with it", "you make toast in it"], correctIndex: 0 },
            action: { choices: ["it boils water", "it snips paper", "it lights up the room"], correctIndex: 2 },
            looks: { choices: ["a stand with a shade on top", "a green mug with a handle", "a silver box with slots"], correctIndex: 0 },
            place: { choices: ["in the oven", "on a side table by the bed", "in the sink"], correctIndex: 1 },
            goes_with: { choices: ["a light bulb and a switch", "cereal and milk", "tea and biscuits"], correctIndex: 0 },
        },
        prewrittenHint: "You switch it on to read in the evening.",
        firstSound: "l…",
    },
};

/** Every catalog word, in catalog order (also the tag word-picker list). */
export const OBJECT_WORDS: string[] = Object.keys(OBJECTS);

/** Everyday words that are real vocabulary (never a neologism). */
export const COMMON_WORDS: string[] = [
    "yes", "no", "yeah", "okay", "ok", "hello", "hi", "thing", "things", "stuff", "what", "that", "this", "it", "one",
    "water", "tea", "coffee", "milk", "sugar", "bread", "food", "drink", "eat", "cook", "cooking", "make", "use", "help",
    "know", "think", "can", "cant", "dont", "word", "name", "sorry", "again", "morning", "breakfast", "lunch", "dinner",
    "kitchen", "home", "house", "room", "table", "sink", "cupboard", "drawer", "door", "window", "floor", "wall", "shelf",
    "big", "small", "little", "hot", "cold", "warm", "red", "green", "white", "black", "blue", "silver", "grey", "gray",
    "metal", "wood", "plastic", "glass", "round", "long", "short", "tall", "flat", "sharp", "heavy", "light", "new", "old",
    "good", "bad", "nice", "here", "there", "now", "later", "today", "tomorrow", "please", "thanks", "thank", "you", "me",
    "my", "mine", "your", "we", "they", "he", "she", "is", "was", "are", "the", "a", "an", "and", "or", "but", "not",
    "hand", "hands", "cup", "plate", "pan", "pot", "knife", "fork", "jug", "box", "bag", "paper", "pen",
];

/** Hesitation / filler tokens and phrases, ignored entirely. */
export const FILLER_WORDS: string[] = [
    "um", "umm", "uh", "uhh", "uhm", "er", "erm", "ah", "ahh", "hmm", "hm", "mm", "mmm", "oh", "well", "so", "like",
    "you know", "i mean", "let me think", "what is it", "whats it called", "what's it called", "hang on", "wait",
];

/**
 * "No response" vocabulary (apostrophes removed): an attempt whose every content token is in
 * this list ("I don't know", "no", "can't", "no idea", "I forget", "pass", "tip of my tongue")
 * is classified 'none'. Fillers are stripped before the check.
 */
export const NO_RESPONSE_WORDS: string[] = [
    "i", "im", "ive", "id", "dont", "do", "does", "not", "know", "knew", "dunno", "no", "nope", "nah", "idea",
    "sure", "forget", "forgot", "forgotten", "remember", "cant", "can", "cannot", "couldnt", "say", "it", "its",
    "think", "of", "but", "pass", "skip", "next", "give", "up", "clue", "stuck", "sorry", "what", "whats",
    "the", "word", "name", "gone", "lost", "tip", "tongue", "my", "on", "mind", "minds", "blank", "nothing",
    "help", "me", "again", "just", "really", "yet", "anymore", "hard", "difficult", "get", "find", "come", "coming",
];

export const DEFAULT_TODAY: string[] = ["kettle", "mug", "toaster", "spoon", "scissors"];
export const SAMPLE_TOMORROW: string[] = ["teapot", "bowl", "toaster", "mug", "scissors"];

// ---------------------------------------------------------------- tiny helpers

export function getObject(word: string): ObjectEntry | null {
    const key = (word || "").trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(OBJECTS, key) ? OBJECTS[key] : null;
}

export function isKnownObject(word: string): boolean {
    return getObject(word) !== null;
}

export function emptyPetals(): PetalMap {
    return { group: "", use: "", action: "", looks: "", place: "", goes_with: "" };
}

export function countFilled(petals: PetalMap): number {
    let n = 0;
    for (const id of PETAL_IDS) {
        if ((petals[id] || "").trim().length > 0) n++;
    }
    return n;
}

export function petalIndex(id: PetalId): number {
    return PETAL_IDS.indexOf(id);
}

export function isPetalId(value: string): value is PetalId {
    return (PETAL_IDS as readonly string[]).indexOf(value) >= 0;
}
