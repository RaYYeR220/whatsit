// WhatsitClassifyAttempt.ts — PURE local attempt classifier + feature-petal guesser.
//
// Owns: text normalisation (normalise / stripFillers / contentTokens / wordCount),
// name-candidate extraction from a spoken sentence, the sound/spelling similarity
// helpers (firstSoundKey, editDistance, consonantSkeleton, skeletonOverlap), the
// naming-attempt classifier (correct / semantic / phonological / neologism / unrelated /
// none), the no-response test ('none' = no response ONLY), the "is this short utterance a
// feature of the target?" test used by routing, and the guess of which SFA feature petal a
// spoken sentence belongs to.
// Size reason (~440 lines): normalisation, similarity, vocabulary caches, classifier and
// feature tests share private helpers and caches; splitting them adds cross-module state.
// Inputs: none (pure module; data comes from WhatsitObjectData).
// Must not: touch any Lens global (vec3, print, global.*, require), use
// enums/namespaces/decorators/parameter properties, or hold scene state.
// Runs under Node 24 type stripping (Tests/node imports it directly).

import { OBJECTS, OBJECT_WORDS, PETAL_IDS, COMMON_WORDS, FILLER_WORDS, NO_RESPONSE_WORDS, getObject } from "./WhatsitObjectData";
import type { AttemptKind, PetalId, ObjectEntry } from "./WhatsitObjectData";

export type { AttemptKind } from "./WhatsitObjectData";

// ---------------------------------------------------------------- normalisation

export function normalise(text: string): string {
    let s = (text === null || text === undefined ? "" : String(text)).toLowerCase();
    s = s.replace(/[‘’]/g, "'");
    s = s.replace(/[^a-z0-9' ]/g, " ");
    s = s.replace(/ +/g, " ").trim();
    return s;
}

let fillerCache: string[] | null = null;

function sortedFillers(): string[] {
    if (fillerCache !== null) return fillerCache;
    const list: string[] = [];
    for (const raw of FILLER_WORDS) {
        const f = normalise(raw);
        if (f.length > 0 && list.indexOf(f) < 0) list.push(f);
    }
    // Multi-word phrases first, then longest first.
    list.sort((a, b) => {
        const wa = a.split(" ").length;
        const wb = b.split(" ").length;
        if (wa !== wb) return wb - wa;
        return b.length - a.length;
    });
    fillerCache = list;
    return list;
}

function collapse(s: string): string {
    return s.replace(/ +/g, " ").trim();
}

export function stripFillers(text: string): string {
    let padded = " " + normalise(text) + " ";
    for (const f of sortedFillers()) {
        const needle = " " + f + " ";
        while (padded.indexOf(needle) >= 0) {
            padded = padded.split(needle).join(" ");
        }
    }
    return collapse(padded);
}

export function isFillerOnly(text: string): boolean {
    return stripFillers(text) === "";
}

export function contentTokens(text: string): string[] {
    return stripFillers(text)
        .split(" ")
        .filter((t) => t.length > 0);
}

export function wordCount(text: string): number {
    return contentTokens(text).length;
}

// ---------------------------------------------------------------- name candidate

const LEADING_FRAMES: string[] = [
    "i think it's a", "i think its a", "i think it's", "i think",
    "it's an", "it's a", "its an", "its a", "it is an", "it is a",
    "that's a", "thats a", "that is a", "this is a", "is it a", "is it an",
    "it's the", "it's", "its", "the", "a", "an", "my",
];

const TRAILING_FRAMES: string[] = ["i think", "maybe"];

export function nameCandidate(said: string): string {
    let phrase = stripFillers(said);
    let changed = true;
    while (changed && phrase.length > 0) {
        changed = false;
        for (const p of LEADING_FRAMES) {
            if (phrase === p) {
                phrase = "";
                changed = true;
                break;
            }
            if (phrase.startsWith(p + " ")) {
                phrase = phrase.slice(p.length + 1).trim();
                changed = true;
                break;
            }
        }
        if (changed) continue;
        for (const p of TRAILING_FRAMES) {
            if (phrase === p) {
                phrase = "";
                changed = true;
                break;
            }
            if (phrase.endsWith(" " + p)) {
                phrase = phrase.slice(0, phrase.length - p.length - 1).trim();
                changed = true;
                break;
            }
        }
    }
    return phrase.trim();
}

// ---------------------------------------------------------------- similarity helpers

export function firstSoundKey(word: string): string {
    const w = (word === null || word === undefined ? "" : String(word)).trim().toLowerCase();
    if (w.length === 0) return "";
    const two = w.slice(0, 2);
    if (two === "ch" || two === "sh" || two === "th") return two;
    if (two === "ph") return "f";
    if (two === "wh") return "w";
    if (two === "kn") return "n";
    const c0 = w.charAt(0);
    if (c0 === "c") {
        const c1 = w.charAt(1);
        return c1 === "e" || c1 === "i" || c1 === "y" ? "s" : "k";
    }
    if (c0 === "q") return "k";
    return c0;
}

export function editDistance(a: string, b: string): number {
    const s = a || "";
    const t = b || "";
    if (s === t) return 0;
    if (s.length === 0) return t.length;
    if (t.length === 0) return s.length;
    let prev: number[] = [];
    for (let j = 0; j <= t.length; j++) prev.push(j);
    for (let i = 1; i <= s.length; i++) {
        const cur: number[] = [i];
        for (let j = 1; j <= t.length; j++) {
            const cost = s.charAt(i - 1) === t.charAt(j - 1) ? 0 : 1;
            cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost));
        }
        prev = cur;
    }
    return prev[t.length];
}

