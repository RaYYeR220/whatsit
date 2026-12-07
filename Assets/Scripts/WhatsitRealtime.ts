// WhatsitRealtime.ts — the live link to the therapist's room (Supabase Realtime Broadcast).
//
// Owns: a minimal Phoenix v1.0.0 JSON client over InternetModule.createWebSocket (join the
// public channel `realtime:home:<home>`, 25 s heartbeat, reconnect with backoff, send/receive
// broadcasts); LiveClock/TickClock (one frame-ticked timer list, so heartbeats, reconnects and
// AI timeouts never create a new scene event per call); and the two seam adapters:
//   RealtimeSpeechSource  — final `transcript` broadcasts (the preview voice bridge) -> SpeechInput
//   RealtimeTargetsSource — `targets` broadcasts are only a refresh signal: re-read the
//                           authoritative row over REST, then TargetsStore.setTargets.
// Inputs: an InternetModule, a LiveClock (ticked by WhatsitMain), the room url/key/topic.
// Must not: block or throw into the practice flow (every failure is logged and retried),
// trust a broadcast's word list (anyone with the public key can send one), or send while
// the channel is not joined (attempt rows still reach the database over REST).

import type { SpeechSource } from "./WhatsitSpeechInput";
import { TargetsStore } from "./WhatsitTargetsStore";
import type { TargetsSource } from "./WhatsitTargetsStore";

// ---------------------------------------------------------------- clock

export interface LiveTimer {
    cancel(): void;
}

export interface LiveClock {
    after(seconds: number, fn: () => void): LiveTimer;
    delay(ms: number): Promise<void>;
}

/** Timer list advanced by one UpdateEvent (WhatsitMain calls tick(getDeltaTime()) every frame). */
export class TickClock implements LiveClock {
    private now = 0;
    private seq = 0;
    private timers: { id: number; at: number; fn: () => void }[] = [];

    tick(dt: number): void {
        if (typeof dt === "number" && dt > 0 && isFinite(dt)) this.now += dt;
        if (this.timers.length === 0) return;
        const due: { id: number; at: number; fn: () => void }[] = [];
        const keep: { id: number; at: number; fn: () => void }[] = [];
        for (const t of this.timers) {
            if (t.at <= this.now) due.push(t);
            else keep.push(t);
        }
        if (due.length === 0) return;
        this.timers = keep;
        due.sort((a, b) => a.at - b.at);
        for (const t of due) {
            try {
                t.fn();
            } catch (e) {
                print("[WhatsitRealtime] timer callback failed: " + e);
            }
        }
    }

    after(seconds: number, fn: () => void): LiveTimer {
        const id = ++this.seq;
        const s = typeof seconds === "number" && isFinite(seconds) ? Math.max(0, seconds) : 0;
        this.timers.push({ id: id, at: this.now + s, fn: fn });
        return {
            cancel: () => {
                this.timers = this.timers.filter((t) => t.id !== id);
            },
        };
    }

    delay(ms: number): Promise<void> {
        return new Promise<void>((resolve) => {
            this.after(Math.max(0, ms) / 1000, () => resolve());
        });
    }
}

// ---------------------------------------------------------------- room client

export type RoomStatus = "offline" | "connecting" | "live";
export type RoomHandler = (payload: any) => void;

export type RealtimeOptions = {
    internet: InternetModule;
    clock: LiveClock;
    /** Project url, e.g. https://<ref>.supabase.co */
    url: string;
    apiKey: string;
    /** Channel topic without the `realtime:` prefix, e.g. home:demo-home */
    topic: string;
    heartbeatSeconds?: number;
};

const TAG = "[WhatsitRealtime] ";
const BACKOFF_SECONDS = [1, 2, 5, 10, 20, 30];
const JOIN_TIMEOUT_SECONDS = 10;
const SOCKET_OPEN = 1;

function short(text: string, n: number): string {
    const t = text === undefined || text === null ? "" : String(text);
    return t.length > n ? t.substring(0, n - 3) + "..." : t;
}

export class WhatsitRealtime {
    private readonly opts: RealtimeOptions;
    private readonly channelTopic: string;
    private socket: WebSocket | null = null;
    private socketSeq = 0;
    private status: RoomStatus = "offline";
    private wanted = false;
    private refSeq = 0;
    private joinRef: string | null = null;
    private pendingHeartbeat: string | null = null;
    private heartbeatTimer: LiveTimer | null = null;
    private reconnectTimer: LiveTimer | null = null;
    private joinTimer: LiveTimer | null = null;
    private retries = 0;
    private joins = 0;
    private lastLoggedFailure = "";
    private handlers: Record<string, RoomHandler[]> = {};
    private statusListeners: ((s: RoomStatus) => void)[] = [];
    private joinListeners: ((joinCount: number) => void)[] = [];

