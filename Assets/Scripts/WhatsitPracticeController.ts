// WhatsitPracticeController.ts — the single owner of the SFA practice flow.
//
// Owns: the per-word flow open -> spoken features fill petals -> name card ->
// 3-level hint ladder (+ the short "close in meaning" / "sounds close" feedback
// next to "I heard") -> found / skip -> session end; transcript routing
// (feature vs name attempt vs no response, pluggable classifier + feature checker
// seams); the ROOT poses of the petal wheel, name card, tray (action bar + help
// choices, placed clear of every counter object) and session-end panel;
// dot-state painting (other dots hidden while a wheel is open or in tag mode);
// found-label compaction; day-progress painting.
// Size reason (~570 lines, deliberately large): every step mutates the same SessionState
// and UI set, and the sequencing guards (attemptSeq, active-word re-checks
// after async seams, helpOpen) must live in one place to stay consistent.
// Deps: a PLAIN class (not a @component) built by WhatsitMain inside its
// OnStart handler (every component is awake by then). Talks to SessionState,
// HintEngine, WhatsitAudio, WhatsitSpeechInput, WhatsitGazeDwell,
// WhatsitTargets, the UI modules (public methods + PublicApi events only),
// a Scheduler and two Main callbacks (emitAttempt, onHintSource).
// Inputs: none (not a component).
// Must not: create text components or import UIKit (Hard Rule 3), reach into a
// UI module's internals, move any root other than the five listed above, or
// let one UI failure abort the flow (every UI call goes through safe()).

import { SessionState } from "./WhatsitSessionState";
import { HintEngine, attemptFeedback, hintKindForLevel, hintWithFeedback } from "./WhatsitHintEngine";
import {
    classifyAttempt,
    guessFeaturePetal,
    isFeatureLike,
    isFillerOnly,
    nameCandidate,
    wordCount,
} from "./WhatsitClassifyAttempt";
import { computePracticeLayout } from "./WhatsitPracticeLayout";
import type { Box } from "./WhatsitPracticeLayout";
import { WhatsitAudio } from "./WhatsitAudio";
import { WhatsitSpeechInput } from "./WhatsitSpeechInput";
import { WhatsitGazeDwell } from "./WhatsitGazeDwell";
import { WhatsitTargets } from "./WhatsitTargets";
import { WhatsitTargetDotsUI } from "./WhatsitTargetDotsUI";
import { WhatsitPetalWheelUI } from "./WhatsitPetalWheelUI";
import { WhatsitNameCardUI } from "./WhatsitNameCardUI";
import { WhatsitActionBarUI } from "./WhatsitActionBarUI";
import { WhatsitHelpChoicesUI } from "./WhatsitHelpChoicesUI";
import { WhatsitFoundWordsUI } from "./WhatsitFoundWordsUI";
import { WhatsitDayProgressUI } from "./WhatsitDayProgressUI";
import { WhatsitSessionEndUI } from "./WhatsitSessionEndUI";
import {
    PETAL_IDS,
    PETAL_PROMPTS,
    PetalId,
    getObject,
    petalIndex,
    AttemptRecord,
    AttemptKind,
    AttemptClassifier,
    FeatureChecker,
    Hint,
    HintSource,
    Vec3,
} from "./WhatsitObjectData";
import { KITCHEN_COUNTER_NAME, LAYOUT, Scheduler, ScheduledHandle } from "./WhatsitSceneContracts";

const TAG = "[WhatsitPractice] ";

export type PracticeSettings = {
    petalsBeforeName: number;
    foundLabelBigSeconds: number;
    sessionEndSeconds: number;
    trayDistanceCm: number;
};

export type PracticeDeps = {
    state: SessionState;
    hints: HintEngine;
    audio: WhatsitAudio;
    speech: WhatsitSpeechInput;
    gaze: WhatsitGazeDwell;
    targets: WhatsitTargets;
    dots: WhatsitTargetDotsUI;
    wheel: WhatsitPetalWheelUI;
    nameCard: WhatsitNameCardUI;
    actionBar: WhatsitActionBarUI;
    helpChoices: WhatsitHelpChoicesUI;
    foundWords: WhatsitFoundWordsUI;
    dayProgress: WhatsitDayProgressUI;
    sessionEnd: WhatsitSessionEndUI;
    settings: PracticeSettings;
    schedule: Scheduler;
    /** Main fans out to sinks + onAttempt + state.setLastAttempt. */
    emitAttempt: (r: AttemptRecord) => void;
    /** Main -> setup panel "Last hint: ...". */
    onHintSource: (source: HintSource) => void;
};

