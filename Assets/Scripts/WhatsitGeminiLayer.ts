// WhatsitGeminiLayer.ts — the AI layer, through Snap's Remote Service Gateway (Gemini).
//
// Owns the three AI seams WhatsitMain plugs into the practice flow:
//   classifier     (AttemptClassifier) — labels a short naming attempt with the evaluated prompt;
//                  falls back to the local classifyAttempt on timeout, error or no token.
//   featureChecker (FeatureChecker)    — accepts/rejects a spoken feature for a petal with the
//                  evaluated prompt; falls back to accept (never lose a feature to the network).
//   hintProvider   (HintAiProvider)    — words the level-1 hint from the person's own filled
//                  petals; null (-> the template, then the prewritten hint) on any failure or
//                  if the reply would give the word away.
// Every call races the same timeout as the hint ladder (3 s by default) and never rejects.
// Model: MODELS.primary (gemini-2.5-flash-lite); if the gateway rejects that model id, the
// layer switches once to MODELS.fallback (gemini-2.5-flash) for the rest of the session.
// Inputs: a delay function (WhatsitMain's frame clock) and the timeout.
// Must not: hold or log any token, block the practice flow, or override the local layer where
// it is reliable: a local "correct", a no-response ("I don't know"), anything longer than two
// words (a petal sentence) and a short feature of the object ("hot water" for kettle, which
// routing sends to a petal) stay local and instant.

import { Gemini } from "RemoteServiceGateway.lspkg/HostedExternal/Gemini";
import { AvaliableApiTypes, RemoteServiceGatewayCredentials } from "RemoteServiceGateway.lspkg/RemoteServiceGatewayCredentials";
import { classifyAttempt, isFeatureLike, nameCandidate, wordCount } from "./WhatsitClassifyAttempt";
import type { HintAiProvider } from "./WhatsitHintEngine";
import { getObject } from "./WhatsitObjectData";
import type { AttemptClassifier, AttemptKind, FeatureChecker, PetalId, PetalMap } from "./WhatsitObjectData";
import {
    MODELS,
    PETAL_TO_PROMPT,
    classifyRequestBody,
    featureRequestBody,
    hintRequestBody,
    parseFits,
    parseHint,
    parseLabel,
    promptFeatures,
} from "./WhatsitAiPrompts";
import type { AiLabel, GeminiBody } from "./WhatsitAiPrompts";

const TAG = "[WhatsitAI] ";
const MAX_HINT_CHARS = 220;

export type GeminiLayerOptions = {
    delay: (ms: number) => Promise<void>;
    timeoutMs?: number;
};

type AskResult<T> = { ok: boolean; value: T | null; reason: string; ms: number; model: string };

export type AiActivity = { call: string; source: string; detail: string; ms: number };

function short(text: string, n: number): string {
    const t = text === undefined || text === null ? "" : String(text);
    return t.length > n ? t.substring(0, n - 3) + "..." : t;
}

function errorText(e: unknown): string {
    if (e === undefined || e === null) return "unknown error";
    if (typeof e === "string") return e;
    try {
        const s = JSON.stringify(e);
        if (s && s !== "{}") return s;
    } catch (err) {
        // fall through
    }
    return String(e);
}

function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const MODEL_REJECTED = /not[ _]?found|404|no longer available|not supported|unsupported model|invalid resource|unknown model|publisher model/i;

export class WhatsitGeminiLayer {
    readonly classifier: AttemptClassifier;
    readonly featureChecker: FeatureChecker;
    readonly hintProvider: HintAiProvider;

    private readonly delay: (ms: number) => Promise<void>;
    private readonly timeoutMs: number;
    private model: string = MODELS.primary;
    private tokenWarned = false;
    private gatewayWarned = "";
    private last: AiActivity | null = null;

