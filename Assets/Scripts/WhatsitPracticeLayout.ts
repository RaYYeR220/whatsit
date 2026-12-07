// WhatsitPracticeLayout.ts — PURE {x,y,z} placement math for the Whatsit practice cluster.
//
// Owns: tiny Vec3 helpers, the facing basis for eye-facing panels, where the petal
// wheel / name card / near tray / found label go around the active object
// (computePracticeLayout — the tray drops below every counter object it would cover as
// seen from the eye, see TRAY), the eye-space angular rects used for that test
// (viewRectOfBox / viewRectOfPanel), the Specs view-budget test (isInView) and the
// edge-arrow placement for an out-of-view target (edgeArrowPlacement).
// Size reason (~410 lines): the tray-avoidance rects reuse the same frame/vec helpers as
// the wheel and view-budget math; one pure module keeps them on identical conventions.
// Inputs: none (pure functions; controllers convert vec3 <-> Vec3 themselves).
// Must not: touch any Lens global (vec3, quat, print, global, require), use
// enums/namespaces/decorators/parameter properties, or hold state. Runs under
// Node 24 type stripping. World units cm, right-handed, Y up; user looks along -Z.

import type { Vec3 } from "./WhatsitObjectData";
import { PETAL_IDS } from "./WhatsitObjectData";
import { PETAL_LAYOUT, LAYOUT, VIEW } from "./WhatsitSceneContracts";

export type { Vec3 } from "./WhatsitObjectData";

/** forward = root local +Z in world (faces the eye); up = root local +Y in world. */
export type Pose = { position: Vec3; forward: Vec3; up: Vec3 };

/** World AABB (centre + half extents, cm). */
export type Box = { center: Vec3; halfSize: Vec3 };

/** Angular rect seen from the eye in the gaze frame (deg): h right +, v up +. */
export type ViewRect = { h0: number; h1: number; v0: number; v1: number };

export type PracticeLayoutInput = {
    eye: Vec3;
    objectCenter: Vec3;
    halfSize: Vec3;
    surfaceTopY: number | null;
    trayDistanceCm: number;
    /**
     * Counter objects (the active one included is fine) the near tray must not cover, seen
     * from the eye with the gaze on the active object. Omitted/empty = the plain placement.
     */
    obstacles?: Box[];
    /** Tray envelope half extents (default TRAY: the 33 x 12 HelpChoices sheet). */
    trayHalfWidthCm?: number;
    trayHalfHeightCm?: number;
};

export type PracticeLayout = {
    wheel: Pose;
    nameCard: Pose;
    tray: Pose;
    foundLabel: Pose;
    petalPositions: Vec3[];
    objectHalfWidthCm: number;
    /** Final tray elevation below the eye->object elevation (deg); LAYOUT.trayElevationBelowDeg when unobstructed. */
    trayDropDeg: number;
};

export type EdgeArrowOptions = {
    distanceCm?: number;
    halfHDeg?: number;
    halfVDeg?: number;
    edgeFraction?: number;
};

export type EdgeArrowPlacement = {
    inView: boolean;
    offAxisDeg: number;
    position: Vec3;
    axisX: Vec3;
    axisY: Vec3;
    axisZ: Vec3;
};

/**
 * Near tray envelope + avoidance. HelpChoices (33 x 12 cm) and ActionBar (32 x 9 cm) share the
 * tray pose, so the larger sheet is the envelope. The tray keeps the object's azimuth and
 * trayDistanceCm, and only ever moves DOWN (toward the cabinet face, still in one-hand reach)
 * until its eye-space rect clears every obstacle and petal by clearanceDeg.
 */
export const TRAY = {
    halfWidthCm: 16.5,
    halfHeightCm: 6,
    clearanceDeg: 1,
    maxDropDeg: 40,
    maxIterations: 16,
} as const;

const EPS = 1e-6;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export const WORLD_UP: Vec3 = { x: 0, y: 1, z: 0 };

// ---------------------------------------------------------------- vec helpers

export function vec(x: number, y: number, z: number): Vec3 {
    return { x: x, y: y, z: z };
}