    constructor(opts: RealtimeOptions) {
        this.opts = opts;
        this.channelTopic = "realtime:" + opts.topic;
    }

    // ------------------------------------------------------------ public API

    connect(): void {
        if (this.wanted) return;
        this.wanted = true;
        this.open();
    }

    disconnect(): void {
        this.wanted = false;
        this.cancelTimers();
        this.closeSocket();
        this.setStatus("offline");
    }

    getStatus(): RoomStatus {
        return this.status;
    }

    isLive(): boolean {
        return this.status === "live";
    }

    getTopic(): string {
        return this.channelTopic;
    }

    /** Subscribe to one broadcast event name; returns an unsubscribe function. */
    on(event: string, fn: RoomHandler): () => void {
        if (!this.handlers[event]) this.handlers[event] = [];
        this.handlers[event].push(fn);
        return () => {
            this.handlers[event] = (this.handlers[event] || []).filter((h) => h !== fn);
        };
    }

    onStatus(fn: (s: RoomStatus) => void): () => void {
        this.statusListeners.push(fn);
        return () => {
            this.statusListeners = this.statusListeners.filter((l) => l !== fn);
        };
    }

    /** Fires after every successful channel join with the running join count (1 = first). */
    onJoined(fn: (joinCount: number) => void): () => void {
        this.joinListeners.push(fn);
        return () => {
            this.joinListeners = this.joinListeners.filter((l) => l !== fn);
        };
    }

    /** Broadcast to everyone else in the room. False (nothing sent) while not joined. */
    send(event: string, payload: unknown): boolean {
        if (!this.isLive() || this.joinRef === null) return false;
        return this.raw({
            topic: this.channelTopic,
            event: "broadcast",
            ref: this.nextRef(),
            join_ref: this.joinRef,
            payload: { type: "broadcast", event: event, payload: payload },
        });
    }

    // ------------------------------------------------------------ connection

    private wsUrl(): string {
        const base = this.opts.url.replace(/\/+$/, "").replace(/^http/, "ws");
        return base + "/realtime/v1/websocket?apikey=" + encodeURIComponent(this.opts.apiKey) + "&vsn=1.0.0";
    }

    private open(): void {
        if (!this.wanted) return;
        this.cancelTimers();
        this.closeSocket();
        const seq = ++this.socketSeq;
        this.setStatus("connecting");
        let ws: WebSocket;
        try {
            ws = this.opts.internet.createWebSocket(this.wsUrl());
        } catch (e) {
            this.dropAndRetry("could not open the socket: " + e);
            return;
        }
        this.socket = ws;
        try {
            ws.binaryType = "blob";
        } catch (e) {
            // text frames only on this platform; nothing to do
        }
        ws.onopen = () => {
            if (seq !== this.socketSeq) return;
            this.sendJoin();
        };
        ws.onmessage = (ev: WebSocketMessageEvent) => {
            if (seq !== this.socketSeq) return;
            this.readMessage(ev, seq);
        };
        ws.onerror = () => {
            if (seq !== this.socketSeq) return;
            this.dropAndRetry("socket error");
        };
        ws.onclose = (ev: WebSocketCloseEvent) => {
            if (seq !== this.socketSeq) return;
            const reason = ev && ev.reason ? " " + short(ev.reason, 80) : "";
            this.dropAndRetry("socket closed (code " + (ev ? ev.code : "?") + reason + ")");
        };
    }

    private sendJoin(): void {
        const ref = this.nextRef();
        this.joinRef = ref;
        // The demo room is a public channel (the publishable key alone joins it); a real
        // deployment uses private channels with Realtime authorization.
        this.raw({
            topic: this.channelTopic,
            event: "phx_join",
            ref: ref,
            join_ref: ref,
            payload: {
                config: {
                    broadcast: { self: false, ack: false },
                    presence: { key: "" },
                    postgres_changes: [],
                    private: false,
                },
            },
        });
        this.joinTimer = this.opts.clock.after(JOIN_TIMEOUT_SECONDS, () => {
            this.joinTimer = null;
            if (this.status !== "live") this.dropAndRetry("join timed out");
        });
    }

    private onJoinedOk(): void {
        if (this.joinTimer) {
            this.joinTimer.cancel();
            this.joinTimer = null;
        }
        this.retries = 0;
        this.lastLoggedFailure = "";
        this.joins++;
        this.setStatus("live");
        print(TAG + "joined " + this.channelTopic + (this.joins > 1 ? " (rejoin #" + (this.joins - 1) + ")" : ""));
        this.scheduleHeartbeat();
        for (const l of this.joinListeners.slice()) {
            try {
                l(this.joins);
            } catch (e) {
                print(TAG + "join listener failed: " + e);
            }
        }
    }

