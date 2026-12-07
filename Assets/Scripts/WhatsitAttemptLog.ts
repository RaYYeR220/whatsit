// WhatsitAttemptLog.ts — PURE attempt records + the AttemptSink seam.
//
// Owns: AttemptSink (seam for the later REST attempt logger) and MemoryAttemptSink
// (keeps every record and emits one JSON line per record through an injected log fn).
// Inputs: none. Must not: touch Lens globals (print is injected by WhatsitMain).

import type { AttemptRecord } from "./WhatsitObjectData";

export type { AttemptRecord } from "./WhatsitObjectData";

export interface AttemptSink {
    record(r: AttemptRecord): void;
}

export type LogLine = (line: string) => void;

export class MemoryAttemptSink implements AttemptSink {
    readonly records: AttemptRecord[] = [];
    private log: LogLine | null;

    constructor(log?: LogLine | null) {
        this.log = log || null;
    }

    record(r: AttemptRecord): void {
        const copy: AttemptRecord = {
            word: r.word,
            said: r.said,
            kind: r.kind,
            hint_level: r.hint_level,
            hint_source: r.hint_source,
            petals_filled: r.petals_filled,
        };
        this.records.push(copy);
        if (this.log) this.log(JSON.stringify(copy));
    }

    last(): AttemptRecord | null {
        return this.records.length > 0 ? this.records[this.records.length - 1] : null;
    }

    clear(): void {
        this.records.length = 0;
    }
}
