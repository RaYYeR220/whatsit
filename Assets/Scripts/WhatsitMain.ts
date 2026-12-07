// WhatsitMain.ts — entry @component on WhatsitSystems/WhatsitMain. Orchestration table only.
//
// Owns: @input validation, the pure SessionState / HintEngine / attempt sinks, building
// the three controllers (practice, setup, guidance) in OnStart, cross-component wiring
// (speech -> practice, targets -> practice/setup, gaze dwell provider), the per-frame
// tick for guidance + setup, and the public LEAF/seam API:
//   getState(), onAttempt, addAttemptSink(), setHintAiProvider(), setFeatureChecker(),
//   setAttemptClassifier(), getAttemptLog(), getLiveStatus().
// Live services (started at the end of OnStart, all fail soft): the therapist room link
//   (WhatsitRealtime: voice-bridge transcripts -> SpeechInput, `targets` signal -> REST re-read
//   -> Targets), the attempt logger (WhatsitCloud: database row + live broadcast, next to the
//   in-memory sink) and the AI layer (WhatsitGeminiLayer: classifier, feature check, hint).
// @inputs: 11 UI modules, WhatsitSpeechInput, WhatsitGazeDwell, WhatsitTargets, WhatsitAudio,
//   internetModule (optional; falls back to the platform module), six tunables (see exposure plan).
// Must not: touch a sibling component in onAwake (everything cross-component runs in
//   onStart), create text or UI primitives (UI modules own all UI), move UI roots (the
//   practice / guidance / setup controllers own the dynamic root poses).

import Event, { PublicApi } from "InteractionKit.lspkg/Utils/Event";
import { WhatsitTargetDotsUI } from "./WhatsitTargetDotsUI";
import { WhatsitPetalWheelUI } from "./WhatsitPetalWheelUI";
import { WhatsitNameCardUI } from "./WhatsitNameCardUI";
import { WhatsitActionBarUI } from "./WhatsitActionBarUI";
import { WhatsitHelpChoicesUI } from "./WhatsitHelpChoicesUI";
import { WhatsitFoundWordsUI } from "./WhatsitFoundWordsUI";
import { WhatsitDayProgressUI } from "./WhatsitDayProgressUI";
import { WhatsitSessionEndUI } from "./WhatsitSessionEndUI";
import { WhatsitEdgeArrowUI } from "./WhatsitEdgeArrowUI";
import { WhatsitSetupPanelUI } from "./WhatsitSetupPanelUI";
import { WhatsitTagWordPickerUI } from "./WhatsitTagWordPickerUI";
import { WhatsitSpeechInput } from "./WhatsitSpeechInput";
import { WhatsitGazeDwell } from "./WhatsitGazeDwell";
import type { WhatsitDwellTarget } from "./WhatsitGazeDwell";
import { WhatsitTargets } from "./WhatsitTargets";
import { WhatsitAudio } from "./WhatsitAudio";
import { SessionState } from "./WhatsitSessionState";
import type { WhatsitStateSnapshot } from "./WhatsitSessionState";
import { HintEngine, StubAiHintProvider } from "./WhatsitHintEngine";
import type { HintAiProvider } from "./WhatsitHintEngine";
import { MemoryAttemptSink } from "./WhatsitAttemptLog";
import type { AttemptSink } from "./WhatsitAttemptLog";
import { WhatsitPracticeController } from "./WhatsitPracticeController";
import { WhatsitSetupController } from "./WhatsitSetupController";
import { WhatsitGuidanceController } from "./WhatsitGuidanceController";
import type { AttemptClassifier, AttemptRecord, FeatureChecker, HintSource } from "./WhatsitObjectData";
import { DWELL_ID } from "./WhatsitSceneContracts";
import type { ScheduledHandle } from "./WhatsitSceneContracts";
import { RealtimeSpeechSource, RealtimeTargetsSource, TickClock, WhatsitRealtime } from "./WhatsitRealtime";
import type { RoomStatus } from "./WhatsitRealtime";
import { CloudAttemptSink, LIVE_CONFIG, WhatsitCloud } from "./WhatsitCloud";
import { WhatsitGeminiLayer } from "./WhatsitGeminiLayer";

// Wireframe every ColliderComponent / BodyComponent in the scene (dots, petals, buttons, tag
// colliders) for hit-zone diagnosis. Developer switch; flip and restart the preview to apply.
const DEBUG_COLLIDERS = false;