    private scheduleHeartbeat(): void {
        if (this.heartbeatTimer) this.heartbeatTimer.cancel();
        const seconds = this.opts.heartbeatSeconds && this.opts.heartbeatSeconds > 0 ? this.opts.heartbeatSeconds : 25;
        this.heartbeatTimer = this.opts.clock.after(seconds, () => {
            this.heartbeatTimer = null;
            if (!this.wanted || this.status !== "live") return;
            if (this.pendingHeartbeat !== null) {
                this.dropAndRetry("heartbeat not answered");
                return;
            }
            const ref = this.nextRef();
            this.pendingHeartbeat = ref;
            this.raw({ topic: "phoenix", event: "heartbeat", payload: {}, ref: ref });
            this.scheduleHeartbeat();
        });
    }

    /** Close this socket, forget it, and try again after the next backoff step. */
    private dropAndRetry(reason: string): void {
        this.socketSeq++; // late events from the old socket are ignored
        this.cancelTimers();
        this.closeSocket();
        this.setStatus("offline");
        if (!this.wanted) return;
        const delay = BACKOFF_SECONDS[Math.min(this.retries, BACKOFF_SECONDS.length - 1)];
        this.retries++;
        if (reason !== this.lastLoggedFailure || this.retries <= 3) {
            print(TAG + "room link down: " + reason + "; retrying in " + delay + " s (try " + this.retries + ")");
            this.lastLoggedFailure = reason;
        }
        this.reconnectTimer = this.opts.clock.after(delay, () => {
            this.reconnectTimer = null;
            this.open();
        });
    }

    private cancelTimers(): void {
        if (this.heartbeatTimer) this.heartbeatTimer.cancel();
        if (this.reconnectTimer) this.reconnectTimer.cancel();
        if (this.joinTimer) this.joinTimer.cancel();
        this.heartbeatTimer = null;
        this.reconnectTimer = null;
        this.joinTimer = null;
        this.pendingHeartbeat = null;
    }

    private closeSocket(): void {
        const ws = this.socket;
        this.socket = null;
        this.joinRef = null;
        if (!ws) return;
        try {
            ws.close();
        } catch (e) {
            // already closed
        }
    }

    // ------------------------------------------------------------ messages

    private readMessage(ev: WebSocketMessageEvent, seq: number): void {
        const data: any = ev ? ev.data : null;
        if (typeof data === "string") {
            this.handleText(data);
            return;
        }
        if (data && typeof data.text === "function") {
            (data.text() as Promise<string>).then(
                (t: string) => {
                    if (seq === this.socketSeq) this.handleText(t);
                },
                (e: unknown) => print(TAG + "could not read a binary frame: " + e),
            );
        }
    }

    private handleText(text: string): void {
        let msg: any;
        try {
            msg = JSON.parse(text);
        } catch (e) {
            print(TAG + "ignored a non-JSON frame: " + short(text, 80));
            return;
        }
        if (!msg || typeof msg !== "object") return;
        const event = msg.event;
        const topic = msg.topic;
        const payload = msg.payload || {};

        if (event === "phx_reply") {
            if (topic === this.channelTopic && msg.ref === this.joinRef) {
                if (payload.status === "ok") this.onJoinedOk();
                else this.dropAndRetry("join refused: " + short(JSON.stringify(payload.response || payload), 160));
            } else if (topic === "phoenix" && msg.ref === this.pendingHeartbeat) {
                this.pendingHeartbeat = null;
            }
            return;
        }
        if (topic !== this.channelTopic) return;
        if (event === "broadcast") {
            const name = typeof payload.event === "string" ? payload.event : "";
            if (name) this.dispatch(name, payload.payload);
            return;
        }
        if (event === "phx_error" || event === "phx_close") {
            this.dropAndRetry("channel " + event);
            return;
        }
        if (event === "system" && payload && payload.status === "error") {
            print(TAG + "room system message: " + short(JSON.stringify(payload), 160));
        }
    }

    private dispatch(name: string, payload: unknown): void {
        const list = this.handlers[name];
        if (!list || list.length === 0) return;
        for (const h of list.slice()) {
            try {
                h(payload);
            } catch (e) {
                print(TAG + "'" + name + "' handler failed: " + e);
            }
        }
    }

    private raw(message: unknown): boolean {
        const ws = this.socket;
        if (!ws || ws.readyState !== SOCKET_OPEN) return false;
        try {
            ws.send(JSON.stringify(message));
            return true;
        } catch (e) {
            print(TAG + "send failed: " + e);
            return false;
        }
    }

    private nextRef(): string {
        this.refSeq++;
        return String(this.refSeq);
    }

    private setStatus(s: RoomStatus): void {
        if (s === this.status) return;
        this.status = s;
        for (const l of this.statusListeners.slice()) {
            try {
                l(s);
            } catch (e) {
                print(TAG + "status listener failed: " + e);
            }
        }
    }
}