export function vadd(a: Vec3, b: Vec3): Vec3 {
    return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function vsub(a: Vec3, b: Vec3): Vec3 {
    return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vscale(a: Vec3, s: number): Vec3 {
    return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function vdot(a: Vec3, b: Vec3): number {
    return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vcross(a: Vec3, b: Vec3): Vec3 {
    return {
        x: a.y * b.z - a.z * b.y,
        y: a.z * b.x - a.x * b.z,
        z: a.x * b.y - a.y * b.x,
    };
}

export function vlen(a: Vec3): number {
    return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
}

/** Unit vector; length < 1e-6 -> {0,0,0}. */
export function vnorm(a: Vec3): Vec3 {
    const l = vlen(a);
    if (l < EPS) return { x: 0, y: 0, z: 0 };
    return { x: a.x / l, y: a.y / l, z: a.z / l };
}

export function vdist(a: Vec3, b: Vec3): number {
    return vlen(vsub(a, b));
}

/** Angle in degrees, 0..180; 180 if either vector is zero-length. */
export function angleBetweenDeg(a: Vec3, b: Vec3): number {
    const la = vlen(a);
    const lb = vlen(b);
    if (la < EPS || lb < EPS) return 180;
    let c = vdot(a, b) / (la * lb);
    if (c > 1) c = 1;
    if (c < -1) c = -1;
    return Math.acos(c) * RAD2DEG;
}

/** Basis for a panel at `position` facing `eye`: forward toward the eye, right level, up = forward x right. */
export function facingBasis(position: Vec3, eye: Vec3): { forward: Vec3; right: Vec3; up: Vec3 } {
    const forward = vnorm(vsub(eye, position));
    let right = vnorm(vcross(WORLD_UP, forward));
    if (vlen(right) < EPS) right = { x: 1, y: 0, z: 0 };
    const up = vcross(forward, right);
    return { forward: forward, right: right, up: up };
}

// ---------------------------------------------------------------- practice layout

export function computePracticeLayout(input: PracticeLayoutInput): PracticeLayout {
    const eye = input.eye;
    const center = input.objectCenter;
    const half = input.halfSize;

    // 1. Wheel anchor: object centre moved toward the eye.
    const d = Math.max(half.z + LAYOUT.anchorExtraDepthCm, LAYOUT.anchorMinCm);
    let wheelPos = vadd(center, vscale(vnorm(vsub(eye, center)), d));

    // 2. Facing basis + lift so the lowest petal clears the surface.
    let b = facingBasis(wheelPos, eye);
    let minRow = PETAL_LAYOUT.rowOffsetsCm[0] as number;
    for (let i = 1; i < PETAL_LAYOUT.rowOffsetsCm.length; i++) {
        const r = PETAL_LAYOUT.rowOffsetsCm[i] as number;
        if (r < minRow) minRow = r;
    }
    const bottomOffset = minRow - PETAL_LAYOUT.petalHeightCm / 2;
    if (input.surfaceTopY !== null) {
        const bottomY = wheelPos.y + bottomOffset * b.up.y;
        const minBottomY = input.surfaceTopY + LAYOUT.petalClearanceAboveSurfaceCm;
        if (bottomY < minBottomY) {
            wheelPos = { x: wheelPos.x, y: wheelPos.y + (minBottomY - bottomY), z: wheelPos.z };
            b = facingBasis(wheelPos, eye);
        }
    }

    // 3. Petal positions (PETAL_IDS order).
    const columnX = Math.max(half.x, PETAL_LAYOUT.minHalfWidthCm) + PETAL_LAYOUT.columnGapCm;
    const petalPositions: Vec3[] = [];
    for (const id of PETAL_IDS) {
        const slot: { col: number; row: number } = PETAL_LAYOUT.slots[id];
        const p = vadd(vadd(wheelPos, vscale(b.right, slot.col * columnX)), vscale(b.up, slot.row));
        petalPositions.push(p);
    }

    // 4. Name card: above the object, same plane as the wheel.
    const cardRise = Math.max(half.y, LAYOUT.nameCardMinHalfHeightCm) + LAYOUT.nameCardGapCm;
    const nameCardPos = vadd(wheelPos, vscale(b.up, cardRise));

    // 5. Near tray: same azimuth as the object, trayElevationBelowDeg lower, trayDistanceCm out;
    //    then dropped (never raised) until it covers no obstacle / petal as seen from the eye.
    const dx = center.x - eye.x;
    const dz = center.z - eye.z;
    const h = Math.sqrt(dx * dx + dz * dz);
    const el = Math.atan2(center.y - eye.y, h);
    const hx = h < EPS ? 0 : dx / h;
    const hz = h < EPS ? -1 : dz / h;
    const trayAt = (dropDeg: number): Vec3 => {
        const trayEl = el - dropDeg * DEG2RAD;
        const cosT = Math.cos(trayEl);
        const dir: Vec3 = { x: hx * cosT, y: Math.sin(trayEl), z: hz * cosT };
        return vadd(eye, vscale(dir, input.trayDistanceCm));
    };
    const trayHW = positiveOr(input.trayHalfWidthCm, TRAY.halfWidthCm);
    const trayHH = positiveOr(input.trayHalfHeightCm, TRAY.halfHeightCm);
    let trayDrop: number = LAYOUT.trayElevationBelowDeg;
    let trayPos = trayAt(trayDrop);
    const obstacles = input.obstacles || [];
    if (obstacles.length > 0) {
        const blockers: ViewRect[] = [];
        for (const o of obstacles) {
            const r = o ? viewRectOfBox(eye, center, o) : null;
            if (r) blockers.push(r);
        }
        const petalHW = PETAL_LAYOUT.petalWidthCm / 2;
        const petalHH = PETAL_LAYOUT.petalHeightCm / 2;
        for (const p of petalPositions) {
            const r = viewRectOfPanel(eye, center, p, petalHW, petalHH);
            if (r) blockers.push(r);
        }
        for (let i = 0; i < TRAY.maxIterations; i++) {
            const r = viewRectOfPanel(eye, center, trayPos, trayHW, trayHH);
            if (!r) break;
            let lowest = Infinity;
            for (const bl of blockers) {
                if (rectsOverlap(r, bl, TRAY.clearanceDeg) && bl.v0 < lowest) lowest = bl.v0;
            }
            if (lowest === Infinity) break;
            const need = r.v1 - (lowest - TRAY.clearanceDeg);
            const next = Math.min(trayDrop + Math.max(need, 0.05), TRAY.maxDropDeg);
            if (next <= trayDrop) break;
            trayDrop = next;
            trayPos = trayAt(trayDrop);
        }
    }
    const trayBasis = facingBasis(trayPos, eye);

    // 6. Found label: above the object top, nudged halfDepth/2 horizontally toward the eye.
    let labelPos: Vec3 = { x: center.x, y: center.y + half.y + LAYOUT.foundLabelAboveTopCm, z: center.z };
    const toEyeH = vnorm({ x: eye.x - center.x, y: 0, z: eye.z - center.z });
    if (vlen(toEyeH) > EPS) {
        labelPos = vadd(labelPos, vscale(toEyeH, half.z / 2));
    }
    const labelBasis = facingBasis(labelPos, eye);

    return {
        wheel: { position: wheelPos, forward: b.forward, up: b.up },
        nameCard: { position: nameCardPos, forward: b.forward, up: b.up },
        tray: { position: trayPos, forward: trayBasis.forward, up: trayBasis.up },
        foundLabel: { position: labelPos, forward: labelBasis.forward, up: labelBasis.up },
        petalPositions: petalPositions,
        objectHalfWidthCm: half.x,
        trayDropDeg: trayDrop,
    };
}

// ---------------------------------------------------------------- eye-space rects

function positiveOr(v: number | undefined, fallback: number): number {
    return typeof v === "number" && isFinite(v) && v > 0 ? v : fallback;
}

/** Gaze frame used by isInView: forward eye->gazeTarget, right level, up = right x forward. */
function gazeFrame(eye: Vec3, gazeTarget: Vec3): { f: Vec3; r: Vec3; u: Vec3 } {
    const f = vnorm(vsub(gazeTarget, eye));
    let r = vnorm(vcross(f, WORLD_UP));
    if (vlen(r) < EPS) r = { x: 1, y: 0, z: 0 };
    return { f: f, r: r, u: vcross(r, f) };
}

/** Angular bounds of `points` in the gaze frame; null when any point is not in front of the eye. */
function viewRectOfPoints(eye: Vec3, gazeTarget: Vec3, points: Vec3[]): ViewRect | null {
    const g = gazeFrame(eye, gazeTarget);
    let h0 = Infinity;
    let h1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (const p of points) {
        const d = vsub(p, eye);
        const fz = vdot(d, g.f);
        if (fz <= EPS) return null;
        const hDeg = Math.atan2(vdot(d, g.r), fz) * RAD2DEG;
        const vDeg = Math.atan2(vdot(d, g.u), fz) * RAD2DEG;
        if (hDeg < h0) h0 = hDeg;
        if (hDeg > h1) h1 = hDeg;
        if (vDeg < v0) v0 = vDeg;
        if (vDeg > v1) v1 = vDeg;
    }
    if (points.length === 0) return null;
    return { h0: h0, h1: h1, v0: v0, v1: v1 };
}

/** Eye-space rect of a world AABB (its 8 corners), gaze on gazeTarget. */
export function viewRectOfBox(eye: Vec3, gazeTarget: Vec3, box: Box): ViewRect | null {
    const c = box.center;
    const hs = box.halfSize;
    const pts: Vec3[] = [];
    for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
            for (const sz of [-1, 1]) {
                pts.push({ x: c.x + sx * hs.x, y: c.y + sy * hs.y, z: c.z + sz * hs.z });
            }
        }
    }
    return viewRectOfPoints(eye, gazeTarget, pts);
}

/** Eye-space rect of an eye-facing panel (facingBasis) centred at `position`. */
export function viewRectOfPanel(
    eye: Vec3,
    gazeTarget: Vec3,
    position: Vec3,
    halfWidthCm: number,
    halfHeightCm: number,
): ViewRect | null {
    const b = facingBasis(position, eye);
    const pts: Vec3[] = [];
    for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
            pts.push(vadd(vadd(position, vscale(b.right, sx * halfWidthCm)), vscale(b.up, sy * halfHeightCm)));
        }
    }
    return viewRectOfPoints(eye, gazeTarget, pts);
}

