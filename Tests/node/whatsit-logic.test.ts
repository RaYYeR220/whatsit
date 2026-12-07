// whatsit-logic.test.ts — node:test suite for the PURE Whatsit logic modules.
//
// Run from the project root:
//   node --import ./Tests/node/ts-resolve.mjs --test "Tests/node/*.test.ts"
// Node 24 native type stripping: no enums / namespaces / decorators / parameter properties.

import test from "node:test";
import assert from "node:assert/strict";

import {
    OBJECTS,
    PETAL_IDS,
    DEFAULT_TODAY,
    SAMPLE_TOMORROW,
    emptyPetals,
    countFilled,
} from "../../Assets/Scripts/WhatsitObjectData";
import type { PetalMap, Vec3, Hint } from "../../Assets/Scripts/WhatsitObjectData";
import { TargetsStore, BundledSampleSource } from "../../Assets/Scripts/WhatsitTargetsStore";
import { TagRegistry } from "../../Assets/Scripts/WhatsitTagRegistry";
import { MemoryAttemptSink } from "../../Assets/Scripts/WhatsitAttemptLog";
import { LAYOUT, PETAL_LAYOUT } from "../../Assets/Scripts/WhatsitSceneContracts";
import {
    classifyAttempt,
    guessFeaturePetal,
    isFillerOnly,
    wordCount,
    editDistance,
    firstSoundKey,
    isNoResponse,
    isFeatureLike,
} from "../../Assets/Scripts/WhatsitClassifyAttempt";
import {
    HintEngine,
    attemptFeedback,
    hintWithFeedback,
    buildTemplateHint,
    levelForMiss,
    hintKindForLevel,
} from "../../Assets/Scripts/WhatsitHintEngine";
import type { HintAiProvider } from "../../Assets/Scripts/WhatsitHintEngine";
import { SessionState } from "../../Assets/Scripts/WhatsitSessionState";
import {
    computePracticeLayout,
    isInView,
    rectsOverlap,
    viewRectOfBox,
    viewRectOfPanel,
    TRAY,
} from "../../Assets/Scripts/WhatsitPracticeLayout";
import type { Box } from "../../Assets/Scripts/WhatsitPracticeLayout";
import { pickGazeTarget, DwellTracker } from "../../Assets/Scripts/WhatsitDwellCore";

// ---------------------------------------------------------------- helpers

function v(x: number, y: number, z: number): Vec3 {
    return { x, y, z };
}

function petals(fill: Partial<PetalMap>): PetalMap {
    return Object.assign(emptyPetals(), fill);
}

function near(actual: Vec3, expected: [number, number, number], label: string, tol = 0.3): void {
    const d = Math.max(
        Math.abs(actual.x - expected[0]),
        Math.abs(actual.y - expected[1]),
        Math.abs(actual.z - expected[2]),
    );
    assert.ok(
        d <= tol,
        `${label}: got (${actual.x.toFixed(2)}, ${actual.y.toFixed(2)}, ${actual.z.toFixed(2)}), ` +
            `expected (${expected.join(", ")}) within ${tol} cm`,
    );
}

/** Pose fields are {position, forward, up}; accept a bare Vec3 too. */
function at(pose: any): Vec3 {
    return pose && pose.position ? pose.position : pose;
}

const neverResolves = <T>(): Promise<T> => new Promise<T>(() => {});

// ---------------------------------------------------------------- catalog + frozen stores

test("catalog: 9 objects, every petal has 3 choices with a valid correct index", () => {
    assert.equal(Object.keys(OBJECTS).length, 9);
    assert.equal(countFilled(emptyPetals()), 0);
    for (const word of Object.keys(OBJECTS)) {
        for (const p of PETAL_IDS) {
            const c = OBJECTS[word].choices[p];
            assert.equal(c.choices.length, 3, `${word}.${p}`);
            assert.ok(c.correctIndex >= 0 && c.correctIndex < 3, `${word}.${p} correctIndex`);
        }
    }
    for (const w of DEFAULT_TODAY) assert.ok(OBJECTS[w], `DEFAULT_TODAY word ${w} in catalog`);
    for (const w of SAMPLE_TOMORROW) assert.ok(OBJECTS[w], `SAMPLE_TOMORROW word ${w} in catalog`);
});

