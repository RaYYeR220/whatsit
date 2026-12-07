// WhatsitCloud.ts — the backend (Snap Cloud / Supabase) over REST, through InternetModule.fetch.
//
// Owns: LIVE_CONFIG (project url, publishable key, home id, room topic), today's local date,
// fetchTodayTargets() (the newest `targets` row up to today — the authoritative list) and the
// CloudAttemptSink (every naming attempt -> one `attempts` row AND an `attempt` broadcast so
// the therapist's page updates live).
// Inputs: an InternetModule; an optional broadcast sender (WhatsitRealtime).
// Must not: block or throw into the practice flow (all calls are fire-and-forget or resolve
// to null; repeated failures are logged once), send audio (only words leave the glasses), or
// carry any secret: the publishable key is public by design and row level security limits it
// to reading words and logging attempts.

import type { AttemptSink } from "./WhatsitAttemptLog";
import type { AttemptRecord } from "./WhatsitObjectData";
import type { TargetsReader } from "./WhatsitRealtime";

export const LIVE_CONFIG = {
    url: "https://sgxyzknsmtxfpbdzctha.supabase.co",
    publishableKey: "sb_publishable_wF_LMq8N7seNFTMXRRx1FA_7ZBkq7iw",
    homeId: "demo-home",
    topic: "home:demo-home",
};

const TAG = "[WhatsitCloud] ";

function pad2(n: number): string {
    return n < 10 ? "0" + n : String(n);
}

/** YYYY-MM-DD on the glasses' own clock (lists are set per local day). */
export function localDay(d?: Date): string {
    const t = d || new Date();
    return t.getFullYear() + "-" + pad2(t.getMonth() + 1) + "-" + pad2(t.getDate());
}

function short(text: string, n: number): string {
    const t = text === undefined || text === null ? "" : String(text);
    return t.length > n ? t.substring(0, n - 3) + "..." : t;
}

export type AttemptRow = AttemptRecord & { home_id: string; created_at?: string };

export class WhatsitCloud implements TargetsReader {
    private readonly internet: InternetModule;
    private loggedFailures: Record<string, boolean> = {};

    constructor(internet: InternetModule) {
        this.internet = internet;
    }

    /** Newest list up to today, or null (logged once) when it can't be read. Never rejects. */
    async fetchTodayTargets(): Promise<string[] | null> {
        const day = localDay();
        const url =
            LIVE_CONFIG.url +
            "/rest/v1/targets?select=day,words,updated_by&home_id=eq." +
            encodeURIComponent(LIVE_CONFIG.homeId) +
            "&day=lte." +
            day +
            "&order=day.desc&limit=1";
        try {
            const res = await this.internet.fetch(url, {
                method: "GET",
                headers: { apikey: LIVE_CONFIG.publishableKey, Accept: "application/json" },
            });
            if (res.status !== 200) {
                const body = await this.safeText(res);
                this.failOnce("targets", "targets read failed: HTTP " + res.status + " " + short(body, 160));
                return null;
            }
            const rows = await res.json();
            if (!Array.isArray(rows) || rows.length === 0) {
                this.failOnce("targets", "no targets row for " + LIVE_CONFIG.homeId + " up to " + day);
                return null;
            }
            const row = rows[0];
            const words: string[] = [];
            if (Array.isArray(row.words)) {
                for (const w of row.words) if (typeof w === "string" && w.trim().length > 0) words.push(w.trim().toLowerCase());
            }
            this.recovered("targets");
            print(TAG + "targets row for " + row.day + " (by " + (row.updated_by || "unknown") + "): " + words.join(","));
            return words;
        } catch (e) {
            this.failOnce("targets", "targets read failed: " + e);
            return null;
        }
    }

