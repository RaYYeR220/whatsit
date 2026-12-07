// WhatsitGazeDwell.ts — head-gaze dwell selection for Whatsit.
//
// Owns: the per-frame head-gaze ray (camera world position + normalized camera
// back, or a LEAF-simulated point), hover picking over the targets a provider
// supplies, dwell progress feedback (target.setProgress) and dwell selection
// (target.select() — the same path as a pinch), the onDwellSelected event.
// @inputs: cameraObject (head pose), dwellEnabled, dwellSeconds, gazeConeDeg,
// rearmSeconds.
// Must not: touch any sibling component in onAwake, import UI modules (targets
// arrive as WhatsitDwellTarget via setTargetProvider), own target visuals, or
// decide what a selection means (that is the target's select()).

import Event, { PublicApi } from "InteractionKit.lspkg/Utils/Event";
import { DwellTracker, pickGazeTarget } from "./WhatsitDwellCore";
import type { DwellCandidate, DwellUpdate } from "./WhatsitDwellCore";
import type { Vec3 } from "./WhatsitObjectData";

export type WhatsitDwellTarget = {
    id: string;
    sceneObject: SceneObject;
    radiusCm: number;
    dwellScale: number;
    select: () => void;
    setProgress: (t: number) => void;
};

@component
export class WhatsitGazeDwell extends BaseScriptComponent {
    @input @hint("Camera Object (head pose)") cameraObject!: SceneObject;
    @input dwellEnabled: boolean = true;
    @input @widget(new SliderWidget(0.5, 3, 0.1)) dwellSeconds: number = 1.0;
    @input @widget(new SliderWidget(1, 8, 0.5)) gazeConeDeg: number = 3;
    @input @widget(new SliderWidget(0.2, 2, 0.1)) rearmSeconds: number = 0.6;

    private readonly dwellSelectedEvent: Event<{ id: string }> = new Event<{ id: string }>();
    readonly onDwellSelected: PublicApi<{ id: string }> = this.dwellSelectedEvent.publicApi();

    private tracker: DwellTracker | null = null;
    private provider: (() => WhatsitDwellTarget[]) | null = null;
    private simulatedPoint: vec3 | null = null;
    private providerErrorLogged = false;

    onAwake(): void {
        if (!this.hasCamera()) {
            print("[WhatsitGazeDwell] ERROR: cameraObject @input is not wired — gaze dwell is disabled. Wire the Camera Object (head pose).");
            return;
        }
        this.tracker = new DwellTracker(this.dwellSeconds, this.rearmSeconds);
        this.createEvent("UpdateEvent").bind(() => this.tick());
        print("[WhatsitGazeDwell] ready (dwell " + this.dwellSeconds + " s, cone " + this.gazeConeDeg + " deg, rearm " + this.rearmSeconds + " s)");
    }

    // ------------------------------------------------------------ public API

    setTargetProvider(fn: (() => WhatsitDwellTarget[]) | null): void {
        if (this.tracker) {
            const cur = this.tracker.getCurrentId();
            if (cur !== null && this.provider) {
                const old = this.readTargets(this.provider);
                const t = old ? this.findTarget(old, cur) : null;
                if (t) this.setTargetProgress(t, 0);
            }
            this.tracker.reset();
        }
        this.provider = fn;
    }

    /** LEAF hook: while set, the gaze ray goes from the camera position toward this world point. */
    simulateGazeAt(point: vec3 | null): void {
        const wasSet = this.simulatedPoint !== null;
        this.simulatedPoint = point ? new vec3(point.x, point.y, point.z) : null;
        if (wasSet !== (this.simulatedPoint !== null)) {
            print("[WhatsitGazeDwell] simulated gaze " + (this.simulatedPoint ? "on" : "off"));
        }
    }

    isLookingAt(point: vec3, coneDeg: number): boolean {
        const ray = this.getGazeRay();
        const to = point.sub(ray.origin);
        const len = to.length;
        if (len < 1e-4) return false;
        const cos = Math.max(-1, Math.min(1, ray.direction.dot(to) / len));
        const deg = (Math.acos(cos) * 180) / Math.PI;
        return deg <= coneDeg;
    }

