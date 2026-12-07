// WhatsitTagRegistry.ts — PURE word -> TagRecord registry.
//
// Owns: the tag map (one record per lowercase word) and change notification.
// Inputs: none. Must not: touch Lens globals; know about dots or the scene.
// WhatsitTargets owns the instance and pushes dots on every change.

import type { TagRecord, Vec3 } from "./WhatsitObjectData";

export type { TagRecord, TagSource } from "./WhatsitObjectData";
export type TagListener = (word: string) => void;

function copyVec(v: Vec3): Vec3 {
    return { x: v.x, y: v.y, z: v.z };
}

function copyRecord(r: TagRecord): TagRecord {
    return {
        word: r.word,
        anchor: copyVec(r.anchor),
        center: copyVec(r.center),
        halfSize: copyVec(r.halfSize),
        surfaceTopY: r.surfaceTopY,
        source: r.source,
    };
}

export class TagRegistry {
    private records: Record<string, TagRecord> = {};
    private order: string[] = [];
    private listeners: TagListener[] = [];

    /** Insert or replace the record for record.word (lowercased), then notify. */
    set(record: TagRecord): void {
        const word = (record.word || "").trim().toLowerCase();
        if (word.length === 0) return;
        const stored = copyRecord(record);
        stored.word = word;
        if (this.order.indexOf(word) < 0) this.order.push(word);
        this.records[word] = stored;
        this.notify(word);
    }

    get(word: string): TagRecord | null {
        const key = (word || "").trim().toLowerCase();
        const r = this.records[key];
        return r ? copyRecord(r) : null;
    }

    has(word: string): boolean {
        return !!this.records[(word || "").trim().toLowerCase()];
    }

    /** Tagged words in first-tagged order. */
    words(): string[] {
        return this.order.slice();
    }

    remove(word: string): boolean {
        const key = (word || "").trim().toLowerCase();
        if (!this.records[key]) return false;
        delete this.records[key];
        this.order = this.order.filter((w) => w !== key);
        this.notify(key);
        return true;
    }

    /** Subscribe to changes; returns an unsubscribe function. */
    onChange(cb: TagListener): () => void {
        this.listeners.push(cb);
        return () => {
            this.listeners = this.listeners.filter((l) => l !== cb);
        };
    }

    private notify(word: string): void {
        const ls = this.listeners.slice();
        for (const l of ls) l(word);
    }
}