    constructor(opts: GeminiLayerOptions) {
        this.delay = opts.delay;
        const t = opts.timeoutMs;
        this.timeoutMs = typeof t === "number" && isFinite(t) && t > 0 ? t : MODELS.timeoutMs;
        this.classifier = (target: string, said: string) => this.classify(target, said);
        this.featureChecker = (word: string, petal: PetalId, text: string) => this.checkFeature(word, petal, text);
        const self = this;
        this.hintProvider = {
            name: "gemini",
            getHint: (word: string, petals: PetalMap) => self.hint(word, petals),
        };
    }

    /** The model currently in use (after any fallback). */
    getModel(): string {
        return this.model;
    }

    /** True when a Google token is set in RemoteServiceGatewayCredentials. */
    hasToken(): boolean {
        let token = "";
        try {
            token = RemoteServiceGatewayCredentials.getApiToken(AvaliableApiTypes.Google) || "";
        } catch (e) {
            token = "";
        }
        return token.length > 0 && token.indexOf("[INSERT") !== 0;
    }

    /** Last AI decision (for the setup panel and LEAF reads). */
    getLastActivity(): AiActivity | null {
        return this.last;
    }

    // ------------------------------------------------------------ AttemptClassifier

    private classify(target: string, said: string): AttemptKind | Promise<AttemptKind> {
        const local: AttemptKind = classifyAttempt(target, said);
        // Instant local answers, matching the practice routing: a clear "correct" (no false
        // praise offline), a no-response, a petal sentence (> 2 words once "it's a" frames are
        // stripped), or a short feature of the object (routed to a petal, not a naming miss).
        if (local === "correct" || local === "none") return local;
        if (wordCount(nameCandidate(said)) > 2) return local;
        if (local === "unrelated" && isFeatureLike(target, said)) return local;
        if (!this.ready("classify")) return local;
        return this.ask("classify", classifyRequestBody(target, said), parseLabel).then((r: AskResult<AiLabel>) => {
            if (r.ok && r.value !== null) {
                const kind: AttemptKind = r.value;
                this.note("classify", "ai", '"' + short(said, 40) + '" for ' + target + " -> " + kind, r.ms, r.model);
                return kind;
            }
            this.note("classify", "local", '"' + short(said, 40) + '" for ' + target + " -> " + local + " (fallback: " + r.reason + ")", r.ms, r.model);
            return local;
        });
    }

    // ------------------------------------------------------------ FeatureChecker

    private checkFeature(word: string, petal: PetalId, text: string): boolean | Promise<boolean> {
        if (!this.ready("feature")) return true;
        const category = PETAL_TO_PROMPT[petal] || "use";
        return this.ask("feature", featureRequestBody(word, category, text), parseFits).then((r: AskResult<boolean>) => {
            if (r.ok && r.value !== null) {
                this.note("feature", "ai", category + ' "' + short(text, 40) + '" for ' + word + " -> " + (r.value ? "fits" : "does not fit"), r.ms, r.model);
                return r.value;
            }
            this.note("feature", "accept", category + ' "' + short(text, 40) + '" for ' + word + " -> accepted (fallback: " + r.reason + ")", r.ms, r.model);
            return true;
        });
    }

    // ------------------------------------------------------------ HintAiProvider

    private hint(word: string, petals: PetalMap): Promise<string | null> {
        const features = promptFeatures(petals);
        if (!features) return Promise.resolve(null); // nothing of theirs to give back: prewritten hint
        if (!this.ready("hint")) return Promise.resolve(null);
        return this.ask("hint", hintRequestBody(word, features), parseHint).then((r: AskResult<string>) => {
            if (!r.ok || r.value === null) {
                this.note("hint", "template", "for " + word + " (fallback: " + r.reason + ")", r.ms, r.model);
                return null;
            }
            const cleaned = this.cleanHint(r.value, word);
            if (cleaned === null) {
                this.note("hint", "template", "for " + word + " (reply named the word or ran long)", r.ms, r.model);
                return null;
            }
            this.note("hint", "ai", "for " + word + ': "' + short(cleaned, 90) + '"', r.ms, r.model);
            return cleaned;
        });
    }