test("TagRegistry lowercases words; MemoryAttemptSink records", () => {
    const r = new TagRegistry();
    r.set({ word: "Mug", anchor: v(0, 0, 0), center: v(0, 0, 0), halfSize: v(1, 1, 1), surfaceTopY: null, source: "scene" });
    assert.deepEqual(r.words(), ["mug"]);
    assert.ok(r.has("mug"));

    const m = new MemoryAttemptSink(null);
    m.record({ word: "kettle", said: "jug", kind: "semantic", hint_level: 1, hint_source: "template", petals_filled: 2 });
    assert.equal(m.records.length, 1);
    assert.equal(m.last()!.kind, "semantic");
});

test("TargetsStore: clean, notify, unsubscribe, bundled sample", () => {
    const store = new TargetsStore();
    const seen: string[][] = [];
    const off = store.onChange((words) => seen.push(words));

    const accepted = store.setTargets(["Kettle", "kettle", "zzz", "Mug"]);
    assert.deepEqual(accepted, ["kettle", "mug"]);
    assert.deepEqual(store.getTargets(), ["kettle", "mug"]);
    assert.deepEqual(seen, [["kettle", "mug"]]);

    off();
    store.setTargets(["spoon"]);
    assert.equal(seen.length, 1, "unsubscribed listener must not fire");
    assert.deepEqual(store.getTargets(), ["spoon"]);

    new BundledSampleSource(SAMPLE_TOMORROW).start(store);
    const t = store.getTargets();
    assert.ok(t.includes("teapot"));
    assert.ok(t.includes("bowl"));
});

// ---------------------------------------------------------------- classifyAttempt

test("classifyAttempt: kettle attempts land in the right bucket", () => {
    assert.equal(classifyAttempt("kettle", "jug"), "semantic");
    assert.equal(classifyAttempt("kettle", "kennel"), "phonological");
    assert.equal(classifyAttempt("kettle", "kettle"), "correct");
    assert.equal(classifyAttempt("kettle", "the kettle"), "correct");
    assert.equal(classifyAttempt("kettle", "it's a kettle"), "correct");
    assert.equal(classifyAttempt("kettle", "It's a kettle."), "correct");
    assert.equal(classifyAttempt("kettle", "flimbar"), "neologism");
    assert.equal(classifyAttempt("kettle", ""), "none");
    assert.equal(classifyAttempt("kettle", "um"), "none");
    assert.equal(classifyAttempt("mug", "kettle"), "semantic");
});

test("classifyAttempt: 'unrelated' = a real word with no link; 'none' = no response only", () => {
    // A known everyday word that is not the target, not related, not sound-alike.
    assert.equal(classifyAttempt("kettle", "sofa"), "unrelated");
    assert.equal(classifyAttempt("kettle", "it's a sofa"), "unrelated");
    assert.equal(classifyAttempt("kettle", "table"), "unrelated");
    // No response: empty, fillers, "I don't know", "no", "can't" and friends.
    assert.equal(classifyAttempt("kettle", "um"), "none");
    assert.equal(classifyAttempt("kettle", "uh uh"), "none");
    assert.equal(classifyAttempt("kettle", "I don't know"), "none");
    assert.equal(classifyAttempt("kettle", "um I don't know"), "none");
    assert.equal(classifyAttempt("kettle", "no"), "none");
    assert.equal(classifyAttempt("kettle", "can't"), "none");
    assert.equal(classifyAttempt("kettle", "no idea"), "none");
    assert.equal(classifyAttempt("kettle", "I know it but I can't say it"), "none");
    assert.equal(isNoResponse("I don't know"), true);
    assert.equal(isNoResponse("sofa"), false);
    // Unchanged buckets.
    assert.equal(classifyAttempt("kettle", "jug"), "semantic");
    assert.equal(classifyAttempt("kettle", "it's a jug"), "semantic");
    assert.equal(classifyAttempt("kettle", "kennel"), "phonological");
    assert.equal(classifyAttempt("kettle", "flimbar"), "neologism");
    assert.equal(classifyAttempt("kettle", "I don't know, kettle"), "correct");
    // A spoken feature is real vocabulary too; routing keeps it a petal via isFeatureLike.
    assert.equal(classifyAttempt("kettle", "you boil water in it"), "unrelated");
    assert.equal(isFeatureLike("kettle", "hot water"), true);
    assert.equal(isFeatureLike("kettle", "tea"), true);
    assert.equal(isFeatureLike("kettle", "sofa"), false);
});