    getGazeRay(): { origin: vec3; direction: vec3 } {
        if (!this.hasCamera()) {
            return { origin: vec3.zero(), direction: new vec3(0, 0, -1) };
        }
        const transform = this.cameraObject.getTransform();
        const origin = transform.getWorldPosition();
        if (this.simulatedPoint) {
            const d = this.simulatedPoint.sub(origin);
            if (d.length > 1e-4) return { origin, direction: d.normalize() };
        }
        return { origin, direction: this.safeNormalize(transform.back) };
    }

    getCameraObject(): SceneObject {
        return this.cameraObject;
    }

    // ------------------------------------------------------------ per-frame

    private tick(): void {
        const tracker = this.tracker;
        if (!tracker || !this.provider) return;

        const targets = this.readTargets(this.provider);
        if (!targets) return;

        if (!this.dwellEnabled) {
            const cur = tracker.getCurrentId();
            if (cur !== null) {
                const t = this.findTarget(targets, cur);
                if (t) this.setTargetProgress(t, 0);
            }
            tracker.reset();
            return;
        }

        tracker.setDwellSeconds(this.dwellSeconds);
        tracker.setRearmSeconds(this.rearmSeconds);

        const valid: WhatsitDwellTarget[] = [];
        for (const t of targets) {
            if (this.isValidTarget(t)) valid.push(t);
        }
        const candidates: DwellCandidate[] = valid.map((t) => ({
            id: t.id,
            position: this.toVec3(t.sceneObject.getTransform().getWorldPosition()),
            radiusCm: isFinite(t.radiusCm) ? t.radiusCm : 0,
        }));

        const ray = this.getGazeRay();
        const hovered = pickGazeTarget(this.toVec3(ray.origin), this.toVec3(ray.direction), candidates, this.gazeConeDeg);

        let scale = 1;
        if (hovered !== null) {
            const ht = this.findTarget(valid, hovered);
            if (ht && typeof ht.dwellScale === "number" && isFinite(ht.dwellScale) && ht.dwellScale > 0) {
                scale = ht.dwellScale;
            }
        }

        const u: DwellUpdate = tracker.update(getDeltaTime(), hovered, scale);

        if (u.clearedId !== null) {
            const t = this.findTarget(targets, u.clearedId);
            if (t) this.setTargetProgress(t, 0);
        }
        if (u.progressId !== null) {
            const t = this.findTarget(targets, u.progressId);
            if (t) this.setTargetProgress(t, u.progress);
        }
        if (u.selectedId !== null) {
            const id = u.selectedId;
            const t = this.findTarget(targets, id);
            if (t) {
                this.setTargetProgress(t, 0);
                try {
                    t.select();
                } catch (e) {
                    print("[WhatsitGazeDwell] select() threw for '" + id + "': " + e);
                }
                print("[WhatsitGazeDwell] dwell selected '" + id + "'");
                try {
                    this.dwellSelectedEvent.invoke({ id });
                } catch (e) {
                    print("[WhatsitGazeDwell] onDwellSelected listener threw for '" + id + "': " + e);
                }
            }
        }
    }

    // ------------------------------------------------------------ helpers

    private hasCamera(): boolean {
        return !!this.cameraObject && !isNull(this.cameraObject);
    }

    private readTargets(fn: () => WhatsitDwellTarget[]): WhatsitDwellTarget[] | null {
        try {
            const list = fn();
            this.providerErrorLogged = false;
            return Array.isArray(list) ? list : [];
        } catch (e) {
            if (!this.providerErrorLogged) {
                print("[WhatsitGazeDwell] target provider threw: " + e);
                this.providerErrorLogged = true;
            }
            return null;
        }
    }

    private findTarget(list: WhatsitDwellTarget[], id: string): WhatsitDwellTarget | null {
        for (const t of list) {
            if (t && t.id === id) return t;
        }
        return null;
    }

    private isValidTarget(t: WhatsitDwellTarget): boolean {
        if (!t || typeof t.id !== "string" || t.id.length === 0) return false;
        const so = t.sceneObject;
        if (!so || isNull(so)) return false;
        return so.isEnabledInHierarchy;
    }

    private setTargetProgress(t: WhatsitDwellTarget, value: number): void {
        try {
            t.setProgress(value);
        } catch (e) {
            print("[WhatsitGazeDwell] setProgress threw for '" + t.id + "': " + e);
        }
    }

    private safeNormalize(v: vec3): vec3 {
        if (v.length < 1e-6) return new vec3(0, 0, -1);
        return v.normalize();
    }

    private toVec3(v: vec3): Vec3 {
        return { x: v.x, y: v.y, z: v.z };
    }
}