export function consonantSkeleton(word: string): string {
    return (word || "").toLowerCase().replace(/[^a-z]/g, "").replace(/[aeiouy]/g, "");
}

function lcsLength(a: string, b: string): number {
    if (a.length === 0 || b.length === 0) return 0;
    let prev: number[] = [];
    for (let j = 0; j <= b.length; j++) prev.push(0);
    for (let i = 1; i <= a.length; i++) {
        const cur: number[] = [0];
        for (let j = 1; j <= b.length; j++) {
            if (a.charAt(i - 1) === b.charAt(j - 1)) cur.push(prev[j - 1] + 1);
            else cur.push(Math.max(prev[j], cur[j - 1]));
        }
        prev = cur;
    }
    return prev[b.length];
}

export function skeletonOverlap(a: string, b: string): number {
    const sa = consonantSkeleton(a);
    const sb = consonantSkeleton(b);
    if (sa.length === 0 || sb.length === 0) return 0;
    return lcsLength(sa, sb) / Math.max(sa.length, sb.length);
}

// ---------------------------------------------------------------- known vocabulary

let knownCache: Set<string> | null = null;

function addTokens(set: Set<string>, text: string): void {
    for (const tok of normalise(text).split(" ")) {
        if (tok.length > 0) set.add(tok);
    }
}

function knownWords(): Set<string> {
    if (knownCache !== null) return knownCache;
    const set = new Set<string>();
    for (const w of COMMON_WORDS) addTokens(set, w);
    for (const key of OBJECT_WORDS) {
        const entry: ObjectEntry = OBJECTS[key];
        addTokens(set, key);
        addTokens(set, entry.word);
        for (const f of entry.featureWords) addTokens(set, f);
        for (const a of entry.aliases) addTokens(set, a);
        for (const r of entry.related) addTokens(set, r);
        for (const id of PETAL_IDS) {
            const pc = entry.choices[id];
            if (!pc) continue;
            for (const c of pc.choices) addTokens(set, c);
        }
    }
    knownCache = set;
    return set;
}

// ---------------------------------------------------------------- plural variants