test("guessFeaturePetal / isFillerOnly / wordCount / editDistance / firstSoundKey", () => {
    assert.equal(guessFeaturePetal("kettle", "you boil water in it"), "use");
    assert.equal(guessFeaturePetal("kettle", "it lives by the sink"), "place");

    assert.equal(isFillerOnly("um uh"), true);
    assert.equal(isFillerOnly("kettle"), false);

    assert.equal(wordCount("the kettle"), 2);
    assert.equal(wordCount("  the   kettle  "), 2);
    assert.equal(wordCount(""), 0);

    assert.equal(editDistance("kettle", "kettle"), 0);
    assert.equal(editDistance("kitten", "sitting"), 3);
    assert.equal(editDistance("", "abc"), 3);

    assert.equal(firstSoundKey("kettle"), firstSoundKey("kennel"));
    assert.notEqual(firstSoundKey("kettle"), firstSoundKey("mug"));
});

// ---------------------------------------------------------------- HintEngine

test("buildTemplateHint / levelForMiss / hintKindForLevel", () => {
    assert.equal(
        buildTemplateHint(petals({ use: "you boil water in it", place: "by the sink" })),
        "You said: you boil water in it. It lives by the sink. It's a…",
    );
    assert.equal(buildTemplateHint(emptyPetals()), null);

    assert.equal(levelForMiss(1), 1);
    assert.equal(levelForMiss(2), 2);
    assert.equal(levelForMiss(3), 3);
    assert.equal(levelForMiss(7), 3);

    assert.equal(hintKindForLevel(1), "words");
    assert.equal(hintKindForLevel(2), "sound");
    assert.equal(hintKindForLevel(3), "listen");
});

test("attemptFeedback: calm line next to 'I heard' — judgement only for close misses", () => {
    assert.equal(attemptFeedback("semantic"), "close in meaning");
    assert.equal(attemptFeedback("phonological"), "sounds close");
    assert.equal(attemptFeedback("neologism"), "");
    assert.equal(attemptFeedback("unrelated"), "");
    assert.equal(attemptFeedback("none"), "");
    assert.equal(attemptFeedback("correct"), "");
    // Shown on the name card's hint line, under 'I heard: "<t>"'; the hint is never cut for it.
    assert.equal(hintWithFeedback('It starts with "k…"', "sounds close"), 'Sounds close. It starts with "k…"');
    assert.equal(hintWithFeedback("Listen: kettle", "close in meaning"), "Close in meaning. Listen: kettle");
    assert.equal(hintWithFeedback("Listen: kettle", ""), "Listen: kettle");
    const longHint = "You said: " + "x".repeat(95);
    assert.equal(hintWithFeedback(longHint, "close in meaning"), longHint);
    // The ladder itself is unchanged by the kind: miss 1/2/3 -> own words / first sound / listen.
    assert.equal(hintKindForLevel(levelForMiss(1)), "words");
    assert.equal(hintKindForLevel(levelForMiss(2)), "sound");
    assert.equal(hintKindForLevel(levelForMiss(3)), "listen");
});

