// WhatsitSetupController.ts — caregiver setup panel controller (PLAIN class, not a @component).
//
// Owns: the caregiver setup flow — tag mode (gaze reticle -> pinch -> word picker -> tag),
// "Load tomorrow's list", today-list / last-hint / status readouts, collapse to a gear.
// Also owns the per-stand-in tag colliders ("TagCollider_<name>", disabled outside tag mode;
// the counter's collider is a reticle surface only — a hit on it tags the gazed point),
// the global physics probe used for the tag gaze ray, and the optional device-only
// WorldQuery hit-test session used as a fallback when the gaze misses every stand-in.
// Deps: WhatsitSetupPanelUI, WhatsitTagWordPickerUI, WhatsitTargetDotsUI (UI modules),
// WhatsitTargets, WhatsitGazeDwell, WhatsitAudio, and Main's setPracticeTagMode seam.
// Built by WhatsitMain in its OnStart handler; start() is called once by Main, update(dt)
// is ticked from Main's UpdateEvent.
// Must not: create text components or UIKit widgets, edit UI module internals, touch practice
// state directly (only through deps.setPracticeTagMode), or bind its own engine events.

import { OBJECT_WORDS } from "./WhatsitObjectData";
import { COUNTER_TOP_Y_CM, LAYOUT } from "./WhatsitSceneContracts";
import type { StandInBounds, WhatsitTargets } from "./WhatsitTargets";
import type { WhatsitGazeDwell } from "./WhatsitGazeDwell";
import type { WhatsitAudio } from "./WhatsitAudio";
import type { WhatsitSetupPanelUI } from "./WhatsitSetupPanelUI";
import type { WhatsitTagWordPickerUI } from "./WhatsitTagWordPickerUI";
import type { WhatsitTargetDotsUI } from "./WhatsitTargetDotsUI";

export type SetupDeps = {
    panel: WhatsitSetupPanelUI;
    picker: WhatsitTagWordPickerUI;
    dots: WhatsitTargetDotsUI;
    targets: WhatsitTargets;
    gaze: WhatsitGazeDwell;
    audio: WhatsitAudio;
    /** Main -> practice.setTagMode(on) (closes practice, updates state + dots). */
    setPracticeTagMode: (on: boolean) => void;
};

type TagHit = { object: SceneObject | null; point: vec3 };

type TagCollider = { object: SceneObject; collider: ColliderComponent; bounds: StandInBounds };

/** Reticle sits this far in front of the hit surface, toward the eye (cm). */
const RETICLE_LIFT_CM = 1;
/** Picker bottom stays this far above the surface top (cm). */
const PICKER_SURFACE_CLEARANCE_CM = 2;

export class WhatsitSetupController {
    private readonly deps: SetupDeps;

    private started = false;
    private tagMode = false;
    private pickerOpen = false;

    private lastHit: TagHit | null = null;
    private pendingHit: TagHit | null = null;

    private probe: Probe | null = null;
    private tagColliders: TagCollider[] = [];

    private hitSession: HitTestSession | null = null;
    private hitTestInFlight = false;
    private worldHitPoint: vec3 | null = null;

    constructor(deps: SetupDeps) {
        this.deps = deps;
    }

    // ------------------------------------------------------------------ lifecycle

    start(): void {
        if (this.started) return;
        this.started = true;

        const d = this.deps;

        d.panel.onTagModeToggled.add((args: { on: boolean }) => {
            this.setTagMode(!!(args && args.on));
        });
        d.panel.onLoadTomorrow.add(() => {
            d.targets.loadTomorrowSample();
            d.panel.setStatusLine("Loaded tomorrow's list");
            d.audio.play("SelectTick");
        });
        d.panel.onCloseSetup.add(() => {
            if (this.tagMode) this.setTagMode(false);
            d.panel.setCollapsed(true);
        });
        d.panel.onOpenSetup.add(() => {
            d.panel.setCollapsed(false);
        });
        d.picker.onTagWordPicked.add((args: { word: string }) => {
            if (!args || !args.word) return;
            this.commitTag(args.word);
        });
        d.picker.onCloseTagWordPicker.add(() => {
            if (!this.pickerOpen) return;
            this.pickerOpen = false;
            this.pendingHit = null;
            d.picker.hideTagWordPicker();
            // The reticle resumes on the next update() while tag mode is still on.
        });
        d.dots.onTagReticleSelected.add((args: { position: vec3 }) => {
            this.openPicker(args && args.position ? args.position : null);
        });

        try {
            this.probe = Physics.createGlobalProbe();
        } catch (e) {
            this.probe = null;
            print("[WhatsitSetup] physics probe unavailable: " + e);
        }

        this.buildTagColliders();
        this.initWorldQuery();

        // Initial paint.
        d.panel.setCollapsed(false);
        d.panel.setTagMode(false);
        this.refreshTodayList();
        d.panel.setHintSource("none yet");
        d.panel.setStatusLine("");

        print(
            "[WhatsitSetup] started: " +
                this.tagColliders.length +
                " tag colliders, worldQuery=" +
                (this.hitSession ? "on" : "off")
        );
    }

