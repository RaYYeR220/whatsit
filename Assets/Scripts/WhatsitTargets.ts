// WhatsitTargets.ts — today's targets + object tags, and the live gaze-dot feed.
//
// Owns: the TargetsStore (today's ordered target words) and the TagRegistry
// (word -> TagRecord); seeding scene tags from the KitchenStandIn children's real
// world mesh bounds (fallback: MESH_SIZE_CM, grounded at the child's origin); the
// StandInBounds table + counter surface top; the TargetsSource list (bundled sample
// now, a Supabase broadcast source later via addSource); pushing dot positions to
// the dots UI on every target / tag change.
// @inputs: kitchenRoot (KitchenStandIn root), dotsUI (WhatsitTargetDotsUI),
// todayWords, tomorrowSampleWords.
// Size reason (~410 lines): seeding, bounds fallback and the dot feed share one lazy
// ensureSeeded() guard; splitting them would re-open the startup-order hazard.
// Must not: call any sibling component in onAwake (cross-component work starts in
// ensureSeeded, from OnStart or the first public call); move or edit stand-in
// objects; render dots itself (WhatsitTargetDotsUI does); know about practice flow.

import Event, { PublicApi } from "InteractionKit.lspkg/Utils/Event";
import { WhatsitTargetDotsUI } from "./WhatsitTargetDotsUI";
import { TagRecord, Vec3, isKnownObject } from "./WhatsitObjectData";
import { COUNTER_TOP_Y_CM, KITCHEN_COUNTER_NAME, LAYOUT, MESH_SIZE_CM, MESH_YAW_DEG } from "./WhatsitSceneContracts";
import { BundledSampleSource, TargetsSource, TargetsStore } from "./WhatsitTargetsStore";
import { TagRegistry } from "./WhatsitTagRegistry";

export type StandInBounds = { name: string; word: string | null; sceneObject: SceneObject; center: Vec3; halfSize: Vec3 };

function v3(x: number, y: number, z: number): Vec3 {
    return { x: x, y: y, z: z };
}

function copyV(v: Vec3): Vec3 {
    return { x: v.x, y: v.y, z: v.z };
}

function anchorFor(center: Vec3, halfSize: Vec3): Vec3 {
    if (2 * halfSize.y <= LAYOUT.flatHeightCm) {
        return v3(center.x, center.y + halfSize.y + LAYOUT.dotFlatTopOffsetCm, center.z);
    }
    return v3(center.x, center.y, center.z + halfSize.z + LAYOUT.dotFrontOffsetCm);
}

function hasKey<T>(map: Record<string, T>, key: string): boolean {
    return Object.prototype.hasOwnProperty.call(map, key);
}

@component
export class WhatsitTargets extends BaseScriptComponent {
    @input
    @hint("KitchenStandIn root (stand-in objects are its direct children)")
    kitchenRoot!: SceneObject;

    @input
    dotsUI!: WhatsitTargetDotsUI;

    @input
    todayWords: string[] = ["kettle", "mug", "toaster", "spoon", "scissors"];

    @input
    tomorrowSampleWords: string[] = ["teapot", "bowl", "toaster", "mug", "scissors"];

    private targetsChangedEvent: Event<string[]> = new Event<string[]>();
    private dotsRehomedEvent: Event<string[]> = new Event<string[]>();

    /** Fires after every store change with the new target list. */
    readonly onTargetsChanged: PublicApi<string[]> = this.targetsChangedEvent.publicApi();
    /** Fires after every setDotTargets push with the dot words. */
    readonly onDotsRehomed: PublicApi<string[]> = this.dotsRehomedEvent.publicApi();

    private store: TargetsStore | null = null;
    private registry: TagRegistry | null = null;
    private sources: TargetsSource[] = [];
    private bounds: StandInBounds[] = [];
    private counterTopY: number | null = null;
    private seeded: boolean = false;