type PracticeLayout = ReturnType<typeof computePracticeLayout>;
type Pose = PracticeLayout["wheel"];
type HasSceneObject = { getSceneObject(): SceneObject };

function toLens(v: Vec3): vec3 {
    return new vec3(v.x, v.y, v.z);
}

function isThenable<T>(v: T | Promise<T>): v is Promise<T> {
    return v !== null && v !== undefined && typeof (v as any).then === "function";
}

export class WhatsitPracticeController {
    private readonly d: PracticeDeps;
    private started = false;
    private layout: PracticeLayout | null = null;
    private attemptSeq = 0;
    private helpOpen = false;
    private helpPetal: PetalId | null = null;
    private sessionEndShowing = false;
    private sessionEndTimer: ScheduledHandle | null = null;
    private compactWords: string[] = [];
    private featureChecker: FeatureChecker | null = null;
    private classifier: AttemptClassifier | null = null;

    /** Stores deps only — no UI calls here. */
    constructor(deps: PracticeDeps) {
        this.d = deps;
    }

    // ------------------------------------------------------------ public API

    start(): void {
        if (this.started) return;
        this.started = true;
        const d = this.d;
        d.dots.onTargetSelected.add((e) => this.safe("open", () => this.open(e.word)));
        d.wheel.onPetalSelected.add((e) => this.safe("selectPetal", () => this.selectPetal(e.index)));
        d.actionBar.onHelpMe.add(() => this.safe("helpMe", () => this.helpMe()));
        d.actionBar.onISaidIt.add(() => this.safe("iSaidIt", () => this.iSaidIt()));
        d.actionBar.onSkip.add(() => this.safe("skip", () => this.skip()));
        d.helpChoices.onChoiceSelected.add((e) => this.safe("choice", () => this.choice(e.index, e.text)));
        d.helpChoices.onCloseHelpChoices.add(() => this.safe("closeHelp", () => this.closeHelp()));
        d.sessionEnd.onCloseSessionEnd.add(() => {
            this.sessionEndShowing = false;
        });
        this.safe("hideActionBar", () => d.actionBar.hideActionBar());
        this.paintProgress();
        this.refreshDots();
        print(TAG + "started");
    }

    open(word: string): void {
        const s = this.d.state;
        if (!word || s.isTagMode() || s.isFound(word) || word === s.getActiveWord()) return;
        if (s.isPractising()) this.close();
        const tag = this.d.targets.getTag(word);
        if (!tag) {
            print(TAG + "no tag for '" + word + "' — cannot open");
            return;
        }
        let layout: PracticeLayout;
        try {
            const o = this.d.gaze.getGazeRay().origin;
            const eye: Vec3 = { x: o.x, y: o.y, z: o.z };
            layout = computePracticeLayout({
                eye,
                objectCenter: tag.center,
                halfSize: tag.halfSize,
                surfaceTopY: tag.surfaceTopY,
                trayDistanceCm: this.d.settings.trayDistanceCm,
                obstacles: this.trayObstacles(),
            });
        } catch (e) {
            print(TAG + "layout failed for '" + word + "': " + e);
            return;
        }
        this.layout = layout;
        this.poseRoot("wheel", this.d.wheel, layout.wheel);
        this.poseRoot("nameCard", this.d.nameCard, layout.nameCard);
        this.poseRoot("actionBar", this.d.actionBar, layout.tray);
        this.poseRoot("helpChoices", this.d.helpChoices, layout.tray);

        s.open(word);
        const petals = PETAL_IDS.map((id) => ({ id: id as string, prompt: PETAL_PROMPTS[id] }));
        this.safe("showPetalWheel", () => {
            this.d.wheel.showPetalWheel(petals, layout.objectHalfWidthCm);
            this.d.wheel.setCurrentPetal(-1);
        });
        this.sfx("PetalBloom");
        this.safe("showActionBar", () => this.d.actionBar.showActionBar());
        this.helpOpen = false;
        this.helpPetal = null;
        this.safe("startListening", () => this.d.speech.setListening(true));
        this.refreshDots();
        this.setDotsHostEnabled(false);
        this.attemptSeq++;
        print(TAG + "open '" + word + "' (tray " + layout.trayDropDeg.toFixed(1) + " deg below the object)");
    }