// ---------------------------------------------------------------- SpeechSource seam

/** Longest transcript the bridge may deliver; anything longer is dropped, not truncated. */
const MAX_TRANSCRIPT_CHARS = 200;
const BRIDGE_SOURCE = "preview-bridge";

/**
 * Transcripts from the preview voice bridge (the laptop microphone, through the therapist
 * page's /bridge). Forwards finals and partials while SpeechInput is listening. Registered in
 * the editor preview only (on Specs the on-device ASR is the one speech source), and it only
 * accepts well-formed bridge payloads: source "preview-bridge", boolean `final`, string `text`
 * of at most 200 characters.
 */
export class RealtimeSpeechSource implements SpeechSource {
    readonly name: string = "voice-bridge";
    private sink: ((text: string, isFinal: boolean) => void) | null = null;
    private heardListeners: ((text: string) => void)[] = [];

    constructor(room: WhatsitRealtime) {
        room.on("transcript", (p: any) => this.onTranscript(p));
    }

    start(sink: (text: string, isFinal: boolean) => void): void {
        this.sink = sink;
    }

    stop(): void {
        this.sink = null;
    }

    /** Fires on every final transcript that reached SpeechInput. */
    onHeard(fn: (text: string) => void): void {
        this.heardListeners.push(fn);
    }

    private onTranscript(p: any): void {
        if (!p || typeof p !== "object") return;
        if (p.source !== BRIDGE_SOURCE || typeof p.final !== "boolean" || typeof p.text !== "string") {
            print(TAG + "transcript ignored: not a well-formed voice-bridge payload");
            return;
        }
        if (p.text.length > MAX_TRANSCRIPT_CHARS) {
            print(TAG + "transcript ignored: longer than " + MAX_TRANSCRIPT_CHARS + " characters");
            return;
        }
        const text = p.text.trim();
        if (text.length === 0) return;
        const isFinal: boolean = p.final;
        const from = BRIDGE_SOURCE;
        if (!this.sink) {
            if (isFinal) print(TAG + "transcript from " + from + ' ignored (not listening): "' + short(text, 60) + '"');
            return;
        }
        if (isFinal) print(TAG + "transcript from " + from + ' -> SpeechInput: "' + short(text, 60) + '"');
        this.sink(text, isFinal);
        if (!isFinal) return;
        for (const l of this.heardListeners.slice()) {
            try {
                l(text);
            } catch (e) {
                print(TAG + "heard listener failed: " + e);
            }
        }
    }
}

// ---------------------------------------------------------------- TargetsSource seam

export interface TargetsReader {
    /** Today's authoritative list, or null when it could not be read. Never rejects. */
    fetchTodayTargets(): Promise<string[] | null>;
}

function sameList(a: string[], b: string[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}

/**
 * Reads today's list over REST at start, on every `targets` broadcast and after every rejoin.
 * The broadcast payload is never applied: it is only a hint that the row changed.
 */
export class RealtimeTargetsSource implements TargetsSource {
    readonly name: string = "therapist-room";
    private readonly reader: TargetsReader;
    private store: TargetsStore | null = null;
    private seq = 0;

    constructor(room: WhatsitRealtime, reader: TargetsReader) {
        this.reader = reader;
        room.on("targets", (p: any) => {
            const by = p && typeof p.by === "string" && p.by.length > 0 ? " from " + p.by : "";
            this.refresh("targets signal" + by);
        });
        room.onJoined((n: number) => {
            if (n > 1) this.refresh("rejoined the room");
        });
    }

    start(store: TargetsStore): void {
        this.store = store;
        this.refresh("start");
    }

    stop(): void {
        this.store = null;
        this.seq++;
    }

    refresh(reason: string): void {
        const store = this.store;
        if (!store) return;
        const seq = ++this.seq;
        this.reader.fetchTodayTargets().then(
            (words: string[] | null) => {
                if (seq !== this.seq || this.store !== store) return; // a newer read superseded this one
                const current = store.getTargets();
                if (words === null) {
                    print(TAG + "targets (" + reason + "): could not read; keeping " + current.join(","));
                    return;
                }
                const accepted = TargetsStore.clean(words);
                print(TAG + "targets (" + reason + "): " + words.join(","));
                if (accepted.length === 0) {
                    print(TAG + "targets: none of those are tagged objects; keeping " + current.join(","));
                    return;
                }
                if (sameList(accepted, current)) {
                    print(TAG + "targets unchanged");
                    return;
                }
                store.setTargets(accepted);
                print(TAG + "targets applied: " + accepted.join(","));
            },
            (e: unknown) => print(TAG + "targets read failed: " + e),
        );
    }
}