    /** POST one attempts row (Prefer: return=minimal). Resolves true on success. Never rejects. */
    async insertAttempt(row: AttemptRow): Promise<boolean> {
        try {
            let res = await this.postAttempt(row);
            if (res.status >= 400 && res.status < 500 && row.created_at !== undefined) {
                // The table stamps created_at itself; retry once without the glasses' clock.
                const first = await this.safeText(res);
                const copy: AttemptRow = this.copyRow(row);
                delete copy.created_at;
                print(TAG + "attempt insert refused (HTTP " + res.status + " " + short(first, 120) + "); retrying without created_at");
                res = await this.postAttempt(copy);
            }
            if (res.status === 201 || res.status === 204 || res.status === 200) {
                this.recovered("attempt");
                return true;
            }
            const body = await this.safeText(res);
            this.failOnce("attempt", "attempt insert failed: HTTP " + res.status + " " + short(body, 160));
            return false;
        } catch (e) {
            this.failOnce("attempt", "attempt insert failed: " + e);
            return false;
        }
    }

    private postAttempt(row: AttemptRow): Promise<Response> {
        return this.internet.fetch(LIVE_CONFIG.url + "/rest/v1/attempts", {
            method: "POST",
            headers: {
                apikey: LIVE_CONFIG.publishableKey,
                "Content-Type": "application/json",
                Prefer: "return=minimal",
            },
            body: JSON.stringify(row),
        });
    }

    private copyRow(row: AttemptRow): AttemptRow {
        const out: AttemptRow = {
            home_id: row.home_id,
            word: row.word,
            said: row.said,
            kind: row.kind,
            hint_level: row.hint_level,
            hint_source: row.hint_source,
            petals_filled: row.petals_filled,
        };
        if (row.created_at !== undefined) out.created_at = row.created_at;
        return out;
    }

    private async safeText(res: Response): Promise<string> {
        try {
            return await res.text();
        } catch (e) {
            return "";
        }
    }

    private failOnce(key: string, message: string): void {
        if (this.loggedFailures[key]) return;
        this.loggedFailures[key] = true;
        print(TAG + message + " — practice continues offline");
    }

    private recovered(key: string): void {
        if (!this.loggedFailures[key]) return;
        this.loggedFailures[key] = false;
        print(TAG + key + " calls are working again");
    }
}

/** Anything that can broadcast to the room (WhatsitRealtime). */
export interface BroadcastSender {
    send(event: string, payload: unknown): boolean;
}

/**
 * AttemptSink seam: logs each naming attempt to the therapist's database and tells the
 * therapist's page live. Both legs are fire-and-forget; the in-memory sink keeps its own copy.
 */
export class CloudAttemptSink implements AttemptSink {
    private readonly cloud: WhatsitCloud;
    private readonly room: BroadcastSender | null;

    constructor(cloud: WhatsitCloud, room: BroadcastSender | null) {
        this.cloud = cloud;
        this.room = room;
    }

    record(r: AttemptRecord): void {
        // One timestamp for the row and the broadcast, so the page can match them up.
        const createdAt = new Date().toISOString();
        const payload = {
            word: r.word,
            said: r.said,
            kind: r.kind,
            hint_level: r.hint_level,
            hint_source: r.hint_source,
            petals_filled: r.petals_filled,
            created_at: createdAt,
        };
        const row: AttemptRow = {
            home_id: LIVE_CONFIG.homeId,
            word: r.word,
            said: r.said,
            kind: r.kind,
            hint_level: r.hint_level,
            hint_source: r.hint_source,
            petals_filled: r.petals_filled,
            created_at: createdAt,
        };
        this.cloud.insertAttempt(row).then((ok: boolean) => {
            if (ok) print(TAG + "attempt saved: " + r.word + " / " + r.kind + ' / "' + short(r.said, 40) + '" at ' + createdAt);
        });
        let sent = false;
        try {
            sent = this.room ? this.room.send("attempt", payload) : false;
        } catch (e) {
            sent = false;
        }
        print(TAG + "attempt broadcast " + (sent ? "sent to the therapist's page" : "skipped (room offline; the saved row still reaches the page)"));
    }
}