    onAwake(): void {
        // Own-field construction first so the public API never sees a null store.
        this.ensureCore();
        if (!this.kitchenRoot || isNull(this.kitchenRoot)) {
            print("[WhatsitTargets] ERROR: kitchenRoot input is not set");
            return;
        }
        if (!this.dotsUI || isNull(this.dotsUI)) {
            print("[WhatsitTargets] ERROR: dotsUI input is not set");
            return;
        }
        this.createEvent("OnStartEvent").bind(() => this.ensureSeeded());
    }

    // ------------------------------------------------------------ public API

    setTargets(words: string[]): void {
        this.ensureSeeded();
        this.getStore().setTargets(words || []);
    }

    getTargets(): string[] {
        this.ensureSeeded();
        return this.getStore().getTargets();
    }

    loadTomorrowSample(): void {
        this.ensureSeeded();
        new BundledSampleSource(this.tomorrowSampleWords || []).start(this.getStore());
    }

    getTag(word: string): TagRecord | null {
        this.ensureSeeded();
        return this.getRegistry().get(word);
    }

    setTag(record: TagRecord): void {
        this.ensureSeeded();
        if (!record) return;
        this.getRegistry().set(record);
    }

    addSource(source: TargetsSource): void {
        this.ensureSeeded();
        if (!source) return;
        this.sources.push(source);
        try {
            source.start(this.getStore());
            print("[WhatsitTargets] source started: " + source.name);
        } catch (e) {
            print("[WhatsitTargets] ERROR: source '" + source.name + "' failed to start: " + e);
        }
    }

    /** Targets that have a tag, in target order. */
    getDotWords(): string[] {
        this.ensureSeeded();
        const registry = this.getRegistry();
        const out: string[] = [];
        for (const w of this.getStore().getTargets()) {
            if (registry.has(w)) out.push(w);
        }
        return out;
    }

    /** Dot word -> tag anchor. */
    getDotPositions(): Record<string, Vec3> {
        this.ensureSeeded();
        const registry = this.getRegistry();
        const out: Record<string, Vec3> = {};
        for (const w of this.getDotWords()) {
            const rec = registry.get(w);
            if (rec) out[w] = copyV(rec.anchor);
        }
        return out;
    }

    /** Every direct child of kitchenRoot, counter included (word null for non-catalog names). */
    getStandInBounds(): StandInBounds[] {
        this.ensureSeeded();
        return this.bounds.map((b) => ({
            name: b.name,
            word: b.word,
            sceneObject: b.sceneObject,
            center: copyV(b.center),
            halfSize: copyV(b.halfSize),
        }));
    }

    /** Counter bounds max y; fallback COUNTER_TOP_Y_CM. */
    getSurfaceTopY(): number | null {
        this.ensureSeeded();
        return this.surfaceTop();
    }

    getKitchenRoot(): SceneObject {
        this.ensureSeeded();
        return this.kitchenRoot;
    }

    makeTagRecord(word: string, hitObject: SceneObject | null, hitPoint: vec3, eye: vec3): TagRecord {
        this.ensureSeeded();
        const w = (word || "").trim().toLowerCase();
        const hit = this.findBoundsFor(hitObject);
        if (hit) {
            return {
                word: w,
                anchor: anchorFor(hit.center, hit.halfSize),
                center: copyV(hit.center),
                halfSize: copyV(hit.halfSize),
                surfaceTopY: this.surfaceTop(),
                source: "caregiver",
            };
        }
        const h = LAYOUT.defaultTagHalfSizeCm;
        let anchor: Vec3 = v3(hitPoint.x, hitPoint.y, hitPoint.z);
        const dir = eye.sub(hitPoint);
        const len = dir.length;
        if (len > 1e-4) {
            const moved = hitPoint.add(dir.uniformScale(1 / len));
            anchor = v3(moved.x, moved.y, moved.z);
        }
        return {
            word: w,
            anchor: anchor,
            center: v3(hitPoint.x, hitPoint.y, hitPoint.z),
            halfSize: v3(h, h, h),
            surfaceTopY: null,
            source: "caregiver",
        };
    }

