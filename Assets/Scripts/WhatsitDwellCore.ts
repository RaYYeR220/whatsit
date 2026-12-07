// WhatsitDwellCore.ts — PURE gaze-dwell logic for Whatsit.
//
// Owns: picking which candidate the gaze ray is on (angular cone test widened by
// each candidate's angular radius) and the dwell timer state machine with
// look-away re-arm (a dwell-selected target must be looked away from for
// rearmSeconds before it can be dwell-selected again).
// Inputs: plain DwellCandidate values (id, world position cm, radius cm) and a
// per-frame hovered id / dt from the Lens-side WhatsitGazeDwell component.
// Must not: touch any Lens global (vec3, print, global.*, require, getTime),
// use enums/namespaces/decorators/parameter properties, or import anything but
// types from WhatsitObjectData. Runs under Node 24 type stripping.

import type { Vec3 } from "./WhatsitObjectData";

export type { Vec3 } from "./WhatsitObjectData";

export type DwellCandidate = { id: string; position: Vec3; radiusCm: number };

export type DwellUpdate = {
    progressId: string | null;
    progress: number;
    selectedId: string | null;
    clearedId: string | null;
};

// ---------------------------------------------------------------- vector helpers

const RAD_TO_DEG = 180 / Math.PI;

function sub(a: Vec3, b: Vec3): Vec3 {
    return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function dot(a: Vec3, b: Vec3): number {
    return a.x * b.x + a.y * b.y + a.z * b.z;
}

function len(a: Vec3): number {
    return Math.sqrt(dot(a, a));
}

function isFiniteNum(n: number): boolean {
    return typeof n === "number" && Number.isFinite(n);
}

// ---------------------------------------------------------------- gaze pick

/**
 * Returns the id of the candidate the gaze ray (origin, dir) is on, or null.
 * A candidate is hit when the angle between dir and (position - origin) is
 * within max(coneDeg, angular radius of the candidate). Smallest angular error
 * wins; ties go to the nearer candidate.
 */
export function pickGazeTarget(
    origin: Vec3,
    dir: Vec3,
    candidates: DwellCandidate[],
    coneDeg: number
): string | null {
    if (!origin || !dir || !candidates || candidates.length === 0) {
        return null;
    }
    const dirLen = len(dir);
    if (!isFiniteNum(dirLen) || dirLen < 1e-6) {
        return null;
    }
    const cone = isFiniteNum(coneDeg) && coneDeg > 0 ? coneDeg : 0;

    let bestId: string | null = null;
    let bestErr = Infinity;
    let bestDist = Infinity;

    for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        if (!c || !c.position) {
            continue;
        }
        const v = sub(c.position, origin);
        const dist = len(v);
        if (!isFiniteNum(dist) || dist < 1e-3) {
            continue;
        }
        let cos = dot(dir, v) / (dirLen * dist);
        if (cos > 1) cos = 1;
        if (cos < -1) cos = -1;
        const ang = Math.acos(cos) * RAD_TO_DEG;
        const radius = isFiniteNum(c.radiusCm) && c.radiusCm > 0 ? c.radiusCm : 0;
        const radiusDeg = Math.atan(radius / dist) * RAD_TO_DEG;
        const allowed = Math.max(cone, radiusDeg);
        if (ang > allowed) {
            continue;
        }
        const better =
            ang < bestErr - 1e-6 || (Math.abs(ang - bestErr) <= 1e-6 && dist < bestDist);
        if (better) {
            bestId = c.id;
            bestErr = ang;
            bestDist = dist;
        }
    }
    return bestId;
}

// ---------------------------------------------------------------- dwell tracker

export class DwellTracker {
    private dwellSeconds: number;
    private rearmSeconds: number;
    private currentId: string | null = null;
    private progress: number = 0;
    private lockedId: string | null = null;
    private awayTime: number = 0;

    constructor(dwellSeconds: number, rearmSeconds: number) {
        this.dwellSeconds = isFiniteNum(dwellSeconds) ? dwellSeconds : 1;
        this.rearmSeconds = isFiniteNum(rearmSeconds) && rearmSeconds >= 0 ? rearmSeconds : 0;
    }

    setDwellSeconds(s: number): void {
        if (isFiniteNum(s)) {
            this.dwellSeconds = s;
        }
    }

    setRearmSeconds(s: number): void {
        if (isFiniteNum(s) && s >= 0) {
            this.rearmSeconds = s;
        }
    }

    update(dt: number, hoveredId: string | null, dwellScale: number = 1): DwellUpdate {
        const step = isFiniteNum(dt) && dt > 0 ? dt : 0;
        const hovered = hoveredId === undefined ? null : hoveredId;
        let clearedId: string | null = null;
        let selectedId: string | null = null;

        // 2. look-away re-arm of the last dwell-selected target
        if (this.lockedId !== null) {
            if (hovered === this.lockedId) {
                this.awayTime = 0;
            } else {
                this.awayTime += step;
            }
            if (this.awayTime >= this.rearmSeconds) {
                this.lockedId = null;
            }
        }

        // 3. hover change resets progress
        if (hovered !== this.currentId) {
            clearedId = this.currentId;
            this.currentId = hovered;
            this.progress = 0;
        }

        // 4. accumulate dwell on an unlocked target
        if (this.currentId !== null && this.currentId !== this.lockedId) {
            const scale = isFiniteNum(dwellScale) && dwellScale > 0 ? dwellScale : 1;
            const duration = Math.max(0.05, this.dwellSeconds * scale);
            this.progress += step / duration;
            if (this.progress >= 1) {
                selectedId = this.currentId;
                this.lockedId = this.currentId;
                this.awayTime = 0;
                this.progress = 0;
            }
        }

        // 5. report
        const progressId =
            this.currentId !== null && this.currentId !== this.lockedId ? this.currentId : null;
        return {
            progressId,
            progress: progressId ? this.progress : 0,
            selectedId,
            clearedId,
        };
    }

    reset(): void {
        this.currentId = null;
        this.progress = 0;
        this.lockedId = null;
        this.awayTime = 0;
    }

    getCurrentId(): string | null {
        return this.currentId;
    }
}