    close(): void {
        const d = this.d;
        this.safe("hidePetalWheel", () => {
            if (d.wheel.isOpen()) d.wheel.hidePetalWheel();
        });
        this.safe("hideNameCard", () => {
            if (d.state.isNameCardVisible()) d.nameCard.hideNameCard();
        });
        this.safe("hideActionBar", () => d.actionBar.hideActionBar());
        if (this.helpOpen) {
            this.safe("hideHelpChoices", () => d.helpChoices.hideHelpChoices());
            this.helpOpen = false;
        }
        this.helpPetal = null;
        this.safe("stopListening", () => d.speech.setListening(false));
        d.state.close();
        this.refreshDots();
        this.setDotsHostEnabled(true);
        this.attemptSeq++;
    }

    handleTranscript(text: string, isFinal: boolean): void {
        if (!isFinal || !this.d.state.isPractising()) return;
        const t = (text || "").trim();
        if (t === "" || isFillerOnly(t)) return;
        const word = this.d.state.getActiveWord();
        if (!word) return;
        let kind: AttemptKind | Promise<AttemptKind>;
        try {
            kind = this.classifier ? this.classifier(word, t) : classifyAttempt(word, t);
        } catch (e) {
            print(TAG + "classifier threw: " + e + " — using local");
            kind = classifyAttempt(word, t);
        }
        if (isThenable(kind)) {
            kind.then(
                (k) => {
                    if (this.d.state.getActiveWord() !== word) {
                        print(TAG + "dropped late classification for '" + word + "'");
                        return;
                    }
                    this.route(word, t, k);
                },
                (err) => {
                    print(TAG + "classifier rejected: " + err + " — using local");
                    if (this.d.state.getActiveWord() === word) this.route(word, t, classifyAttempt(word, t));
                }
            );
            return;
        }
        this.route(word, t, kind);
    }

    onTargetsChanged(words: string[]): void {
        const s = this.d.state;
        const active = s.getActiveWord();
        s.setTargets(words);
        if (active && words.indexOf(active) < 0) this.close();
        if (this.sessionEndShowing && !s.allResolved()) {
            this.safe("hideSessionEnd", () => this.d.sessionEnd.hideSessionEnd());
            this.sessionEndShowing = false;
        }
        this.paintProgress();
        this.refreshDots();
    }

    refreshDots(): void {
        const s = this.d.state;
        const active = s.getActiveWord();
        const next = s.nextTarget();
        const tagMode = s.isTagMode();
        let words: string[] = [];
        try {
            words = this.d.targets.getDotWords();
        } catch (e) {
            print(TAG + "getDotWords failed: " + e);
            return;
        }
        for (const w of words) {
            // Tag mode: every dot steps aside ("active" fades it out) — the dots root stays
            // enabled because it also hosts the tag reticle.
            const st = tagMode
                ? "active"
                : w === active
                  ? "active"
                  : s.isFound(w)
                    ? "found"
                    : w === next
                      ? "next"
                      : "idle";
            this.safe("setDotState", () => this.d.dots.setDotState(w, st));
        }
    }

    setTagMode(on: boolean): void {
        if (on && this.d.state.isPractising()) this.close();
        this.d.state.setTagMode(on);
        this.refreshDots();
    }

    isPractising(): boolean {
        return this.d.state.isPractising();
    }

    getActiveWord(): string | null {
        return this.d.state.getActiveWord();
    }

    getCompactFoundWords(): string[] {
        return this.compactWords.slice();
    }

    /** null = accept every feature. */
    setFeatureChecker(fn: FeatureChecker | null): void {
        this.featureChecker = fn;
    }

    /** null = local classifyAttempt. */
    setAttemptClassifier(fn: AttemptClassifier | null): void {
        this.classifier = fn;
    }

    // ------------------------------------------------------------ transcript routing

