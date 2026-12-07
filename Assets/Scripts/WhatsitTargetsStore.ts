// WhatsitTargetsStore.ts — PURE today's-target list + the TargetsSource seam.
//
// Owns: the ordered target word list (lowercase, deduped, catalog words only) and
// change notification; TargetsSource (seam for the later Supabase broadcast source)
// and BundledSampleSource. Inputs: none. Must not: touch Lens globals.

import { isKnownObject } from "./WhatsitObjectData";

export type TargetsListener = (words: string[]) => void;

/** Seam: anything that pushes a new target list into the store (bundled sample, Supabase Realtime, ...). */
export interface TargetsSource {
    name: string;
    start(store: TargetsStore): void;
    stop(): void;
}

export class TargetsStore {
    private targets: string[] = [];
    private listeners: TargetsListener[] = [];

    constructor(initial?: string[]) {
        if (initial) this.targets = TargetsStore.clean(initial);
    }

    /** Lowercase, trim, drop unknown (not in the catalog), dedupe; keeps first-seen order. */
    static clean(words: string[]): string[] {
        const out: string[] = [];
        for (const raw of words || []) {
            const w = (raw || "").trim().toLowerCase();
            if (w.length === 0 || !isKnownObject(w) || out.indexOf(w) >= 0) continue;
            out.push(w);
        }
        return out;
    }

    getTargets(): string[] {
        return this.targets.slice();
    }

    /** Replace the list, notify every listener (always), and return the accepted list. */
    setTargets(words: string[]): string[] {
        this.targets = TargetsStore.clean(words);
        const snapshot = this.targets.slice();
        const ls = this.listeners.slice();
        for (const l of ls) l(snapshot.slice());
        return snapshot;
    }

    onChange(cb: TargetsListener): () => void {
        this.listeners.push(cb);
        return () => {
            this.listeners = this.listeners.filter((l) => l !== cb);
        };
    }
}

/** Pushes a fixed bundled list once on start (the offline "tomorrow's list" sample). */
export class BundledSampleSource implements TargetsSource {
    readonly name: string = "bundled";
    private words: string[];

    constructor(words: string[]) {
        this.words = words.slice();
    }

    start(store: TargetsStore): void {
        store.setTargets(this.words);
    }

    stop(): void {}
}