test("HintEngine: no AI -> template, prewritten, first sound, listen", async () => {
    const engine = new HintEngine({ ai: null, delay: () => neverResolves<void>() });
    const filled = petals({ use: "you boil water in it", place: "by the sink" });

    const h1: Hint = await engine.getHint("kettle", filled, 1);
    assert.equal(h1.source, "template");
    assert.equal(h1.level, 1);
    assert.ok(h1.text.includes("boil water"), h1.text);
    assert.equal(h1.text, buildTemplateHint(filled));

    const h1b = await engine.getHint("kettle", emptyPetals(), 1);
    assert.equal(h1b.source, "prewritten");
    assert.equal(h1b.level, 1);
    assert.ok(h1b.text.length > 0);

    const h2 = await engine.getHint("kettle", filled, 2);
    assert.equal(h2.level, 2);
    assert.equal(h2.source, "prewritten");
    assert.ok(h2.text.includes("k"), h2.text);

    const h3 = await engine.getHint("kettle", filled, 3);
    assert.equal(h3.level, 3);
    assert.equal(h3.source, "prewritten");
    assert.equal(h3.text, "Listen: kettle");
});

test("HintEngine: AI answer wins at level 1; levels 2-3 stay prewritten", async () => {
    const ai: HintAiProvider = { name: "fake", getHint: async () => "It whistles" };
    const engine = new HintEngine({ ai, delay: () => neverResolves<void>() });

    const h = await engine.getHint("kettle", petals({ use: "you boil water in it" }), 1);
    assert.equal(h.source, "ai");
    assert.equal(h.level, 1);
    assert.equal(h.text, "It whistles");

    assert.equal((await engine.getHint("kettle", emptyPetals(), 2)).source, "prewritten");
    assert.equal((await engine.getHint("kettle", emptyPetals(), 3)).text, "Listen: kettle");
});

test("HintEngine: setAiProvider swaps the provider; a null AI answer falls back", async () => {
    const engine = new HintEngine({ delay: () => neverResolves<void>() });
    const filled = petals({ use: "you boil water in it", place: "by the sink" });

    assert.equal((await engine.getHint("kettle", filled, 1)).source, "template");

    engine.setAiProvider({ name: "fake", getHint: async () => "It whistles" });
    assert.equal((await engine.getHint("kettle", filled, 1)).source, "ai");

    engine.setAiProvider({ name: "empty", getHint: async () => null });
    const h = await engine.getHint("kettle", filled, 1);
    assert.equal(h.source, "template");
    assert.equal(h.level, 1);
});

test("HintEngine: a hung AI provider times out after 3000 ms and falls back", async () => {
    const delays: number[] = [];
    const fakeDelay = (ms: number): Promise<void> => {
        delays.push(ms);
        return Promise.resolve();
    };
    const hung: HintAiProvider = { name: "hung", getHint: () => neverResolves<string | null>() };

    const engine = new HintEngine({ ai: hung, delay: fakeDelay });
    const withPetals = await engine.getHint("kettle", petals({ use: "you boil water in it", place: "by the sink" }), 1);
    assert.equal(withPetals.source, "template");
    assert.equal(withPetals.level, 1);
    assert.deepEqual(delays, [3000]);

    const noPetals = await engine.getHint("kettle", emptyPetals(), 1);
    assert.equal(noPetals.source, "prewritten");
    assert.equal(noPetals.level, 1);

    const custom: number[] = [];
    const engine2 = new HintEngine({
        ai: hung,
        timeoutMs: 500,
        delay: (ms: number) => {
            custom.push(ms);
            return Promise.resolve();
        },
    });
    assert.notEqual((await engine2.getHint("kettle", emptyPetals(), 1)).source, "ai");
    assert.deepEqual(custom, [500]);
});

// ---------------------------------------------------------------- SessionState

