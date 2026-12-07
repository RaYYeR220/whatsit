// WhatsitAiPrompts.ts — PURE prompts, response schemas and request bodies for the AI layer.
//
// Owns: the attempt-classification and feature-check system prompts + JSON schemas, copied
// verbatim from eval/prompts/ (the exact text that was scored offline on real aphasic naming
// errors, eval/RESULTS.md), the shared generation config, the model choice, the Lens petal ->
// prompt category map, and the level-1 hint prompt (new; not part of the offline evaluation,
// guarded at runtime by a name-leak check in WhatsitGeminiLayer).
// Inputs: none. Must not: touch Lens globals, use enums/namespaces/decorators. If a prompt in
// eval/prompts/ changes, copy it here again unchanged and re-run the evaluation.

import type { PetalId, PetalMap } from "./WhatsitObjectData";

// ---------------------------------------------------------------- verbatim from eval/prompts/

/** eval/prompts/classify_attempt.system.txt (trimmed, as eval/classifiers/ai.ts sends it). */
export const CLASSIFY_SYSTEM = `You label one attempt to name an object, made by a person with aphasia during word-finding practice.

The user message is JSON: {"target": the object's name, "said": a speech-to-text transcript of the attempt}.
The transcript may include fillers (um, uh), articles (a, the), "it's a", plurals, capitals, punctuation and misspellings. Made-up words are spelled the way they sounded.

Labels:
- correct: they said the target word, ignoring the noise above.
- semantic: a real word or phrase related in meaning (same category, a part, its use, an associate, a description), e.g. "jug" or "teapot" for kettle. If it is related in meaning and also sounds similar, still choose semantic.
- phonological: sounds like the target but is not it. A real word or a made-up word that shares the stressed vowel, the first sound, the last sound, or two or more sounds with the target, e.g. "kennel", "cattle", "tettle" or "kebble" for kettle.
- neologism: a made-up word that shares little sound with the target, e.g. "blorvin" for kettle.
- unrelated: a real word with no link in meaning or sound to the target, e.g. "piano" for kettle.
- none: no real attempt: empty, only fillers, "I don't know", "can't", "no", "I forget" and similar.

Judge by sound, not spelling. Reply with JSON only: {"label": "<one label>"}`;

/** eval/prompts/classify_attempt.schema.json */
export const CLASSIFY_SCHEMA = {
    type: "OBJECT",
    properties: {
        label: {
            type: "STRING",
            enum: ["correct", "semantic", "phonological", "neologism", "unrelated", "none"],
        },
    },
    required: ["label"],
};

/** eval/prompts/check_feature.system.txt (trimmed). */
export const FEATURE_SYSTEM = `You check one feature that a person with aphasia said about an object during word-finding practice (semantic feature analysis).

The user message is JSON: {"object": the object's name, "petal": the kind of feature asked for, "said": a speech-to-text transcript}.
Petals: group (what kind of thing it is), use (what it is used for), action (what it does or what you do with it), properties (how it looks or feels, what it is made of, its parts), location (where you find it), association (what goes with it or what it reminds you of).
The transcript may be short, ungrammatical or misspelt, with fillers (um, uh).

fits = true if what they said is true or plausibly true of the object, even if it is only a word or two, loosely worded, or better suited to another petal.
fits = false only if it is clearly not true of this object, or nothing meaningful was said.

Reply with JSON only: {"fits": true} or {"fits": false}`;

/** eval/prompts/check_feature.schema.json */
export const FEATURE_SCHEMA = {
    type: "OBJECT",
    properties: {
        fits: { type: "BOOLEAN" },
    },
    required: ["fits"],
};

/** eval/prompts/generation_config.json */
export const GENERATION_CONFIG = {
    temperature: 0,
    maxOutputTokens: 32,
    responseMimeType: "application/json",
    thinkingConfig: { thinkingBudget: 0 },
};

/** eval/prompts/models.json */
export const MODELS = {
    primary: "gemini-2.5-flash-lite",
    fallback: "gemini-2.5-flash",
    timeoutMs: 3000,
};

// ---------------------------------------------------------------- labels and petal categories

export const AI_LABELS = ["correct", "semantic", "phonological", "neologism", "unrelated", "none"] as const;
export type AiLabel = (typeof AI_LABELS)[number];

/** Prompt petal categories (the McRae-style names the feature prompt was evaluated with). */
export type PromptPetal = "group" | "use" | "action" | "properties" | "location" | "association";