    update(dt: number): void {
        if (!this.started || !this.tagMode || this.pickerOpen) return;

        const ray = this.deps.gaze.getGazeRay();
        if (!ray || !ray.origin || !ray.direction) return;
        const origin = ray.origin;
        const dir = ray.direction.normalize();
        const end = origin.add(dir.uniformScale(LAYOUT.tagRayLengthCm));

        // Nearest hit on one of OUR tag colliders; every other collider (dots, UI) is ignored.
        let bestHit: RayCastHit | null = null;
        let bestBounds: StandInBounds | null = null;
        if (this.probe) {
            const hits: RayCastHit[] = this.probe.rayCastAllSync(origin, end) || [];
            for (let i = 0; i < hits.length; i++) {
                const hit = hits[i];
                if (!hit || !hit.collider || isNull(hit.collider)) continue;
                const bounds = this.boundsForColliderObject(hit.collider.getSceneObject());
                if (!bounds) continue;
                if (!bestHit || hit.distance < bestHit.distance) {
                    bestHit = hit;
                    bestBounds = bounds;
                }
            }
        }

        let reticle: vec3;
        if (bestHit && bestBounds) {
            const point = bestHit.position;
            // The counter collider is only a reticle surface: a hit on it (word === null) tags
            // the gazed POINT, not the whole counter's bounds.
            const object = bestBounds.word === null ? null : bestBounds.sceneObject;
            this.lastHit = { object: object, point: point };
            reticle = this.liftTowardEye(point, origin);
        } else {
            if (this.hitSession) this.requestWorldHit(origin, end);
            if (this.hitSession && this.worldHitPoint) {
                const point = this.worldHitPoint;
                this.lastHit = { object: null, point: point };
                reticle = this.liftTowardEye(point, origin);
            } else {
                const point = origin.add(dir.uniformScale(LAYOUT.tagFallbackDistanceCm));
                this.lastHit = { object: null, point: point };
                reticle = point;
            }
        }

        this.deps.dots.showTagReticle(reticle);
    }

    // ------------------------------------------------------------------ public API

    setTagMode(on: boolean): void {
        if (on === this.tagMode) return;
        this.tagMode = on;
        this.lastHit = null;
        this.worldHitPoint = null;

        this.deps.setPracticeTagMode(on);
        this.deps.panel.setTagMode(on);

        for (let i = 0; i < this.tagColliders.length; i++) {
            const tc = this.tagColliders[i];
            if (tc.collider && !isNull(tc.collider)) tc.collider.enabled = on;
        }

        if (!on) {
            this.deps.dots.hideTagReticle();
            if (this.pickerOpen) this.deps.picker.hideTagWordPicker();
            this.pickerOpen = false;
            this.pendingHit = null;
        }

        this.deps.panel.setStatusLine(on ? "" : "Tagging off");
        print("[WhatsitSetup] tag mode " + (on ? "on" : "off"));
    }

    isTagMode(): boolean {
        return this.tagMode;
    }

    refreshTodayList(): void {
        this.deps.panel.setTodayList(this.deps.targets.getTargets());
    }

    setHintSource(source: string): void {
        this.deps.panel.setHintSource(source);
    }

    // ------------------------------------------------------------------ tag flow