/** True when the rects overlap or come closer than marginDeg. */
export function rectsOverlap(a: ViewRect, b: ViewRect, marginDeg: number = 0): boolean {
    return a.h0 < b.h1 + marginDeg && a.h1 > b.h0 - marginDeg && a.v0 < b.v1 + marginDeg && a.v1 > b.v0 - marginDeg;
}

// ---------------------------------------------------------------- view budget

/** True when `point` lies inside the Specs view budget around the eye -> gazeTarget axis. */
export function isInView(
    eye: Vec3,
    gazeTarget: Vec3,
    point: Vec3,
    halfHDeg: number = VIEW.halfHDeg,
    halfVDeg: number = VIEW.halfVDeg,
): boolean {
    const forward = vnorm(vsub(gazeTarget, eye));
    let right = vnorm(vcross(forward, WORLD_UP));
    if (vlen(right) < EPS) right = { x: 1, y: 0, z: 0 };
    const up = vcross(right, forward);
    const d = vsub(point, eye);
    const f = vdot(d, forward);
    if (f <= 0) return false;
    const hDeg = Math.atan2(Math.abs(vdot(d, right)), f) * RAD2DEG;
    const vDeg = Math.atan2(Math.abs(vdot(d, up)), f) * RAD2DEG;
    return hDeg <= halfHDeg && vDeg <= halfVDeg;
}