    // ------------------------------------------------------------ internals

    private ensureCore(): void {
        if (!this.store) this.store = new TargetsStore(this.todayWords || []);
        if (!this.registry) this.registry = new TagRegistry();
    }

    private getStore(): TargetsStore {
        this.ensureCore();
        return this.store as TargetsStore;
    }

    private getRegistry(): TagRegistry {
        this.ensureCore();
        return this.registry as TagRegistry;
    }

    private surfaceTop(): number | null {
        return this.counterTopY !== null ? this.counterTopY : COUNTER_TOP_Y_CM;
    }

    /** Idempotent: scan the stand-in kitchen, seed scene tags, subscribe, push dots once. */
    private ensureSeeded(): void {
        if (this.seeded) return;
        this.seeded = true;
        this.ensureCore();
        const store = this.getStore();
        const registry = this.getRegistry();

        this.scanStandIns();

        const surfaceTopY = this.surfaceTop();
        for (const b of this.bounds) {
            if (b.word === null) continue;
            registry.set({
                word: b.word,
                anchor: anchorFor(b.center, b.halfSize),
                center: copyV(b.center),
                halfSize: copyV(b.halfSize),
                surfaceTopY: surfaceTopY,
                source: "scene",
            });
        }

        store.onChange((words: string[]) => {
            this.pushDots();
            this.targetsChangedEvent.invoke(words);
        });
        registry.onChange((_word: string) => {
            this.pushDots();
        });

        this.pushDots();

        print(
            "[WhatsitTargets] seeded " +
                registry.words().length +
                " tags from " +
                this.bounds.length +
                " stand-ins, surfaceTopY=" +
                (this.counterTopY !== null ? this.counterTopY.toFixed(1) : "fallback " + COUNTER_TOP_Y_CM),
        );
    }

    private scanStandIns(): void {
        this.bounds = [];
        this.counterTopY = null;
        const root = this.kitchenRoot;
        if (!root || isNull(root)) {
            print("[WhatsitTargets] WARN: no kitchenRoot — no scene tags seeded");
            return;
        }
        const n = root.getChildrenCount();
        for (let i = 0; i < n; i++) {
            const child = root.getChild(i);
            if (!child || isNull(child)) continue;
            const name = child.name;
            const box = this.meshBoundsOf(child) || this.fallbackBoundsOf(child, name);
            const lower = name.toLowerCase();
            const word = name !== KITCHEN_COUNTER_NAME && isKnownObject(lower) ? lower : null;
            this.bounds.push({ name: name, word: word, sceneObject: child, center: box.center, halfSize: box.halfSize });
            if (name === KITCHEN_COUNTER_NAME) {
                this.counterTopY = box.center.y + box.halfSize.y;
            }
        }
    }

    /** Union of world AABBs over every RenderMeshVisual in the subtree; null when none usable. */
    private meshBoundsOf(obj: SceneObject): { center: Vec3; halfSize: Vec3 } | null {
        const acc = { found: false, minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 };
        this.accumulateBounds(obj, acc);
        if (!acc.found) return null;
        return {
            center: v3((acc.minX + acc.maxX) / 2, (acc.minY + acc.maxY) / 2, (acc.minZ + acc.maxZ) / 2),
            halfSize: v3((acc.maxX - acc.minX) / 2, (acc.maxY - acc.minY) / 2, (acc.maxZ - acc.minZ) / 2),
        };
    }