test("SessionState: one word up the whole ladder", () => {
    const s = new SessionState(DEFAULT_TODAY);
    assert.equal(s.getPhase(), "idle");
    assert.deepEqual(s.getTargets(), DEFAULT_TODAY);

    s.open("kettle");
    assert.equal(s.getPhase(), "petals");
    assert.ok(s.isPractising());
    const opened = s.snapshot();
    assert.equal(opened.activeWord, "kettle");
    assert.equal(opened.wheelOpen, true);
    assert.equal(s.nextTarget(), "mug", "nextTarget skips the active word");

    s.setCurrentPetal("use", true);
    assert.equal(s.snapshot().currentPetal, "use");
    s.fillPetal("use", "you boil water in it");
    s.fillPetal("place", "by the sink");
    assert.equal(s.petalsFilled(), 2);
    assert.equal(s.firstEmptyPetal(), "group");

    s.showNaming();
    assert.equal(s.getPhase(), "naming");
    assert.ok(s.isNameCardVisible());

    assert.equal(s.registerMiss(), 1);
    assert.equal(s.registerMiss(), 2);
    assert.equal(s.registerMiss(), 3);
    s.setHint({ text: "Listen: kettle", source: "prewritten", level: 3 });
    assert.equal(s.getHintLevel(), 3);
    const hinted = s.snapshot();
    assert.equal(hinted.missCount, 3);
    assert.equal(hinted.hintText, "Listen: kettle");
    assert.equal(hinted.hintSource, "prewritten");

    s.markFound("kettle");
    assert.equal(s.getPhase(), "found");
    assert.ok(s.isResolved("kettle"));
    const p = s.progress();
    assert.equal(p.found, 1);
    assert.equal(p.total, 5);
    assert.equal(s.snapshot().progressFound, 1);

    s.close();
    assert.equal(s.getPhase(), "idle");
    assert.equal(s.nextTarget(), "mug");
});

test("SessionState: every target found/skipped -> allResolved and close() -> complete", () => {
    const s = new SessionState(DEFAULT_TODAY);
    s.open("kettle");
    s.markFound("kettle");
    s.close();
    s.open("mug");
    s.markSkipped("mug");
    s.close();
    assert.equal(s.getPhase(), "idle");
    assert.equal(s.allResolved(), false);
    assert.equal(s.nextTarget(), "toaster");

    const rest = ["toaster", "spoon", "scissors"];
    for (const w of rest) {
        s.open(w);
        s.markFound(w);
        if (w !== "scissors") s.close();
    }
    assert.ok(s.allResolved());
    s.close();
    assert.equal(s.getPhase(), "complete");

    assert.equal(s.progress().found, 4);
    const snap = s.snapshot();
    assert.deepEqual([...snap.skippedWords], ["mug"]);
    assert.equal(snap.foundWords.length, 4);
    assert.ok(!s.nextTarget(), "nothing left to practise");
});

test("SessionState: snapshot() hands out copies", () => {
    const s = new SessionState(DEFAULT_TODAY);
    s.open("kettle");
    s.fillPetal("use", "you boil water in it");

    const snap = s.snapshot();
    (snap.petals as PetalMap).use = "HACKED";
    (snap.targets as string[]).push("bowl");
    (snap.foundWords as string[]).push("bowl");

    const again = s.snapshot();
    assert.equal(again.petals.use, "you boil water in it");
    assert.deepEqual([...again.targets], DEFAULT_TODAY);
    assert.deepEqual([...again.foundWords], []);
});

// ---------------------------------------------------------------- PracticeLayout

