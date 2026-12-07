// WhatsitHintEngine.ts — PURE 3-level naming hint ladder for Whatsit (SFA practice).
//
// Owns: the miss-count -> hint-level mapping, the level -> NameCard icon kind
// mapping, petal-clause framing (petalSentence), the "You said: … It's a…"
// template hint built from the user's own petals, the AI hint seam
// (HintAiProvider) with a timeout race and template/prewritten fallbacks, and the
// short warm feedback line shown next to "I heard" (attemptFeedback).
// Inputs: none (pure module). The caller injects a DelayFn so this file never
// touches a timer global; a later Gemini layer plugs in via setAiProvider().
// Must not: touch any Lens global (vec3, print, global.*, require, setTimeout),
// use enums/namespaces/decorators/constructor parameter properties, or reject
// from getHint(). Runs under Node 24 type stripping.

import type { AttemptKind, Hint, HintKind, HintLevel, ObjectEntry, PetalId, PetalMap } from "./WhatsitObjectData";
import { getObject } from "./WhatsitObjectData";

export type { Hint, HintSource, HintLevel, HintKind } from "./WhatsitObjectData";

// ---------------------------------------------------------------- AI seam

export interface HintAiProvider {
    readonly name: string;
    getHint(word: string, petals: PetalMap): Promise<string | null>;
}

/** Default provider: always resolves null, so the ladder falls to the template. */
export class StubAiHintProvider implements HintAiProvider {
    readonly name: string = "stub";

    getHint(_word: string, _petals: PetalMap): Promise<string | null> {
        return Promise.resolve(null);
    }
}

export type DelayFn = (ms: number) => Promise<void>;
export type HintEngineOptions = { ai?: HintAiProvider | null; timeoutMs?: number; delay: DelayFn };

const DEFAULT_TIMEOUT_MS = 3000;
const GENERIC_LEVEL1_HINT = "Think about what you do with it.";
const ELLIPSIS = "…";

/** Template order: most useful naming cues first. */
const TEMPLATE_ORDER: PetalId[] = ["use", "action", "place", "group", "looks", "goes_with"];

const USE_PREFIXES = ["you ", "we ", "i ", "people ", "used ", "for ", "to "];
const PLACE_PREFIXES = ["by ", "in ", "on ", "next ", "near ", "under ", "beside ", "at "];

// ---------------------------------------------------------------- pure helpers

function startsWithAny(lower: string, prefixes: string[]): boolean {
    for (const p of prefixes) {
        if (lower.indexOf(p) === 0) return true;
    }
    return false;
}

function capitalizeFirst(s: string): string {
    if (s.length === 0) return s;
    return s.charAt(0).toUpperCase() + s.slice(1);
}

function cleanPetalText(text: string): string {
    const raw = typeof text === "string" ? text : "";
    return raw.trim().replace(/[.!?]+$/, "").trim();
}

function petalText(petals: PetalMap, id: PetalId): string {
    if (!petals) return "";
    const v = petals[id];
    return typeof v === "string" ? v.trim() : "";
}

function prewrittenLevel1(entry: ObjectEntry | null): Hint {
    return {
        text: entry ? entry.prewrittenHint : GENERIC_LEVEL1_HINT,
        source: "prewritten",
        level: 1,
    };
}

function sanitizeTimeout(ms: number | undefined, fallback: number): number {
    if (typeof ms !== "number" || !isFinite(ms) || ms < 0) return fallback;
    return ms;
}

// ---------------------------------------------------------------- ladder mapping

/** clamp(floor(missCount), 1, 3); NaN -> 1. */
export function levelForMiss(missCount: number): HintLevel {
    const n = Math.floor(Number(missCount));
    if (Number.isNaN(n) || n <= 1) return 1;
    if (n >= 3) return 3;
    return 2;
}

/** 1 -> "words", 2 -> "sound", 3 -> "listen". */
export function hintKindForLevel(level: HintLevel): HintKind {
    if (level === 3) return "listen";
    if (level === 2) return "sound";
    return "words";
}

// ---------------------------------------------------------------- feedback line

/**
 * Short, calm feedback for a naming miss, shown next to "I heard": semantic -> "close in
 * meaning", phonological -> "sounds close". Neologism / unrelated / none (and correct) get
 * no judgement — "" — so only the hint speaks.
 */
export function attemptFeedback(kind: AttemptKind | string): string {
    if (kind === "semantic") return "close in meaning";
    if (kind === "phonological") return "sounds close";
    return "";
}

/** Longest hint line (chars) that still fits the name card's 3-line hint row with the feedback. */
export const HINT_LINE_MAX_CHARS = 100;

/**
 * The hint line as shown on the name card: "Close in meaning. <hint>" when there is feedback
 * and it still fits HINT_LINE_MAX_CHARS, otherwise the hint alone (the hint never gets cut).
 */