@component
export class WhatsitMain extends BaseScriptComponent {
    // ---- network module for the therapist room + backend (falls back to the platform module)
    @input
    @allowUndefined
    @hint("InternetModule asset for the therapist room link and the backend")
    internetModule!: InternetModule;

    // ---- UI modules (each sits on its own root SceneObject; wired by the bootstrap)
    @input targetDotsUI!: WhatsitTargetDotsUI;
    @input petalWheelUI!: WhatsitPetalWheelUI;
    @input nameCardUI!: WhatsitNameCardUI;
    @input actionBarUI!: WhatsitActionBarUI;
    @input helpChoicesUI!: WhatsitHelpChoicesUI;
    @input foundWordsUI!: WhatsitFoundWordsUI;
    @input dayProgressUI!: WhatsitDayProgressUI;
    @input sessionEndUI!: WhatsitSessionEndUI;
    @input edgeArrowUI!: WhatsitEdgeArrowUI;
    @input setupPanelUI!: WhatsitSetupPanelUI;
    @input tagWordPickerUI!: WhatsitTagWordPickerUI;

    // ---- system components (siblings under WhatsitSystems)
    @input speechInput!: WhatsitSpeechInput;
    @input gazeDwell!: WhatsitGazeDwell;
    @input targets!: WhatsitTargets;
    @input audio!: WhatsitAudio;

    // ---- tunables
    @input
    @hint("Petals filled before the name card appears")
    @widget(new SliderWidget(1, 6, 1))
    petalsBeforeName: number = 2;

    @input
    @hint("How long the AI hint layer may take before the template/prewritten hint is used")
    @widget(new SliderWidget(1, 10, 0.5))
    hintAiTimeoutSeconds: number = 3;

    @input
    @hint("Seconds the found word stays big before shrinking to a compact label")
    @widget(new SliderWidget(1, 10, 0.5))
    foundLabelBigSeconds: number = 3;

    @input
    @hint("Seconds the session-complete card stays up")
    @widget(new SliderWidget(2, 15, 0.5))
    sessionEndSeconds: number = 4;

    @input
    @hint("Seconds a target must be out of view before the edge arrow shows")
    @widget(new SliderWidget(0, 5, 0.1))
    edgeArrowDelaySeconds: number = 1.5;

    @input
    @hint("Distance from the eye to the near tray (action bar / help choices)")
    @widget(new SliderWidget(65, 95, 1))
    trayDistanceCm: number = 75;

    private state: SessionState = new SessionState([]);
    private hints: HintEngine | null = null;
    private memorySink: MemoryAttemptSink | null = null;
    private sinks: AttemptSink[] = [];
    private onAttemptEvent: Event<AttemptRecord> = new Event<AttemptRecord>();
    readonly onAttempt: PublicApi<AttemptRecord> = this.onAttemptEvent.publicApi();

    private practice: WhatsitPracticeController | null = null;
    private setup: WhatsitSetupController | null = null;
    private guidance: WhatsitGuidanceController | null = null;
    private pendingFeatureChecker: FeatureChecker | null = null;
    private pendingClassifier: AttemptClassifier | null = null;
    private started = false;
    private wired = false;

    // Live services: one frame-ticked clock for heartbeats, reconnects and AI timeouts.
    private liveClock: TickClock = new TickClock();
    private room: WhatsitRealtime | null = null;
    private gemini: WhatsitGeminiLayer | null = null;
    private bridgeHeard = false;

    onAwake(): void {
        // Own-field construction only: nothing here reaches a sibling component.
        this.hints = new HintEngine({
            ai: new StubAiHintProvider(),
            timeoutMs: this.hintAiTimeoutSeconds * 1000,
            delay: (ms: number) => this.delay(ms),
        });
        this.memorySink = new MemoryAttemptSink((line: string) => print("[WhatsitAttempt] " + line));
        this.sinks.push(this.memorySink);

        const missing = this.missingInputs();
        if (missing.length > 0) {
            print("[WhatsitMain] ERROR: required @input not wired: " + missing.join(", ") + " — check the bootstrap wiring.");
            return;
        }
        this.wired = true;
        this.createEvent("OnStartEvent").bind(() => this.onStart());
        this.createEvent("UpdateEvent").bind(() => this.onUpdate());
        this.createEvent("OnDestroyEvent").bind(() => this.stopLiveServices());
        if (DEBUG_COLLIDERS) {
            this.applyColliderDebug(true);
        }
    }

    // ------------------------------------------------------------------ public API (LEAF + seams)