    /**
     * correct -> found. none (no response: "I don't know", "no") -> a naming miss once the name
     * card is up (the next hint helps), otherwise ignored — never a petal. A short (<= 2 word,
     * frames like "it's a" stripped) attempt -> naming miss, except an 'unrelated' one that names
     * a feature of the target ("hot water", "tea") -> petal. Anything longer -> petal.
     */
    private route(word: string, t: string, kind: AttemptKind): void {
        print(TAG + "heard '" + t + "' -> " + kind);
        if (kind === "correct") {
            this.found(t);
            return;
        }
        if (kind === "none") {
            if (this.d.state.isNameCardVisible()) this.nameMiss(word, t, kind);
            else print(TAG + "no response ('" + t + "') — nothing to fill");
            return;
        }
        const short = wordCount(nameCandidate(t)) <= 2;
        if (short && !(kind === "unrelated" && isFeatureLike(word, t))) this.nameMiss(word, t, kind);
        else this.feature(word, t);
    }

    private feature(word: string, t: string): void {
        const s = this.d.state;
        const cur = s.getCurrentPetal();
        let id: PetalId | null = cur && s.isCurrentPetalExplicit() ? cur : guessFeaturePetal(word, t);
        if (!id) id = s.firstEmptyPetal();
        if (!id) return;
        const petal: PetalId = id;
        if (!this.featureChecker) {
            this.fillPetal(petal, t);
            return;
        }
        let ok: boolean | Promise<boolean>;
        try {
            ok = this.featureChecker(word, petal, t);
        } catch (e) {
            print(TAG + "feature checker threw: " + e + " — accepting");
            ok = true;
        }
        if (isThenable(ok)) {
            ok.then(
                (v) => this.applyFeatureCheck(word, petal, t, v),
                (err) => {
                    print(TAG + "feature checker rejected: " + err + " — accepting");
                    this.applyFeatureCheck(word, petal, t, true);
                }
            );
            return;
        }
        this.applyFeatureCheck(word, petal, t, ok);
    }

    private applyFeatureCheck(word: string, petal: PetalId, t: string, ok: boolean): void {
        if (this.d.state.getActiveWord() !== word) return;
        if (!ok) {
            print(TAG + "feature rejected for " + petal + ": '" + t + "'");
            return;
        }
        this.fillPetal(petal, t);
    }

    private fillPetal(id: PetalId, t: string): void {
        const s = this.d.state;
        s.fillPetal(id, t);
        this.safe("setPetalText", () => this.d.wheel.setPetalText(petalIndex(id), t));
        this.sfx("PetalFill");
        this.safe("clearCurrentPetal", () => this.d.wheel.setCurrentPetal(-1));
        s.setCurrentPetal(null, false);
        if (s.petalsFilled() >= this.d.settings.petalsBeforeName && !s.isNameCardVisible()) this.showNaming();
    }

    private showNaming(): void {
        this.d.state.showNaming();
        this.safe("showNameCard", () => {
            const n = this.d.nameCard;
            n.showNameCard();
            n.setHeard("");
            n.setHint("", "words");
        });
    }

    private nameMiss(word: string, t: string, kind: AttemptKind): void {
        const s = this.d.state;
        if (!s.isNameCardVisible()) this.showNaming();
        s.setHeard(t);
        this.safe("setHeard", () => this.d.nameCard.setHeard(t));
        const miss = s.registerMiss();
        const seq = ++this.attemptSeq;
        const filled = s.petalsFilled();
        this.d.hints.getHint(word, s.getPetals(), miss).then(
            (h) => this.applyHint(word, t, kind, seq, filled, h),
            (err) => print(TAG + "getHint rejected: " + err)
        );
    }

    private applyHint(word: string, t: string, kind: AttemptKind, seq: number, filled: number, h: Hint): void {
        const s = this.d.state;
        this.emit({ word, said: t, kind, hint_level: h.level, hint_source: h.source, petals_filled: filled });
        if (seq !== this.attemptSeq || s.getActiveWord() !== word) return;
        s.setHint(h);
        // Feedback sits right under 'I heard: "<t>"', leading the hint line (the name card has
        // no separate feedback row): "Close in meaning. …" / "Sounds close. …" / hint alone.
        const feedback = attemptFeedback(kind);
        s.setHeardFeedback(feedback);
        const line = hintWithFeedback(h.text, feedback);
        this.safe("setHint", () => this.d.nameCard.setHint(line, hintKindForLevel(h.level)));
        this.sfx("HintCue");
        if (h.level === 3) {
            this.safe("speakWord", () => this.d.audio.speakWord(word));
            s.setLastSpoken(word);
        }
        this.safe("onHintSource", () => this.d.onHintSource(h.source));
    }