/** Where an edge arrow sits (near the view-budget ellipse edge) and how it is oriented to point at `target`. */
export function edgeArrowPlacement(
    eye: Vec3,
    viewForward: Vec3,
    viewUp: Vec3,
    target: Vec3,
    opts?: EdgeArrowOptions,
): EdgeArrowPlacement {
    const o: EdgeArrowOptions = opts || {};
    const dist = o.distanceCm !== undefined ? o.distanceCm : LAYOUT.edgeArrowDistanceCm;
    const hH = o.halfHDeg !== undefined ? o.halfHDeg : VIEW.halfHDeg;
    const hV = o.halfVDeg !== undefined ? o.halfVDeg : VIEW.halfVDeg;
    const edgeFraction = o.edgeFraction !== undefined ? o.edgeFraction : LAYOUT.edgeArrowEdgeFraction;

    const f = vnorm(viewForward);
    let r = vnorm(vcross(f, viewUp));
    if (vlen(r) < EPS) r = { x: 1, y: 0, z: 0 };
    const u = vcross(r, f);

    const d = vsub(target, eye);
    const fx = vdot(d, r);
    const fy = vdot(d, u);
    const fz = vdot(d, f);

    const offAxisDeg = angleBetweenDeg(f, d);
    const inView =
        fz > 0 &&
        Math.atan2(Math.abs(fx), fz) * RAD2DEG <= hH &&
        Math.atan2(Math.abs(fy), fz) * RAD2DEG <= hV;

    const A = Math.abs(fx) < EPS && Math.abs(fy) < EPS ? -Math.PI / 2 : Math.atan2(fy, fx);
    const cosA = Math.cos(A);
    const sinA = Math.sin(A);
    const ex = Math.tan(hH * DEG2RAD) * edgeFraction;
    const ey = Math.tan(hV * DEG2RAD) * edgeFraction;
    const s = 1 / Math.sqrt((cosA / ex) * (cosA / ex) + (sinA / ey) * (sinA / ey));

    const position = vadd(
        vadd(vadd(eye, vscale(f, dist)), vscale(r, cosA * s * dist)),
        vscale(u, sinA * s * dist),
    );
    const axisZ = vscale(f, -1);
    const axisX = vadd(vscale(r, cosA), vscale(u, sinA));
    const axisY = vsub(vscale(u, cosA), vscale(r, sinA));

    return { inView: inView, offAxisDeg: offAxisDeg, position: position, axisX: axisX, axisY: axisY, axisZ: axisZ };
}