    /** LEAF read model. Safe before start (returns the pure state only). */
    getState(): WhatsitStateSnapshot {
        if (this.started) {
            this.state.setDots(this.targets.getDotWords(), this.targets.getDotPositions());
            this.state.setLastSfx(this.audio.getLastPlayed());
        }
        return this.state.snapshot();
    }

    /** Seam for the later REST attempt logger. */
    addAttemptSink(sink: AttemptSink): void {
        if (sink && this.sinks.indexOf(sink) < 0) this.sinks.push(sink);
    }

    /** Seam for the later Gemini hint layer (null = no AI; template/prewritten only). */
    setHintAiProvider(provider: HintAiProvider | null): void {
        if (this.hints) this.hints.setAiProvider(provider);
    }

    /** Seam: validate spoken features before they fill a petal (null = accept). */
    setFeatureChecker(fn: FeatureChecker | null): void {
        this.pendingFeatureChecker = fn;
        if (this.practice) this.practice.setFeatureChecker(fn);
    }

    /** Seam: replace the local attempt classifier (null = local classifyAttempt). */
    setAttemptClassifier(fn: AttemptClassifier | null): void {
        this.pendingClassifier = fn;
        if (this.practice) this.practice.setAttemptClassifier(fn);
    }

    /** Every attempt recorded this session (copy). */
    getAttemptLog(): AttemptRecord[] {
        return this.memorySink ? this.memorySink.records.slice() : [];
    }

    /** Live-service read model: room link state, voice bridge seen, AI model + last decision. */
    getLiveStatus(): { room: RoomStatus; voiceBridgeHeard: boolean; aiModel: string; aiToken: boolean; aiLast: string } {
        const g = this.gemini;
        const last = g ? g.getLastActivity() : null;
        return {
            room: this.room ? this.room.getStatus() : "offline",
            voiceBridgeHeard: this.bridgeHeard,
            aiModel: g ? g.getModel() : "",
            aiToken: g ? g.hasToken() : false,
            aiLast: last ? last.call + " " + last.source + ": " + last.detail : "",
        };
    }

    // ------------------------------------------------------------------ lifecycle

    private onStart(): void {
        if (!this.wired || !this.hints) return;
        const targets = this.targets;
        this.state.setTargets(targets.getTargets());

        const practice = new WhatsitPracticeController({
            state: this.state,
            hints: this.hints,
            audio: this.audio,
            speech: this.speechInput,
            gaze: this.gazeDwell,
            targets: targets,
            dots: this.targetDotsUI,
            wheel: this.petalWheelUI,
            nameCard: this.nameCardUI,
            actionBar: this.actionBarUI,
            helpChoices: this.helpChoicesUI,
            foundWords: this.foundWordsUI,
            dayProgress: this.dayProgressUI,
            sessionEnd: this.sessionEndUI,
            settings: {
                petalsBeforeName: this.petalsBeforeName,
                foundLabelBigSeconds: this.foundLabelBigSeconds,
                sessionEndSeconds: this.sessionEndSeconds,
                trayDistanceCm: this.trayDistanceCm,
            },
            schedule: (seconds: number, fn: () => void) => this.schedule(seconds, fn),
            emitAttempt: (r: AttemptRecord) => this.emitAttempt(r),
            onHintSource: (source: HintSource) => this.forwardHintSource(source),
        });
        this.practice = practice;
        if (this.pendingFeatureChecker) practice.setFeatureChecker(this.pendingFeatureChecker);
        if (this.pendingClassifier) practice.setAttemptClassifier(this.pendingClassifier);

        this.setup = new WhatsitSetupController({
            panel: this.setupPanelUI,
            picker: this.tagWordPickerUI,
            dots: this.targetDotsUI,
            targets: targets,
            gaze: this.gazeDwell,
            audio: this.audio,
            setPracticeTagMode: (on: boolean) => practice.setTagMode(on),
        });

        this.guidance = new WhatsitGuidanceController({
            edgeArrow: this.edgeArrowUI,
            foundWords: this.foundWordsUI,
            gaze: this.gazeDwell,
            audio: this.audio,
            state: this.state,
            targets: targets,
            getCompactFoundWords: () => practice.getCompactFoundWords(),
            settings: { edgeArrowDelaySeconds: this.edgeArrowDelaySeconds },
        });

        // Speech -> practice; listening chip on the action bar.
        this.speechInput.onTranscript.add((e) => practice.handleTranscript(e.text, e.isFinal));
        this.speechInput.onListeningChanged.add((on: boolean) => this.actionBarUI.setListening(on));
        // Targets -> practice state + setup readout; dot re-home -> dot states.
        targets.onTargetsChanged.add((words: string[]) => this.onTargetsChanged(words));
        targets.onDotsRehomed.add(() => practice.refreshDots());
        // Gaze dwell: one provider for every dwell-able UI target; a quiet tick on dwell select.
        this.gazeDwell.setTargetProvider(() => this.collectDwellTargets());
        this.gazeDwell.onDwellSelected.add(() => this.audio.play("SelectTick"));

        practice.start();
        this.setup.start();
        this.guidance.start();
        this.started = true;

        if (DEBUG_COLLIDERS) {
            this.applyColliderDebug(true); // tag colliders exist only after setup.start()
        }
        print("[WhatsitMain] started: targets=" + this.state.getTargets().join(",") +
            " dots=" + targets.getDotWords().join(","));

        this.startLiveServices();
    }