    // ------------------------------------------------------------ UI event handlers

    private selectPetal(index: number): void {
        if (!this.d.state.isPractising()) return;
        const id = PETAL_IDS[index];
        if (!id) return;
        this.d.state.setCurrentPetal(id, true);
        this.safe("setCurrentPetal", () => this.d.wheel.setCurrentPetal(index));
    }

    private helpMe(): void {
        const s = this.d.state;
        const word = s.getActiveWord();
        if (!s.isPractising() || !word) return;
        const cur = s.getCurrentPetal();
        const id: PetalId = (cur && s.isCurrentPetalExplicit() ? cur : null) ?? s.firstEmptyPetal() ?? "use";
        const entry = getObject(word);
        if (!entry) {
            print(TAG + "no catalog entry for '" + word + "' — no help choices");
            return;
        }
        this.helpPetal = id;
        s.setCurrentPetal(id, true);
        this.safe("setCurrentPetal", () => this.d.wheel.setCurrentPetal(petalIndex(id)));
        this.safe("hideActionBar", () => this.d.actionBar.hideActionBar());
        this.safe("showHelpChoices", () =>
            this.d.helpChoices.showHelpChoices("Which fits? · " + PETAL_PROMPTS[id], entry.choices[id].choices)
        );
        this.helpOpen = true;
    }

    private choice(index: number, text: string): void {
        if (!this.helpOpen) return;
        const word = this.d.state.getActiveWord();
        const petal = this.helpPetal;
        const entry = word ? getObject(word) : null;
        if (!entry || !petal) {
            this.closeHelp();
            return;
        }
        const pc = entry.choices[petal];
        if (pc.correctIndex === index) {
            this.fillPetal(petal, text || pc.choices[index] || "");
            this.closeHelp();
        } else {
            this.safe("markChoiceWrong", () => this.d.helpChoices.markChoiceWrong(index));
        }
    }

    private closeHelp(): void {
        if (!this.helpOpen) return;
        this.safe("hideHelpChoices", () => this.d.helpChoices.hideHelpChoices());
        this.helpOpen = false;
        this.helpPetal = null;
        if (this.d.state.isPractising()) this.safe("showActionBar", () => this.d.actionBar.showActionBar());
    }

    private iSaidIt(): void {
        if (this.d.state.isPractising()) this.found("(I said it)");
    }

    private skip(): void {
        const s = this.d.state;
        const word = s.getActiveWord();
        if (!s.isPractising() || !word) return;
        s.markSkipped(word);
        this.close();
        this.paintProgress();
        print(TAG + "skipped '" + word + "'");
        if (s.allResolved()) this.d.schedule(0.6, () => this.showSessionEnd());
    }

    // ------------------------------------------------------------ resolution

    private found(said: string): void {
        const s = this.d.state;
        const word = s.getActiveWord();
        if (!word) return;
        const lvl = Math.max(0, Math.min(3, Math.round(s.getHintLevel() || 0))) as 0 | 1 | 2 | 3;
        this.emit({
            word,
            said,
            kind: "correct",
            hint_level: lvl,
            hint_source: s.getHintSource(),
            petals_filled: s.petalsFilled(),
        });
        s.markFound(word);
        this.sfx("WordFoundChime");
        const labelPos = this.foundLabelPosition(word);
        this.close();
        this.safe("showFoundWord", () => this.d.foundWords.showFoundWord(word, labelPos));
        this.d.schedule(this.d.settings.foundLabelBigSeconds, () => {
            this.safe("setFoundWordCompact", () => this.d.foundWords.setFoundWordCompact(word, true));
            if (this.compactWords.indexOf(word) < 0) this.compactWords.push(word);
        });
        this.paintProgress();
        print(TAG + "found '" + word + "' (hint level " + lvl + ")");
        if (s.allResolved()) this.d.schedule(1.2, () => this.showSessionEnd());
    }