    private openPicker(position: vec3 | null): void {
        if (!this.tagMode) return;
        const d = this.deps;

        this.pickerOpen = true;
        if (this.lastHit) {
            this.pendingHit = this.lastHit;
        } else if (position) {
            this.pendingHit = { object: null, point: position };
        } else {
            this.pendingHit = null;
        }
        d.dots.hideTagReticle();

        const ray = d.gaze.getGazeRay();
        const eye = ray.origin;
        const dir = ray.direction.normalize();
        const ahead = eye.add(dir.uniformScale(LAYOUT.pickerDistanceCm));
        const surfaceTop = d.targets.getSurfaceTopY();
        const minY =
            (surfaceTop !== null && surfaceTop !== undefined ? surfaceTop : COUNTER_TOP_Y_CM) +
            LAYOUT.pickerHalfHeightCm +
            PICKER_SURFACE_CLEARANCE_CM;
        const p = new vec3(ahead.x, Math.max(ahead.y, minY), ahead.z);

        const pickerObj = d.picker.getSceneObject();
        if (pickerObj && !isNull(pickerObj)) {
            const tr = pickerObj.getTransform();
            tr.setWorldPosition(p);
            const toEye = eye.sub(p);
            if (toEye.length > 1e-4) {
                tr.setWorldRotation(quat.lookAt(toEye.normalize(), vec3.up()));
            }
        } else {
            print("[WhatsitSetup] picker root missing; showing picker unposed");
        }

        d.picker.showTagWordPicker(OBJECT_WORDS.slice());
        d.audio.play("SelectTick");
    }

    private commitTag(word: string): void {
        if (!this.pendingHit) return;
        const d = this.deps;

        const eye = d.gaze.getGazeRay().origin;
        const record = d.targets.makeTagRecord(word, this.pendingHit.object, this.pendingHit.point, eye);
        d.targets.setTag(record);

        d.picker.hideTagWordPicker();
        this.pickerOpen = false;
        this.pendingHit = null;

        d.panel.setStatusLine("Tagged: " + word);
        d.audio.play("SelectTick");
        print("[WhatsitSetup] tagged '" + word + "'");
    }

    // ------------------------------------------------------------------ helpers

    private buildTagColliders(): void {
        let list: StandInBounds[] = [];
        try {
            list = this.deps.targets.getStandInBounds() || [];
        } catch (e) {
            print("[WhatsitSetup] getStandInBounds failed: " + e);
            list = [];
        }

        for (let i = 0; i < list.length; i++) {
            const b = list[i];
            if (!b || !b.sceneObject || isNull(b.sceneObject)) continue;

            const obj = global.scene.createSceneObject("TagCollider_" + b.name);
            obj.setParent(b.sceneObject);
            const tr = obj.getTransform();
            tr.setWorldPosition(new vec3(b.center.x, b.center.y, b.center.z));
            tr.setWorldRotation(quat.quatIdentity());
            tr.setWorldScale(vec3.one());

            const c = obj.createComponent("Physics.ColliderComponent") as ColliderComponent;
            c.fitVisual = false;
            const box = Shape.createBoxShape();
            box.size = new vec3(
                Math.max(b.halfSize.x * 2, 0.5),
                Math.max(b.halfSize.y * 2, 0.5),
                Math.max(b.halfSize.z * 2, 0.5)
            );
            c.shape = box;
            c.enabled = this.tagMode;

            this.tagColliders.push({ object: obj, collider: c, bounds: b });
        }
    }

    private initWorldQuery(): void {
        this.hitSession = null;
        try {
            if (global.deviceInfoSystem.isEditor()) return;
            const wq = require("LensStudio:WorldQueryModule") as WorldQueryModule;
            const o = HitTestSessionOptions.create();
            o.filter = true;
            this.hitSession = wq.createHitTestSessionWithOptions(o);
        } catch (e) {
            this.hitSession = null;
            print("[WhatsitSetup] WorldQuery unavailable: " + e);
        }
    }

    /** At most one hit test in flight; the latest result lands in worldHitPoint. */
    private requestWorldHit(start: vec3, end: vec3): void {
        if (!this.hitSession || this.hitTestInFlight) return;
        this.hitTestInFlight = true;
        try {
            this.hitSession.hitTest(start, end, (res?: WorldQueryHitTestResult | null) => {
                this.hitTestInFlight = false;
                this.worldHitPoint = res ? res.position : null;
            });
        } catch (e) {
            this.hitTestInFlight = false;
            print("[WhatsitSetup] hitTest failed: " + e);
        }
    }

    private boundsForColliderObject(obj: SceneObject | null): StandInBounds | null {
        if (!obj || isNull(obj)) return null;
        for (let i = 0; i < this.tagColliders.length; i++) {
            const tc = this.tagColliders[i];
            if (!tc.object || isNull(tc.object)) continue;
            if (tc.object.isSame(obj)) return tc.bounds;
        }
        return null;
    }

    /** Move `point` RETICLE_LIFT_CM toward the eye so the reticle sits in front of the surface. */
    private liftTowardEye(point: vec3, eye: vec3): vec3 {
        const toEye = eye.sub(point);
        const len = toEye.length;
        if (len <= RETICLE_LIFT_CM) return point;
        return point.add(toEye.uniformScale(RETICLE_LIFT_CM / len));
    }
}