    private onUpdate(): void {
        this.liveClock.tick(getDeltaTime());
        if (!this.started) return;
        const dt = getDeltaTime();
        if (this.guidance) this.guidance.update(dt);
        if (this.setup) this.setup.update(dt);
    }

    // ------------------------------------------------------------------ live services

    /**
     * Plugs the backend, the therapist room and the AI layer into the existing seams. Each
     * piece fails soft: without a network the bundled list, the local classifier, accept-all
     * features and the template/prewritten hints keep the practice working unchanged.
     */
    private startLiveServices(): void {
        // AI layer first: it needs no network module (the gateway has its own).
        try {
            const gemini = new WhatsitGeminiLayer({
                delay: (ms: number) => this.liveClock.delay(ms),
                timeoutMs: this.hintAiTimeoutSeconds * 1000,
            });
            this.gemini = gemini;
            this.setAttemptClassifier(gemini.classifier);
            this.setFeatureChecker(gemini.featureChecker);
            this.setHintAiProvider(gemini.hintProvider);
            print("[WhatsitMain] AI layer ready: " + gemini.getModel() + (gemini.hasToken() ? "" : " (no gateway token yet: local fallbacks)"));
        } catch (e) {
            print("[WhatsitMain] AI layer unavailable, local layers only: " + e);
        }

        let internet: InternetModule | null = this.internetModule || null;
        if (!internet) {
            try {
                internet = require("LensStudio:InternetModule") as InternetModule;
            } catch (e) {
                internet = null;
            }
        }
        if (!internet) {
            print("[WhatsitMain] no InternetModule: therapist room and attempt logging stay offline");
            this.setLiveStatusLine("offline");
            return;
        }

        try {
            const cloud = new WhatsitCloud(internet);
            const room = new WhatsitRealtime({
                internet: internet,
                clock: this.liveClock,
                url: LIVE_CONFIG.url,
                apiKey: LIVE_CONFIG.publishableKey,
                topic: LIVE_CONFIG.topic,
            });
            this.room = room;

            // The voice bridge is a preview stand-in for the glasses' microphone: register it in
            // the editor only. On Specs the on-device ASR is the one speech source.
            let isEditor = false;
            try {
                isEditor = global.deviceInfoSystem.isEditor();
            } catch (e) {
                isEditor = false;
            }
            if (isEditor) {
                const voice = new RealtimeSpeechSource(room);
                voice.onHeard(() => {
                    if (this.bridgeHeard) return;
                    this.bridgeHeard = true;
                    this.setLiveStatusLine(room.getStatus());
                });
                this.speechInput.addSource(voice);
            }
            this.targets.addSource(new RealtimeTargetsSource(room, cloud));
            this.addAttemptSink(new CloudAttemptSink(cloud, room));

            room.onStatus((s: RoomStatus) => this.setLiveStatusLine(s));
            room.connect();
        } catch (e) {
            print("[WhatsitMain] live services failed to start; practice continues offline: " + e);
            this.setLiveStatusLine("offline");
        }
    }

    private stopLiveServices(): void {
        if (this.room) this.room.disconnect();
    }

    /** Caregiver-facing one-liner on the setup panel. */
    private setLiveStatusLine(s: RoomStatus): void {
        const text =
            s === "live"
                ? this.bridgeHeard
                    ? "Live · voice bridge connected"
                    : "Live · therapist room connected"
                : s === "connecting"
                  ? "Connecting to the therapist room…"
                  : "Offline · using the list on the glasses";
        try {
            this.setupPanelUI.setStatusLine(text);
        } catch (e) {
            print("[WhatsitMain] status line failed: " + e);
        }
    }