export function hintWithFeedback(hintText: string, feedback: string, maxChars: number = HINT_LINE_MAX_CHARS): string {
    const hint = typeof hintText === "string" ? hintText : "";
    const fb = typeof feedback === "string" ? feedback.trim() : "";
    if (fb.length === 0) return hint;
    const line = capitalizeFirst(fb) + ". " + hint;
    return line.length <= maxChars ? line : hint;
}

// ---------------------------------------------------------------- template hint

/** Frames one petal's text as a clause (no trailing period). */
export function petalSentence(id: PetalId, text: string): string {
    const t = cleanPetalText(text);
    const lower = t.toLowerCase();
    switch (id) {
        case "use":
            return startsWithAny(lower, USE_PREFIXES) ? t : "it's used for " + t;
        case "action":
            return lower.indexOf("it ") === 0 ? t : "it " + t;
        case "place":
            if (lower.indexOf("it ") === 0) return t;
            if (startsWithAny(lower, PLACE_PREFIXES)) return "it lives " + t;
            return t;
        case "group":
            if (lower.indexOf("it") === 0) return t;
            if (lower.indexOf("a ") === 0 || lower.indexOf("an ") === 0) return "it's " + t;
            return "it's a kind of " + t;
        case "looks":
            return lower.indexOf("it") === 0 ? t : "it looks " + t;
        case "goes_with":
            return lower.indexOf("it") === 0 ? t : "it goes with " + t;
        default:
            return t;
    }
}

/** "You said: <clause>. <Clause>. It's a…" from the filled petals; null when none are filled. */
export function buildTemplateHint(petals: PetalMap): string | null {
    const filled: PetalId[] = [];
    for (const id of TEMPLATE_ORDER) {
        if (petalText(petals, id).length > 0) filled.push(id);
    }
    if (filled.length === 0) return null;
    const parts = filled.map((id) => petalSentence(id, petalText(petals, id)));
    const body = parts.map((p, i) => (i === 0 ? p : capitalizeFirst(p)) + ".").join(" ");
    return "You said: " + body + " It's a" + ELLIPSIS;
}

// ---------------------------------------------------------------- engine

export class HintEngine {
    private ai: HintAiProvider | null;
    private timeoutMs: number;
    private readonly delay: DelayFn;

    constructor(opts: HintEngineOptions) {
        const o: HintEngineOptions = opts || ({ delay: () => Promise.resolve() } as HintEngineOptions);
        this.ai = o.ai === undefined ? new StubAiHintProvider() : o.ai;
        this.timeoutMs = sanitizeTimeout(o.timeoutMs ?? DEFAULT_TIMEOUT_MS, DEFAULT_TIMEOUT_MS);
        // A missing delay degrades to an immediate timeout rather than an unbounded wait.
        this.delay = typeof o.delay === "function" ? o.delay : () => Promise.resolve();
    }

    setAiProvider(provider: HintAiProvider | null): void {
        this.ai = provider === undefined ? null : provider;
    }

    getAiProvider(): HintAiProvider | null {
        return this.ai;
    }

    setTimeoutMs(ms: number): void {
        this.timeoutMs = sanitizeTimeout(ms, this.timeoutMs);
    }

    getTimeoutMs(): number {
        return this.timeoutMs;
    }

    /** Never rejects. Level 1 = AI -> template -> prewritten; 2 = first sound; 3 = listen. */
    async getHint(word: string, petals: PetalMap, missCount: number): Promise<Hint> {
        const w = typeof word === "string" ? word.trim() : "";
        let entry: ObjectEntry | null = null;
        try {
            entry = getObject(w);
            const level = levelForMiss(missCount);

            if (level === 3) {
                return { text: `Listen: ${w}`, source: "prewritten", level: 3 };
            }
            if (level === 2) {
                const sound = entry ? entry.firstSound : w.charAt(0) + ELLIPSIS;
                return { text: `It starts with "${sound}"`, source: "prewritten", level: 2 };
            }

            const aiText = await this.askAi(w, petals);
            if (typeof aiText === "string" && aiText.trim().length > 0) {
                return { text: aiText.trim(), source: "ai", level: 1 };
            }

            const template = buildTemplateHint(petals);
            if (template !== null) {
                return { text: template, source: "template", level: 1 };
            }

            return prewrittenLevel1(entry);
        } catch {
            return prewrittenLevel1(entry);
        }
    }

    /** Races the provider against delay(timeoutMs); any throw, rejection or timeout -> null. */
    private async askAi(word: string, petals: PetalMap): Promise<string | null> {
        const ai = this.ai;
        if (!ai) return null;

        let aiPromise: Promise<string | null>;
        try {
            aiPromise = Promise.resolve(ai.getHint(word, petals)).catch(() => null);
        } catch {
            return null;
        }

        let timeoutPromise: Promise<null>;
        try {
            timeoutPromise = Promise.resolve(this.delay(this.timeoutMs)).then(
                () => null,
                () => null,
            );
        } catch {
            timeoutPromise = Promise.resolve(null);
        }

        try {
            const result = await Promise.race([aiPromise, timeoutPromise]);
            return typeof result === "string" ? result : null;
        } catch {
            return null;
        }
    }
}