test("computePracticeLayout: golden kettle layout", () => {
    const eye = v(0, 0, 0);
    const center = v(-38, -57.5, -104);
    const layout = computePracticeLayout({
        eye,
        objectCenter: center,
        halfSize: v(11, 12.5, 8),
        surfaceTopY: -70,
        trayDistanceCm: 75,
    });

    near(at(layout.wheel), [-35.0, -52.9, -95.7], "wheel");
    near(at(layout.nameCard), [-38.5, -32.9, -105.4], "nameCard");
    near(at(layout.tray), [-19.7, -48.2, -54.0], "tray");
    assert.equal(layout.trayDropDeg, LAYOUT.trayElevationBelowDeg, "no obstacles -> default tray drop");

    assert.equal(layout.petalPositions.length, 6);
    near(layout.petalPositions[0], [-54.1, -45.8, -92.6], "petal[0] (group)");

    const minPetalBottom = LAYOUT.petalClearanceAboveSurfaceCm - 70;
    layout.petalPositions.forEach((p: Vec3, i: number) => {
        assert.ok(isInView(eye, center, p), `petal[${i}] in view`);
        assert.ok(p.y - PETAL_LAYOUT.petalHeightCm / 2 >= minPetalBottom - 0.01, `petal[${i}] above the counter`);
    });
});

