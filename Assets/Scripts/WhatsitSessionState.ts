// WhatsitSessionState.ts — PURE single owner of Whatsit practice state.
//
// Owns: the practice phase machine (idle -> petals -> naming -> found / complete),
// the active word, the six SFA petals + current petal, the name card / heard text
// (+ its feedback: "close in meaning" / "sounds close" / ""), miss count, current hint, found / skipped history, the target list, tag mode,
// gaze-dot words + positions, and the last attempt / sfx / spoken word. Produces
// the LEAF read model via snapshot() (deep copies only).
// Size reason (~400 lines): one flat state owner + its deep-copying read model; splitting
// it would split the single source of truth LEAF reads.
// Inputs: none (constructor takes an optional target list; everything else is
// pushed in by WhatsitMain / the controllers through the methods below).
// Must not: touch any Lens global (vec3, print, global.*, require, script), import
// a ScriptComponent, use enums/namespaces/decorators/parameter properties, or
// hand out a live reference to internal arrays/objects. Runs under Node 24.

import { PETAL_IDS, emptyPetals, countFilled } from "./WhatsitObjectData";
import type { PetalId, PetalMap, Hint, HintSource, AttemptRecord, Vec3 } from "./WhatsitObjectData";

export type Phase = "idle" | "petals" | "naming" | "found" | "complete";

export type WhatsitStateSnapshot = {
    phase: Phase;
    activeWord: string | null;
    currentPetal: PetalId | null;
    petals: PetalMap;
    petalsFilled: number;
    /** phase === "petals" || phase === "naming" */
    wheelOpen: boolean;
    nameCardVisible: boolean;
    heard: string;
    /** Feedback shown with the last naming miss: "close in meaning" | "sounds close" | "" (no judgement). */
    heardFeedback: string;
    missCount: number;
    /** 0 = none */
    hintLevel: number;
    hintText: string;
    hintSource: HintSource | null;
    foundWords: string[];
    skippedWords: string[];
    progressFound: number;
    progressTotal: number;
    targets: string[];
    dotWords: string[];
    dotPositions: Record<string, Vec3>;
    tagMode: boolean;
    lastAttempt: AttemptRecord | null;
    lastSfx: string;
    lastSpoken: string;
};

function norm(word: string): string {
    return (word || "").trim().toLowerCase();
}

function copyPetals(p: PetalMap): PetalMap {
    const out = emptyPetals();
    for (const id of PETAL_IDS) out[id] = p[id] || "";
    return out;
}

function copyVec3(v: Vec3): Vec3 {
    return { x: v.x, y: v.y, z: v.z };
}

function copyPositions(src: Record<string, Vec3>): Record<string, Vec3> {
    const out: Record<string, Vec3> = {};
    for (const key of Object.keys(src)) {
        const v = src[key];
        if (v) out[key] = copyVec3(v);
    }
    return out;
}

function copyAttempt(r: AttemptRecord | null): AttemptRecord | null {
    if (!r) return null;
    return {
        word: r.word,
        said: r.said,
        kind: r.kind,
        hint_level: r.hint_level,
        hint_source: r.hint_source,
        petals_filled: r.petals_filled,
    };
}

export class SessionState {
    private phase: Phase = "idle";
    private activeWord: string | null = null;
    private currentPetal: PetalId | null = null;
    private currentPetalExplicit = false;
    private petals: PetalMap = emptyPetals();
    private nameCardVisible = false;
    private heard = "";
    private heardFeedback = "";
    private missCount = 0;
    private hintLevel = 0;
    private hintText = "";
    private hintSource: HintSource | null = null;
    private found: Set<string> = new Set<string>();
    private skipped: Set<string> = new Set<string>();
    private targets: string[] = [];
    private tagMode = false;
    private dotWords: string[] = [];
    private dotPositions: Record<string, Vec3> = {};
    private lastAttempt: AttemptRecord | null = null;
    private lastSfx = "";
    private lastSpoken = "";

    constructor(targets?: string[]) {
        if (targets) this.setTargets(targets);
    }

    // ------------------------------------------------------------ targets

    setTargets(words: string[]): void {
        const next: string[] = [];
        for (const raw of words || []) {
            const w = norm(raw);
            if (w.length > 0 && next.indexOf(w) < 0) next.push(w);
        }
        this.targets = next;
        if (!this.activeWord) {
            this.phase = this.allResolved() ? "complete" : (this.phase === "complete" ? "idle" : this.phase);
        }
    }

    getTargets(): string[] {
        return this.targets.slice();
    }

    // ------------------------------------------------------------ session flow

    open(word: string): void {
        this.activeWord = norm(word);
        this.phase = "petals";
        this.petals = emptyPetals();
        this.currentPetal = null;
        this.currentPetalExplicit = false;
        this.missCount = 0;
        this.clearHint();
        this.heard = "";
        this.heardFeedback = "";
        this.nameCardVisible = false;
    }

    close(): void {
        this.activeWord = null;
        this.currentPetal = null;
        this.currentPetalExplicit = false;
        this.nameCardVisible = false;
        this.heard = "";
        this.heardFeedback = "";
        this.clearHint();
        this.missCount = 0;
        this.petals = emptyPetals();
        this.phase = this.allResolved() ? "complete" : "idle";
    }

    getPhase(): Phase {
        return this.phase;
    }

    getActiveWord(): string | null {
        return this.activeWord;
    }

    isPractising(): boolean {
        return this.phase === "petals" || this.phase === "naming";
    }

    // ------------------------------------------------------------ petals

    setCurrentPetal(id: PetalId | null, explicit: boolean): void {
        this.currentPetal = id;
        this.currentPetalExplicit = id === null ? false : !!explicit;
    }