function singularVariants(phrase: string): string[] {
    const out: string[] = [phrase];
    if (phrase.endsWith("s")) {
        const v = phrase.slice(0, -1).trim();
        if (v.length > 0 && out.indexOf(v) < 0) out.push(v);
    }
    if (phrase.endsWith("es")) {
        const v = phrase.slice(0, -2).trim();
        if (v.length > 0 && out.indexOf(v) < 0) out.push(v);
    }
    return out;
}

// ---------------------------------------------------------------- no response

let noResponseCache: Set<string> | null = null;

function noResponseWords(): Set<string> {
    if (noResponseCache !== null) return noResponseCache;
    const set = new Set<string>();
    for (const w of NO_RESPONSE_WORDS) {
        const k = w.toLowerCase().replace(/'/g, "").trim();
        if (k.length > 0) set.add(k);
    }
    noResponseCache = set;
    return set;
}

/**
 * True when `said` carries no attempt at all: empty, fillers only, or only no-response words
 * ("I don't know", "no", "can't", "no idea", "I forget", "pass", "it's on the tip of my tongue").
 */
export function isNoResponse(said: string): boolean {
    const tokens = contentTokens(said);
    if (tokens.length === 0) return true;
    const words = noResponseWords();
    for (const raw of tokens) {
        const w = raw.replace(/'/g, "");
        if (w.length > 0 && !words.has(w)) return false;
    }
    return true;
}

// ---------------------------------------------------------------- classifier

/**
 * correct | semantic | phonological | neologism | unrelated | none.
 * 'none' means no response only (empty, fillers, "I don't know", "no", "can't"); a real word
 * that is neither the target, nor related, nor sound-alike is 'unrelated' ("sofa" for kettle).
 */
export function classifyAttempt(target: string, said: string): AttemptKind {
    // 1. target, entry, name candidate
    const t = (target === null || target === undefined ? "" : String(target)).trim().toLowerCase();
    const entry = getObject(t);
    const phrase = nameCandidate(said);
    if (phrase === "") return "none";

    // 2. correct
    const names: string[] = [t];
    if (entry) {
        for (const a of entry.aliases) names.push(normalise(a));
    }
    const variants = singularVariants(phrase);
    for (const v of variants) {
        if (names.indexOf(v) >= 0) return "correct";
    }
    const paddedSaid = " " + normalise(said) + " ";
    for (const n of names) {
        if (n.length > 0 && paddedSaid.indexOf(" " + n + " ") >= 0) return "correct";
    }

    // 2b. no response ("I don't know", "no", "can't", ...) — after correct, before any similarity test
    if (isNoResponse(phrase)) return "none";

    // 3. semantic
    if (entry) {
        const related = entry.related.map((r) => normalise(r));
        for (const v of variants) {
            if (related.indexOf(v) >= 0) return "semantic";
        }
    }
    for (const key of OBJECT_WORDS) {
        if (key === t) continue;
        const other = OBJECTS[key];
        const otherNames: string[] = [key];
        for (const a of other.aliases) otherNames.push(normalise(a));
        for (const v of variants) {
            if (otherNames.indexOf(v) >= 0) return "semantic";
        }
    }

    // 4. phonological
    const tokens = phrase.split(" ").filter((x) => x.length > 0);
    if (tokens.length <= 2 && t.length > 0) {
        const tKey = firstSoundKey(t);
        const maxEdits = Math.ceil(t.length / 2);
        for (const w of tokens) {
            if (w === t) continue;
            if (firstSoundKey(w) !== tKey) continue;
            if (editDistance(w, t) <= maxEdits || skeletonOverlap(w, t) >= 0.5) return "phonological";
        }
    }

    // 5. every token is known vocabulary -> a real word with no link to the target
    const known = knownWords();
    let unknown = 0;
    for (const w of tokens) {
        if (!known.has(w)) unknown++;
    }
    if (unknown === 0) return "unrelated";

    // 6. a short attempt with a non-word in it -> neologism ("flimbar", "big flimbar")
    if (tokens.length <= 2 || unknown === tokens.length) return "neologism";

    // 7. a longer phrase mixing real and unknown words: real speech, not the target
    return "unrelated";
}

// ---------------------------------------------------------------- feature-like test (routing)

const featureVocabCache: Record<string, Set<string>> = {};

function featureVocab(entry: ObjectEntry): Set<string> {
    const cached = featureVocabCache[entry.word];
    if (cached) return cached;
    const set = new Set<string>();
    for (const f of entry.featureWords) {
        for (const w of featureContentWords(f)) set.add(w);
    }
    for (const id of PETAL_IDS) {
        const pc = entry.choices[id];
        if (!pc) continue;
        for (const w of featureContentWords(pc.choices[pc.correctIndex] || "")) set.add(w);
    }
    featureVocabCache[entry.word] = set;
    return set;
}

/**
 * True when a short utterance names a feature of the target ("hot water", "tea", "the sink"
 * for kettle) rather than a name: any content word is one of the target's feature words or a
 * word of one of its correct petal choices. Routing sends such an 'unrelated' attempt to a
 * petal instead of counting it as a naming miss.
 */
export function isFeatureLike(target: string, said: string): boolean {
    const entry = getObject(target);
    if (!entry) return false;
    const vocab = featureVocab(entry);
    for (const w of featureContentWords(said)) {
        if (vocab.has(w)) return true;
    }
    return false;
}

// ---------------------------------------------------------------- feature petal guess

const STOPWORDS: string[] = [
    "you", "it", "its", "it's", "in", "the", "a", "an", "is", "of", "to", "for", "with", "and", "on", "by",
    "i", "my", "we", "that", "this", "do", "does", "can", "use", "used", "your", "at", "up", "from", "or",
    "be", "are", "was", "one", "thing", "some", "them", "they", "he", "she", "what", "there", "just",
];

function featureContentWords(text: string): string[] {
    const out: string[] = [];
    for (const raw of contentTokens(text)) {
        const w = raw.replace(/'/g, "");
        if (w.length === 0) continue;
        if (STOPWORDS.indexOf(w) >= 0) continue;
        out.push(w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);
    }
    return out;
}

type CueGroup = { id: PetalId; cues: string[] };

const CUE_GROUPS: CueGroup[] = [
    { id: "goes_with", cues: ["goes with", "go with", "with a", "and a", "together"] },
    { id: "use", cues: ["used to", "used for", "use it", "you use", "for making", "to make"] },
    { id: "action", cues: ["it makes", "it boils", "it cuts", "it heats", "it pours", "it holds", "it lights", "it pops", "it does"] },
    { id: "place", cues: ["by the", "next to", "in the", "on the", "lives", "kept", "keep it", "where", "near", "under", "beside"] },
    { id: "group", cues: ["kind of", "type of", "sort of"] },
    { id: "looks", cues: ["looks", "look like", "colour", "color", "shiny", "round", "made of", "metal", "silver", "green", "white", "big", "small", "tall"] },
];

export function guessFeaturePetal(word: string, text: string): PetalId | null {
    // 2. score against the object's correct choice per petal
    const entry = getObject(word);
    if (entry) {
        const said = featureContentWords(text);
        let bestId: PetalId | null = null;
        let bestScore = 0;
        for (const id of PETAL_IDS) {
            const pc = entry.choices[id];
            if (!pc) continue;
            const correctText = pc.choices[pc.correctIndex] || "";
            const correctWords = featureContentWords(correctText);
            let score = 0;
            for (const w of said) {
                if (correctWords.indexOf(w) >= 0) score++;
            }
            if (score > bestScore) {
                bestScore = score;
                bestId = id;
            }
        }
        if (bestId !== null && bestScore > 0) return bestId;
    }

    // 3. cue phrases, first matching group wins
    const hay = " " + normalise(text) + " ";
    for (const group of CUE_GROUPS) {
        for (const cue of group.cues) {
            if (hay.indexOf(" " + cue + " ") >= 0) return group.id;
        }
    }

    // 4. no idea
    return null;
}
