// WhatsitGuidanceController.ts — PLAIN class (not a @component) for Whatsit guidance.
//
// Owns: the edge-of-view arrow toward the next target (shown after an out-of-view
// delay, posed every frame while shown), the once-per-episode OutOfViewChime when the
// target is far off-axis, and the compact found-word labels that appear only while
// the user looks at that object.
// Deps (constructed by WhatsitMain in its OnStart handler, ticked by Main's UpdateEvent):
// WhatsitEdgeArrowUI, WhatsitFoundWordsUI, WhatsitGazeDwell, WhatsitAudio, SessionState,
// WhatsitTargets, getCompactFoundWords(), GuidanceSettings; pure helpers from
// WhatsitPracticeLayout; LAYOUT / VIEW from WhatsitSceneContracts.
// Must not: create scene objects or components, bind events, create text components or
// UIKit directly, call UI show/hide/visibility methods except on state changes
// (setEdgeArrowPose is the one per-frame call), or print per frame.

import { Vec3 } from "./WhatsitObjectData";
import { LAYOUT, VIEW } from "./WhatsitSceneContracts";
import { edgeArrowPlacement } from "./WhatsitPracticeLayout";
import { SessionState } from "./WhatsitSessionState";
import { WhatsitTargets } from "./WhatsitTargets";
import { WhatsitGazeDwell } from "./WhatsitGazeDwell";
import { WhatsitAudio } from "./WhatsitAudio";
import { WhatsitEdgeArrowUI } from "./WhatsitEdgeArrowUI";
import { WhatsitFoundWordsUI } from "./WhatsitFoundWordsUI";

export type GuidanceSettings = { edgeArrowDelaySeconds: number };

export type GuidanceDeps = {
    edgeArrow: WhatsitEdgeArrowUI;
    foundWords: WhatsitFoundWordsUI;
    gaze: WhatsitGazeDwell;
    audio: WhatsitAudio;
    state: SessionState;
    targets: WhatsitTargets;
    /** Words whose label has gone compact (from the practice controller). */
    getCompactFoundWords: () => string[];
    settings: GuidanceSettings;
};

export class WhatsitGuidanceController {
    private deps: GuidanceDeps;
    private arrowShown = false;
    private outTimer = 0;
    private chimed = false;
    private labelVisible: { [word: string]: boolean } = {};
    private errorReported = false;

    constructor(deps: GuidanceDeps) {
        this.deps = deps;
    }

    start(): void {
        this.deps.edgeArrow.hideEdgeArrow();
        this.arrowShown = false;
        this.outTimer = 0;
        this.chimed = false;
        print("[WhatsitGuidance] started");
    }

    update(dt: number): void {
        try {
            this.updateArrow(dt);
            this.updateLabels();
        } catch (e) {
            if (!this.errorReported) {
                this.errorReported = true;
                print("[WhatsitGuidance] update error (reported once): " + e);
            }
        }
    }

    // ------------------------------------------------------------ edge arrow

    private updateArrow(dt: number): void {
        const d = this.deps;
        const point = this.arrowTargetPoint();
        if (!point) {
            this.hideArrow();
            this.outTimer = 0;
            this.chimed = false;
            return;
        }

        const ray = d.gaze.getGazeRay();
        const eye = WhatsitGuidanceController.toV(ray.origin);
        const fwd = WhatsitGuidanceController.toV(ray.direction);
        const up: Vec3 = { x: 0, y: 1, z: 0 };

        const pl = edgeArrowPlacement(eye, fwd, up, point, {
            distanceCm: LAYOUT.edgeArrowDistanceCm,
            halfHDeg: VIEW.halfHDeg,
            halfVDeg: VIEW.halfVDeg,
            edgeFraction: LAYOUT.edgeArrowEdgeFraction,
        });

        if (pl.inView) {
            this.hideArrow();
            this.outTimer = 0;
            this.chimed = false;
            return;
        }

        this.outTimer += dt;
        if (this.outTimer >= d.settings.edgeArrowDelaySeconds) {
            const rot = quat.lookAt(WhatsitGuidanceController.toVec3(pl.axisZ), WhatsitGuidanceController.toVec3(pl.axisY));
            d.edgeArrow.setEdgeArrowPose(WhatsitGuidanceController.toVec3(pl.position), rot);
            if (!this.arrowShown) {
                d.edgeArrow.showEdgeArrow();
                this.arrowShown = true;
            }
        }

        if (pl.offAxisDeg > LAYOUT.outOfViewChimeDeg && !this.chimed) {
            d.audio.play("OutOfViewChime");
            this.chimed = true;
        }
    }

    /** The anchor of the word the arrow should point at, or null when no arrow applies. */
    private arrowTargetPoint(): Vec3 | null {
        const s = this.deps.state;
        if (s.isTagMode() || s.getPhase() === "complete") return null;
        const word = s.isPractising() ? s.getActiveWord() : s.nextTarget();
        if (!word) return null;
        const tag = this.deps.targets.getTag(word);
        return tag ? tag.anchor : null;
    }

    private hideArrow(): void {
        if (this.arrowShown) {
            this.deps.edgeArrow.hideEdgeArrow();
            this.arrowShown = false;
        }
    }

    // ------------------------------------------------------------ compact labels

    private updateLabels(): void {
        const d = this.deps;
        const words = d.getCompactFoundWords() || [];
        for (let i = 0; i < words.length; i++) {
            const word = words[i];
            if (!d.foundWords.hasFoundWord(word)) continue;
            const tag = d.targets.getTag(word);
            const visible = tag
                ? d.gaze.isLookingAt(WhatsitGuidanceController.toVec3(tag.center), LAYOUT.foundLabelGazeConeDeg)
                : false;
            if (this.labelVisible[word] !== visible) {
                d.foundWords.setFoundWordVisible(word, visible);
                this.labelVisible[word] = visible;
            }
        }
    }

    // ------------------------------------------------------------ conversions

    private static toV(v: vec3): Vec3 {
        return { x: v.x, y: v.y, z: v.z };
    }

    private static toVec3(v: Vec3): vec3 {
        return new vec3(v.x, v.y, v.z);
    }
}