    private accumulateBounds(
        obj: SceneObject,
        acc: { found: boolean; minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number },
    ): void {
        const visuals = obj.getComponents("Component.RenderMeshVisual");
        for (const vis of visuals) {
            if (!vis || isNull(vis)) continue;
            let mn: vec3 | null = null;
            let mx: vec3 | null = null;
            try {
                mn = vis.worldAabbMin();
                mx = vis.worldAabbMax();
            } catch (e) {
                mn = null;
                mx = null;
            }
            if (!mn || !mx) continue;
            if (!isFinite(mn.x) || !isFinite(mn.y) || !isFinite(mn.z) || !isFinite(mx.x) || !isFinite(mx.y) || !isFinite(mx.z)) continue;
            if (mn.x === mx.x && mn.y === mx.y && mn.z === mx.z) continue;
            if (!acc.found) {
                acc.found = true;
                acc.minX = mn.x;
                acc.minY = mn.y;
                acc.minZ = mn.z;
                acc.maxX = mx.x;
                acc.maxY = mx.y;
                acc.maxZ = mx.z;
            } else {
                acc.minX = Math.min(acc.minX, mn.x);
                acc.minY = Math.min(acc.minY, mn.y);
                acc.minZ = Math.min(acc.minZ, mn.z);
                acc.maxX = Math.max(acc.maxX, mx.x);
                acc.maxY = Math.max(acc.maxY, mx.y);
                acc.maxZ = Math.max(acc.maxZ, mx.z);
            }
        }
        const n = obj.getChildrenCount();
        for (let i = 0; i < n; i++) {
            const c = obj.getChild(i);
            if (c && !isNull(c)) this.accumulateBounds(c, acc);
        }
    }

    /** MESH_SIZE_CM (x/z swapped at yaw 90/270), grounded at the child's world position. */
    private fallbackBoundsOf(obj: SceneObject, name: string): { center: Vec3; halfSize: Vec3 } {
        let sx: number;
        let sy: number;
        let sz: number;
        if (hasKey(MESH_SIZE_CM, name)) {
            const s = MESH_SIZE_CM[name];
            sx = s.x;
            sy = s.y;
            sz = s.z;
            const yaw = hasKey(MESH_YAW_DEG, name) ? MESH_YAW_DEG[name] : 0;
            const yawNorm = ((Math.round(yaw) % 360) + 360) % 360;
            if (yawNorm === 90 || yawNorm === 270) {
                const t = sx;
                sx = sz;
                sz = t;
            }
        } else {
            const d = LAYOUT.defaultTagHalfSizeCm * 2;
            sx = d;
            sy = d;
            sz = d;
        }
        const p = obj.getTransform().getWorldPosition();
        return {
            center: v3(p.x, p.y + sy / 2, p.z),
            halfSize: v3(sx / 2, sy / 2, sz / 2),
        };
    }

    /** The StandInBounds whose sceneObject is hitObject or one of its ancestors. */
    private findBoundsFor(hitObject: SceneObject | null): StandInBounds | null {
        let cur: SceneObject | null = hitObject;
        let guard = 0;
        while (cur && !isNull(cur) && guard < 64) {
            for (const b of this.bounds) {
                if (b.sceneObject === cur || b.sceneObject.isSame(cur)) return b;
            }
            cur = cur.hasParent() ? cur.getParent() : null;
            guard++;
        }
        return null;
    }

    private pushDots(): void {
        const registry = this.getRegistry();
        const words = this.getDotWords();
        const targets: { word: string; position: vec3 }[] = [];
        for (const w of words) {
            const rec = registry.get(w);
            if (!rec) continue;
            targets.push({ word: w, position: new vec3(rec.anchor.x, rec.anchor.y, rec.anchor.z) });
        }
        if (this.dotsUI && !isNull(this.dotsUI)) {
            try {
                this.dotsUI.setDotTargets(targets);
            } catch (e) {
                print("[WhatsitTargets] ERROR: dotsUI.setDotTargets failed: " + e);
            }
        } else {
            print("[WhatsitTargets] WARN: no dotsUI — dots not pushed");
        }
        this.dotsRehomedEvent.invoke(words);
    }
}