// Stand-in kitchen as measured in the preview (world AABBs, cm); eye at the origin.
function box(min: [number, number, number], max: [number, number, number]): Box {
    return {
        center: v((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2),
        halfSize: v((max[0] - min[0]) / 2, (max[1] - min[1]) / 2, (max[2] - min[2]) / 2),
    };
}
const KITCHEN: Record<string, Box> = {
    kettle: box([-49, -70, -112], [-27, -45, -96]),
    toaster: box([-8.5, -70, -118], [8.5, -51, -90]),
    teapot: box([26, -70, -111.5], [50, -55, -96.5]),
    mug: box([-48, -70, -80.5], [-36, -60, -71.5]),
    scissors: box([-18, -70, -86], [-10, -68.5, -66]),
    spoon: box([9.75, -70, -85], [14.25, -68, -67]),
    bowl: box([32, -70, -86], [48, -63, -70]),
};
/** Shoulders ~25 cm below and 17 cm either side of the eye. */
const SHOULDERS: Vec3[] = [v(-17, -25, 0), v(17, -25, 0)];

test("computePracticeLayout: the tray covers no counter object and stays in reach", () => {
    const eye = v(0, 0, 0);
    const obstacles = Object.keys(KITCHEN).map((k) => KITCHEN[k]);
    // Expected tray drop below the object elevation (deg) — 12.5 = the unobstructed default.
    const expectedDrop: Record<string, number> = { kettle: 25.1, mug: 17.0, scissors: 12.5 };
    for (const word of ["kettle", "mug", "scissors"]) {
        const o = KITCHEN[word];
        const layout = computePracticeLayout({
            eye,
            objectCenter: o.center,
            halfSize: o.halfSize,
            surfaceTopY: -70,
            trayDistanceCm: 75,
            obstacles,
        });
        const tray = at(layout.tray);
        const r = viewRectOfPanel(eye, o.center, tray, TRAY.halfWidthCm, TRAY.halfHeightCm);
        assert.ok(r, `${word}: tray in front of the eye`);
        for (const k of Object.keys(KITCHEN)) {
            const ob = viewRectOfBox(eye, o.center, KITCHEN[k]);
            assert.ok(ob && !rectsOverlap(r!, ob, 0), `${word}: tray must not cover the ${k}`);
        }
        layout.petalPositions.forEach((p: Vec3, i: number) => {
            const pr = viewRectOfPanel(eye, o.center, p, PETAL_LAYOUT.petalWidthCm / 2, PETAL_LAYOUT.petalHeightCm / 2);
            assert.ok(pr && !rectsOverlap(r!, pr, 0), `${word}: tray must not cover petal[${i}]`);
        });
        const reach = Math.min(...SHOULDERS.map((sh) => Math.hypot(tray.x - sh.x, tray.y - sh.y, tray.z - sh.z)));
        assert.ok(reach >= 50 && reach <= 60, `${word}: tray ${reach.toFixed(1)} cm from the nearer shoulder`);
        assert.ok(r!.h0 >= -14.5 && r!.h1 <= 14.5, `${word}: tray width within the view (${r!.h0.toFixed(1)}..${r!.h1.toFixed(1)})`);
        assert.ok(Math.abs(layout.trayDropDeg - expectedDrop[word]) <= 0.2, `${word}: drop ${layout.trayDropDeg.toFixed(2)}`);
    }
    // Front-row target: the default spot is already clear and fully inside the view budget.
    const s = KITCHEN.scissors;
    const ls = computePracticeLayout({ eye, objectCenter: s.center, halfSize: s.halfSize, surfaceTopY: -70, trayDistanceCm: 75, obstacles });
    const rs = viewRectOfPanel(eye, s.center, at(ls.tray), TRAY.halfWidthCm, TRAY.halfHeightCm)!;
    assert.ok(rs.v0 >= -18.3 && rs.v1 <= 18.3 && rs.h0 >= -13.5 && rs.h1 <= 13.5, "scissors: tray inside the view budget");
});

test("isInView: object centre in, point behind the eye out", () => {
    const eye = v(0, 0, 0);
    const center = v(-38, -57.5, -104);
    assert.ok(isInView(eye, center, center));
    assert.equal(isInView(eye, center, v(0, 0, 100)), false);
    assert.equal(isInView(eye, center, v(200, -57.5, -104)), false);
});

// ---------------------------------------------------------------- DwellCore

test("pickGazeTarget: picks the target inside the cone, null otherwise", () => {
    const origin = v(0, 0, 0);
    const dir = v(0, 0, -1);
    const a = { id: "a", position: v(3, 0, -100), radiusCm: 5 };
    const b = { id: "b", position: v(8, 0, -100), radiusCm: 5 };
    const far = { id: "far", position: v(50, 0, -100), radiusCm: 5 };
    const behind = { id: "behind", position: v(0, 0, 100), radiusCm: 5 };

    assert.equal(pickGazeTarget(origin, dir, [far, a], 10), "a");
    assert.equal(pickGazeTarget(origin, dir, [b, a], 10), "a");
    assert.equal(pickGazeTarget(origin, dir, [far], 10), null);
    assert.equal(pickGazeTarget(origin, dir, [behind], 10), null);
    assert.equal(pickGazeTarget(origin, dir, [], 10), null);
});

function dwell(t: DwellTracker, id: string | null, n: number, dt = 0.11): string[] {
    const selected: string[] = [];
    for (let i = 0; i < n; i++) {
        const r = t.update(dt, id);
        if (r.selectedId) selected.push(r.selectedId);
    }
    return selected;
}

test("DwellTracker: selects once, holds, re-arms after looking away", () => {
    const t = new DwellTracker(1.0, 0.5);

    assert.deepEqual(dwell(t, "a", 10), ["a"], "1.1 s of dwell selects 'a' exactly once");
    assert.deepEqual(dwell(t, "a", 20), [], "staying on 'a' does not reselect");
    assert.deepEqual(dwell(t, null, 6), [], "looking away selects nothing");
    assert.deepEqual(dwell(t, "a", 10), ["a"], "after >= rearm away, 'a' selects again");
});

test("DwellTracker: progress climbs; a glance shorter than rearm does not re-arm", () => {
    const t = new DwellTracker(1.0, 0.5);
    let r = t.update(0.11, "a");
    for (let i = 0; i < 4; i++) r = t.update(0.11, "a");
    assert.equal(r.progressId, "a");
    assert.ok(r.progress > 0 && r.progress < 1, `progress mid-dwell: ${r.progress}`);
    assert.ok(!r.selectedId, "no selection mid-dwell");

    assert.deepEqual(dwell(t, "a", 5), ["a"]);
    assert.deepEqual(dwell(t, null, 1), [], "0.11 s away is shorter than the 0.5 s rearm");
    assert.deepEqual(dwell(t, "a", 20), [], "not re-armed yet");
});