    getCurrentPetal(): PetalId | null {
        return this.currentPetal;
    }

    isCurrentPetalExplicit(): boolean {
        return this.currentPetalExplicit;
    }

    fillPetal(id: PetalId, text: string): void {
        this.petals[id] = (text || "").trim();
        if (this.currentPetal === id && this.currentPetalExplicit) this.currentPetalExplicit = false;
    }

    getPetals(): PetalMap {
        return copyPetals(this.petals);
    }

    petalsFilled(): number {
        return countFilled(this.petals);
    }

    firstEmptyPetal(): PetalId | null {
        for (const id of PETAL_IDS) {
            if ((this.petals[id] || "").trim().length === 0) return id;
        }
        return null;
    }

    // ------------------------------------------------------------ naming

    showNaming(): void {
        this.nameCardVisible = true;
        if (this.phase === "petals") this.phase = "naming";
    }

    isNameCardVisible(): boolean {
        return this.nameCardVisible;
    }

    setHeard(text: string): void {
        this.heard = text || "";
    }

    getHeard(): string {
        return this.heard;
    }

    setHeardFeedback(text: string): void {
        this.heardFeedback = text || "";
    }

    getHeardFeedback(): string {
        return this.heardFeedback;
    }

    registerMiss(): number {
        this.missCount += 1;
        return this.missCount;
    }

    getMissCount(): number {
        return this.missCount;
    }

    // ------------------------------------------------------------ hints

    setHint(hint: Hint | null): void {
        if (!hint) {
            this.clearHint();
            return;
        }
        this.hintLevel = hint.level;
        this.hintText = hint.text || "";
        this.hintSource = hint.source;
    }

    getHintLevel(): number {
        return this.hintLevel;
    }

    getHintText(): string {
        return this.hintText;
    }

    getHintSource(): HintSource | null {
        return this.hintSource;
    }

    private clearHint(): void {
        this.hintLevel = 0;
        this.hintText = "";
        this.hintSource = null;
    }

    // ------------------------------------------------------------ found / skipped

    markFound(word: string): void {
        const w = norm(word);
        if (w.length === 0) return;
        this.found.add(w);
        this.skipped.delete(w);
        if (w === this.activeWord) this.phase = "found";
    }

    markSkipped(word: string): void {
        const w = norm(word);
        if (w.length === 0) return;
        if (!this.found.has(w)) this.skipped.add(w);
    }

    isFound(word: string): boolean {
        return this.found.has(norm(word));
    }

    isSkipped(word: string): boolean {
        return this.skipped.has(norm(word));
    }

    isResolved(word: string): boolean {
        const w = norm(word);
        return this.found.has(w) || this.skipped.has(w);
    }

    getFoundWords(): string[] {
        return Array.from(this.found);
    }

    getSkippedWords(): string[] {
        return Array.from(this.skipped);
    }

    nextTarget(): string | null {
        for (const t of this.targets) {
            if (t === this.activeWord) continue;
            if (this.found.has(t) || this.skipped.has(t)) continue;
            return t;
        }
        return null;
    }

    progress(): { found: number; total: number } {
        let n = 0;
        for (const t of this.targets) {
            if (this.found.has(t)) n++;
        }
        return { found: n, total: this.targets.length };
    }

    allResolved(): boolean {
        if (this.targets.length === 0) return false;
        for (const t of this.targets) {
            if (!this.found.has(t) && !this.skipped.has(t)) return false;
        }
        return true;
    }

    // ------------------------------------------------------------ misc

    setTagMode(on: boolean): void {
        this.tagMode = !!on;
    }

    isTagMode(): boolean {
        return this.tagMode;
    }

    setLastAttempt(r: AttemptRecord | null): void {
        this.lastAttempt = copyAttempt(r);
    }

    setLastSfx(name: string): void {
        this.lastSfx = name || "";
    }

    setLastSpoken(word: string): void {
        this.lastSpoken = norm(word);
    }

    setDots(words: string[], positions: Record<string, Vec3>): void {
        const nextWords: string[] = [];
        for (const raw of words || []) {
            const w = norm(raw);
            if (w.length > 0 && nextWords.indexOf(w) < 0) nextWords.push(w);
        }
        const nextPositions: Record<string, Vec3> = {};
        const src = positions || {};
        for (const key of Object.keys(src)) {
            const v = src[key];
            const w = norm(key);
            if (v && w.length > 0) nextPositions[w] = copyVec3(v);
        }
        this.dotWords = nextWords;
        this.dotPositions = nextPositions;
    }

    // ------------------------------------------------------------ read model

    snapshot(): WhatsitStateSnapshot {
        const prog = this.progress();
        return {
            phase: this.phase,
            activeWord: this.activeWord,
            currentPetal: this.currentPetal,
            petals: copyPetals(this.petals),
            petalsFilled: countFilled(this.petals),
            wheelOpen: this.phase === "petals" || this.phase === "naming",
            nameCardVisible: this.nameCardVisible,
            heard: this.heard,
            heardFeedback: this.heardFeedback,
            missCount: this.missCount,
            hintLevel: this.hintLevel,
            hintText: this.hintText,
            hintSource: this.hintSource,
            foundWords: Array.from(this.found),
            skippedWords: Array.from(this.skipped),
            progressFound: prog.found,
            progressTotal: prog.total,
            targets: this.targets.slice(),
            dotWords: this.dotWords.slice(),
            dotPositions: copyPositions(this.dotPositions),
            tagMode: this.tagMode,
            lastAttempt: copyAttempt(this.lastAttempt),
            lastSfx: this.lastSfx,
            lastSpoken: this.lastSpoken,
        };
    }
}