    private foundLabelPosition(word: string): vec3 {
        if (this.layout) return toLens(this.layout.foundLabel.position);
        const tag = this.d.targets.getTag(word);
        if (tag) {
            return new vec3(tag.center.x, tag.center.y + tag.halfSize.y + LAYOUT.foundLabelAboveTopCm, tag.center.z);
        }
        const ray = this.d.gaze.getGazeRay();
        return ray.origin.add(ray.direction.normalize().uniformScale(60));
    }

    private showSessionEnd(): void {
        const s = this.d.state;
        if (!s.allResolved() || s.isPractising()) return;
        const ray = this.d.gaze.getGazeRay();
        const eye = ray.origin;
        const ahead = eye.add(ray.direction.normalize().uniformScale(LAYOUT.sessionEndDistanceCm));
        const p = new vec3(ahead.x, Math.max(ahead.y, LAYOUT.sessionEndMinY), ahead.z);
        const toEye = eye.sub(p);
        const fwd = toEye.length > 1e-3 ? toEye.normalize() : new vec3(0, 0, 1);
        this.placeRoot("sessionEnd", this.d.sessionEnd, p, fwd, vec3.up());
        const pr = s.progress();
        this.safe("showSessionEnd", () => this.d.sessionEnd.showSessionEnd(pr.found, pr.total));
        this.sessionEndShowing = true;
        if (this.sessionEndTimer) this.sessionEndTimer.cancel();
        this.sessionEndTimer = this.d.schedule(this.d.settings.sessionEndSeconds, () => {
            this.sessionEndTimer = null;
            if (!this.sessionEndShowing) return;
            this.safe("hideSessionEnd", () => this.d.sessionEnd.hideSessionEnd());
            this.sessionEndShowing = false;
        });
        print(TAG + "session end " + pr.found + "/" + pr.total);
    }

    private paintProgress(): void {
        const p = this.d.state.progress();
        this.safe("setProgress", () => this.d.dayProgress.setProgress(p.found, p.total));
    }

    // ------------------------------------------------------------ helpers

    /** Every counter object except the counter itself (stand-ins + tagged targets), for the tray. */
    private trayObstacles(): Box[] {
        const out: Box[] = [];
        try {
            for (const b of this.d.targets.getStandInBounds()) {
                if (b.name === KITCHEN_COUNTER_NAME) continue;
                if (b.sceneObject && !isNull(b.sceneObject) && !b.sceneObject.isEnabledInHierarchy) continue;
                out.push({ center: b.center, halfSize: b.halfSize });
            }
            for (const w of this.d.targets.getDotWords()) {
                const tag = this.d.targets.getTag(w);
                if (tag) out.push({ center: tag.center, halfSize: tag.halfSize });
            }
        } catch (e) {
            print(TAG + "tray obstacles unavailable: " + e);
        }
        return out;
    }

    /** Hides every target dot while a wheel is open (enabled = false on the dots root). */
    private setDotsHostEnabled(on: boolean): void {
        this.safe(on ? "showDots" : "hideDots", () => {
            const so = this.d.dots.getSceneObject();
            if (so && !isNull(so) && so.enabled !== on) so.enabled = on;
        });
    }

    private poseRoot(label: string, comp: HasSceneObject, pose: Pose): void {
        this.placeRoot(label, comp, toLens(pose.position), toLens(pose.forward), toLens(pose.up));
    }

    /** quat.lookAt maps local +Z to `forward`. */
    private placeRoot(label: string, comp: HasSceneObject, pos: vec3, forward: vec3, up: vec3): void {
        this.safe("pose " + label, () => {
            const t = comp.getSceneObject().getTransform();
            t.setWorldPosition(pos);
            t.setWorldRotation(quat.lookAt(forward, up));
        });
    }

    private sfx(name: string): void {
        this.safe("play " + name, () => this.d.audio.play(name));
    }

    private emit(r: AttemptRecord): void {
        this.safe("emitAttempt", () => this.d.emitAttempt(r));
    }

    private safe(label: string, fn: () => void): void {
        try {
            fn();
        } catch (e) {
            print(TAG + label + " failed: " + e);
        }
    }
}