    // ------------------------------------------------------------------ wiring helpers

    private onTargetsChanged(words: string[]): void {
        if (this.practice) this.practice.onTargetsChanged(words);
        if (this.setup) this.setup.refreshTodayList();
    }

    private forwardHintSource(source: HintSource): void {
        if (this.setup) this.setup.setHintSource(source);
    }

    private emitAttempt(r: AttemptRecord): void {
        this.state.setLastAttempt(r);
        for (const sink of this.sinks) {
            try {
                sink.record(r);
            } catch (e) {
                print("[WhatsitMain] attempt sink failed: " + e);
            }
        }
        this.onAttemptEvent.invoke(r);
    }

    /** Union of the dwell-able targets; dot targets are dropped while practising or tagging. */
    private collectDwellTargets(): WhatsitDwellTarget[] {
        const out: WhatsitDwellTarget[] = [];
        const practice = this.practice;
        const setup = this.setup;
        const dropDots = (practice !== null && practice.isPractising()) || (setup !== null && setup.isTagMode());
        const take = (list: WhatsitDwellTarget[] | null | undefined) => {
            if (!list) return;
            for (const t of list) {
                if (dropDots && t.id.indexOf(DWELL_ID.dotPrefix) === 0) continue;
                out.push(t);
            }
        };
        take(this.targetDotsUI.getDwellTargets());
        if (this.petalWheelUI.isOpen()) take(this.petalWheelUI.getDwellTargets());
        take(this.actionBarUI.getDwellTargets());
        take(this.helpChoicesUI.getDwellTargets());
        return out;
    }

    private delay(ms: number): Promise<void> {
        return new Promise<void>((resolve) => {
            const ev = this.createEvent("DelayedCallbackEvent");
            ev.bind(() => resolve());
            ev.reset(Math.max(0, ms) / 1000);
        });
    }

    private schedule(seconds: number, fn: () => void): ScheduledHandle {
        let cancelled = false;
        const ev = this.createEvent("DelayedCallbackEvent");
        ev.bind(() => {
            if (cancelled) return;
            try {
                fn();
            } catch (e) {
                print("[WhatsitMain] scheduled callback failed: " + e);
            }
        });
        ev.reset(Math.max(0, seconds));
        return {
            cancel: () => {
                cancelled = true;
            },
        };
    }

    private missingInputs(): string[] {
        const missing: string[] = [];
        const refs: [string, unknown][] = [
            ["targetDotsUI", this.targetDotsUI],
            ["petalWheelUI", this.petalWheelUI],
            ["nameCardUI", this.nameCardUI],
            ["actionBarUI", this.actionBarUI],
            ["helpChoicesUI", this.helpChoicesUI],
            ["foundWordsUI", this.foundWordsUI],
            ["dayProgressUI", this.dayProgressUI],
            ["sessionEndUI", this.sessionEndUI],
            ["edgeArrowUI", this.edgeArrowUI],
            ["setupPanelUI", this.setupPanelUI],
            ["tagWordPickerUI", this.tagWordPickerUI],
            ["speechInput", this.speechInput],
            ["gazeDwell", this.gazeDwell],
            ["targets", this.targets],
            ["audio", this.audio],
        ];
        for (const [name, ref] of refs) {
            if (!ref) missing.push(name);
        }
        return missing;
    }

    private applyColliderDebug(enable: boolean): void {
        const count = global.scene.getRootObjectsCount();
        for (let i = 0; i < count; i++) {
            this.setColliderDebugAll(global.scene.getRootObject(i), enable);
        }
    }

    // Walks the tree from `obj` and toggles debugDrawEnabled on every Physics.ColliderComponent
    // and Physics.BodyComponent (getComponent("Physics.ColliderComponent") does not return bodies).
    private setColliderDebugAll(obj: SceneObject, enable: boolean): void {
        const c = obj.getComponent("Physics.ColliderComponent") as ColliderComponent | null;
        if (c) c.debugDrawEnabled = enable;
        const b = obj.getComponent("Physics.BodyComponent") as ColliderComponent | null;
        if (b) b.debugDrawEnabled = enable;
        for (let i = 0; i < obj.getChildrenCount(); i++) {
            this.setColliderDebugAll(obj.getChild(i), enable);
        }
    }
}