    /** Trim quotes; reject replies that are too long or say the word (or an alias / plural). */
    private cleanHint(raw: string, word: string): string | null {
        let h = (raw || "").trim().replace(/^["'“”]+|["'“”]+$/g, "").trim();
        if (h.length === 0 || h.length > MAX_HINT_CHARS) return null;
        const names: string[] = [word];
        const entry = getObject(word);
        if (entry) for (const a of entry.aliases) names.push(a);
        for (const n of names) {
            const name = (n || "").trim();
            if (name.length === 0) continue;
            if (new RegExp("\\b" + escapeRegExp(name) + "(s|es)?\\b", "i").test(h)) return null;
        }
        if (!/[.…!?]$/.test(h)) h = h + ".";
        return h;
    }

    // ------------------------------------------------------------ gateway call + timeout race

    private ready(call: string): boolean {
        if (this.hasToken()) return true;
        if (!this.tokenWarned) {
            this.tokenWarned = true;
            print(TAG + "no Google token in RemoteServiceGatewayCredentials; " + call + " and the other AI calls use the local layer");
        }
        this.last = { call: call, source: "local", detail: "no token", ms: 0 };
        return false;
    }

    /** One gateway call raced against the timeout. Never rejects. */
    private ask<T>(call: string, body: GeminiBody, parse: (text: string) => T | null): Promise<AskResult<T>> {
        const started = Date.now();
        const modelAtStart = this.model;
        const gateway: Promise<AskResult<T>> = this.generate(body).then(
            (text: string) => {
                const value = parse(text);
                return {
                    ok: value !== null,
                    value: value,
                    reason: value !== null ? "" : "unreadable reply " + short(text, 60),
                    ms: Date.now() - started,
                    model: this.model,
                };
            },
            (e: unknown) => {
                const reason = "gateway error: " + short(errorText(e), 160);
                if (this.gatewayWarned !== reason) {
                    this.gatewayWarned = reason;
                    print(TAG + call + " " + reason + " (tokens last about an hour; regenerate them if this says unauthorized)");
                }
                return { ok: false, value: null, reason: reason, ms: Date.now() - started, model: this.model };
            },
        );
        const timeout: Promise<AskResult<T>> = this.delay(this.timeoutMs).then(
            () => ({ ok: false, value: null, reason: "no answer in " + this.timeoutMs + " ms", ms: Date.now() - started, model: modelAtStart }),
            () => ({ ok: false, value: null, reason: "timer failed", ms: Date.now() - started, model: modelAtStart }),
        );
        return Promise.race([gateway, timeout]).then(
            (r: AskResult<T>) => r,
            (e: unknown) => ({ ok: false, value: null, reason: "race failed: " + errorText(e), ms: Date.now() - started, model: modelAtStart }),
        );
    }

    /** Text of the first candidate. Switches to the fallback model once if the id is rejected. */
    private async generate(body: GeminiBody): Promise<string> {
        const model = this.model;
        try {
            const res = await Gemini.models({ model: model, type: "generateContent", body: body });
            const cand = res && res.candidates && res.candidates.length > 0 ? res.candidates[0] : null;
            const parts = cand && cand.content && cand.content.parts ? cand.content.parts : [];
            const text = parts.length > 0 && typeof parts[0].text === "string" ? parts[0].text : "";
            if (text.length === 0) throw "empty reply" + (cand && cand.finishReason ? " (" + cand.finishReason + ")" : "");
            return text;
        } catch (e) {
            const msg = errorText(e);
            if (model === MODELS.primary && this.model === MODELS.primary && MODEL_REJECTED.test(msg)) {
                this.model = MODELS.fallback;
                print(TAG + "gateway rejected " + model + " (" + short(msg, 160) + "); using " + MODELS.fallback + " from now on");
                return this.generate(body);
            }
            throw msg;
        }
    }

    private note(call: string, source: string, detail: string, ms: number, model: string): void {
        this.last = { call: call, source: source, detail: detail, ms: ms };
        print(TAG + call + " " + detail + " [" + source + ", " + ms + " ms, " + model + "]");
    }
}