/** Lens petal id -> prompt category. */
export const PETAL_TO_PROMPT: Record<PetalId, PromptPetal> = {
    group: "group",
    use: "use",
    action: "action",
    looks: "properties",
    place: "location",
    goes_with: "association",
};

// ---------------------------------------------------------------- level-1 hint (new prompt)

/** Words the person's own features back as a naming cue. Not part of the offline evaluation. */
export const HINT_SYSTEM = `You word a gentle naming hint for a person with aphasia during word-finding practice (semantic feature analysis).

The user message is JSON: {"object": the object's name, "features": what the person said about it, keyed by kind (group, use, action, properties, location, association)}.

Give their own features back to them in one or two short, plain sentences, keeping their words where you can, then end with "It's a…". Speak to them as "you". Use at most 25 words.
Never say the object's name, any part of it, or its first sound. Do not add features they did not say. No praise, no questions.

Reply with JSON only: {"hint": "<the hint>"}`;

export const HINT_SCHEMA = {
    type: "OBJECT",
    properties: {
        hint: { type: "STRING" },
    },
    required: ["hint"],
};

/** Same settings as the evaluated config, with room for one or two sentences. */
export const HINT_GENERATION_CONFIG = {
    temperature: 0,
    maxOutputTokens: 96,
    responseMimeType: "application/json",
    thinkingConfig: { thinkingBudget: 0 },
};

// ---------------------------------------------------------------- request bodies

export type GeminiBody = {
    systemInstruction: { parts: { text: string }[] };
    contents: { role: string; parts: { text: string }[] }[];
    generationConfig: { [key: string]: any };
};

function body(system: string, user: unknown, config: Record<string, unknown>, schema: unknown): GeminiBody {
    const gen: Record<string, unknown> = {};
    for (const k of Object.keys(config)) gen[k] = config[k];
    gen.responseSchema = schema;
    return {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: JSON.stringify(user) }] }],
        generationConfig: gen,
    };
}

/** Same shape as eval/classifiers/ai.ts namingRequestBody. */
export function classifyRequestBody(target: string, said: string): GeminiBody {
    return body(CLASSIFY_SYSTEM, { target: target, said: said }, GENERATION_CONFIG, CLASSIFY_SCHEMA);
}

/** Same shape as eval/classifiers/ai.ts featureRequestBody (petal already mapped). */
export function featureRequestBody(object: string, petal: PromptPetal, said: string): GeminiBody {
    return body(FEATURE_SYSTEM, { object: object, petal: petal, said: said }, GENERATION_CONFIG, FEATURE_SCHEMA);
}

/** Filled petals only, keyed by prompt category; null when nothing is filled. */
export function promptFeatures(petals: PetalMap): Record<string, string> | null {
    const out: Record<string, string> = {};
    let n = 0;
    for (const id of Object.keys(PETAL_TO_PROMPT) as PetalId[]) {
        const v = petals && typeof petals[id] === "string" ? petals[id].trim() : "";
        if (v.length === 0) continue;
        out[PETAL_TO_PROMPT[id]] = v;
        n++;
    }
    return n > 0 ? out : null;
}

export function hintRequestBody(object: string, features: Record<string, string>): GeminiBody {
    return body(HINT_SYSTEM, { object: object, features: features }, HINT_GENERATION_CONFIG, HINT_SCHEMA);
}

// ---------------------------------------------------------------- response parsing (as eval/classifiers/ai.ts)

function parseJson(text: string): unknown {
    const t = (text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    try {
        return JSON.parse(t);
    } catch {
        return null;
    }
}

export function parseLabel(text: string): AiLabel | null {
    const o = parseJson(text) as { label?: unknown } | null;
    const l = o && typeof o.label === "string" ? o.label.trim().toLowerCase() : "";
    return (AI_LABELS as readonly string[]).indexOf(l) >= 0 ? (l as AiLabel) : null;
}

export function parseFits(text: string): boolean | null {
    const o = parseJson(text) as { fits?: unknown } | null;
    return o && typeof o.fits === "boolean" ? o.fits : null;
}

export function parseHint(text: string): string | null {
    const o = parseJson(text) as { hint?: unknown } | null;
    const h = o && typeof o.hint === "string" ? o.hint.trim() : "";
    return h.length > 0 ? h : null;
}
