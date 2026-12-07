// WhatsitSceneContracts.ts — PURE stable names + layout constants for Whatsit.
//
// Owns: scene root / stand-in object names, mesh-name -> word map, Interactable
// names, dwell ids, SFX names, asset paths (informational: requireAsset needs a
// string literal in the requiring file), real mesh sizes (aabb_cm from the mesh
// step), PETAL_LAYOUT and LAYOUT constants, the Scheduler seam type.
// Inputs: none. Must not: contain logic, touch Lens globals (it is imported by
// pure modules that run under Node 24).

export const ROOTS = {
    systems: "WhatsitSystems",
    kitchen: "KitchenStandIn",
    targetDots: "TargetDotsRoot",
    foundWords: "FoundWordsRoot",
    petalWheel: "PetalWheelRoot",
    nameCard: "NameCardRoot",
    actionBar: "ActionBarRoot",
    helpChoices: "HelpChoicesRoot",
    dayProgress: "DayProgressRoot",
    sessionEnd: "SessionEndRoot",
    edgeArrow: "EdgeArrowRoot",
    setupPanel: "SetupPanelRoot",
    tagWordPicker: "TagWordPickerRoot",
} as const;

export const KITCHEN_COUNTER_NAME = "KitchenCounter";
export const STAND_IN_OBJECT_NAMES = ["Kettle", "Toaster", "Teapot", "Mug", "Scissors", "Spoon", "Bowl"] as const;

/** word_of_mesh = lowercase of the mesh SceneObject name. */
export const MESH_WORD: Record<string, string> = {
    Kettle: "kettle",
    Toaster: "toaster",
    Teapot: "teapot",
    Mug: "mug",
    Scissors: "scissors",
    Spoon: "spoon",
    Bowl: "bowl",
};

/** Real displayed sizes (cm) at default scale, GLB-local axes — aabb_cm from .clad/steps/mesh.json. */
export const MESH_SIZE_CM: Record<string, { x: number; y: number; z: number }> = {
    KitchenCounter: { x: 120, y: 90, z: 60 },
    Kettle: { x: 22, y: 25, z: 16 },
    Mug: { x: 12, y: 10, z: 9 },
    Toaster: { x: 28, y: 19, z: 17 },
    Spoon: { x: 18, y: 2, z: 4.5 },
    Scissors: { x: 20, y: 1.5, z: 8 },
    Teapot: { x: 24, y: 15, z: 15 },
    Bowl: { x: 16, y: 7, z: 16 },
};

/** Placement yaw (deg) from the spatial layout; 90 swaps the world x/z footprint. All GLBs are grounded (min-y = 0). */
export const MESH_YAW_DEG: Record<string, number> = { Toaster: 90, Scissors: 90, Spoon: 90 };

/** Counter top in the stand-in kitchen (world y, cm). */
export const COUNTER_TOP_Y_CM = -70;

export const INTERACTABLE_PREFIX = {
    dot: "Dot_",
    petal: "Petal_",
    helpChoice: "HelpChoice_",
    tagWord: "TagWord_",
} as const;

export const INTERACTABLE_NAMES = {
    tagReticle: "TagReticle",
    helpMe: "Btn_HelpMe",
    iSaidIt: "Btn_ISaidIt",
    skip: "Btn_Skip",
    helpClose: "Btn_HelpClose",
    tagObjects: "Btn_TagObjects",
    loadTomorrow: "Btn_LoadTomorrow",
    setupDone: "Btn_SetupDone",
    setupOpen: "Btn_SetupOpen",
    tagCancel: "Btn_TagCancel",
} as const;

export const DWELL_ID = {
    dotPrefix: "dot:",
    petalPrefix: "petal:",
    help: "btn:help",
    said: "btn:said",
    skip: "btn:skip",
    choicePrefix: "choice:",
    choiceClose: "choice:close",
} as const;

export const SFX_NAMES = ["WordFoundChime", "PetalBloom", "PetalFill", "HintCue", "OutOfViewChime", "SelectTick"] as const;
export type SfxName = (typeof SFX_NAMES)[number];

/** Informational only — requireAsset must be called with a literal in the requiring file. */
export const ASSET_PATHS = {
    sfx: {
        WordFoundChime: "../GeneratedSFX/WordFoundChime.wav",
        PetalBloom: "../GeneratedSFX/PetalBloom.wav",
        PetalFill: "../GeneratedSFX/PetalFill.wav",
        HintCue: "../GeneratedSFX/HintCue.wav",
        OutOfViewChime: "../GeneratedSFX/OutOfViewChime.wav",
        SelectTick: "../GeneratedSFX/SelectTick.wav",
    },
    meshes: {
        KitchenCounter: "../GeneratedMeshes/KitchenCounter.glb",
        Kettle: "../GeneratedMeshes/Kettle.glb",
        Mug: "../GeneratedMeshes/Mug.glb",
        Toaster: "../GeneratedMeshes/Toaster.glb",
        Spoon: "../GeneratedMeshes/Spoon.glb",
        Scissors: "../GeneratedMeshes/Scissors.glb",
        Teapot: "../GeneratedMeshes/Teapot.glb",
        Bowl: "../GeneratedMeshes/Bowl.glb",
    },
} as const;

/**
 * Petal wheel: two 3-petal columns at local x = +/-(max(halfW, minHalfWidthCm) + columnGapCm),
 * rows y = +8 / 0 / -8. col -1 = left, +1 = right. Petal 12x6 capsule.
 */
export const PETAL_LAYOUT = {
    columnGapCm: 8,
    minHalfWidthCm: 6,
    rowOffsetsCm: [8, 0, -8],
    petalWidthCm: 12,
    petalHeightCm: 6,
    outerRowTiltDeg: 8,
    slots: {
        group: { col: -1, row: 8 },
        use: { col: 1, row: 8 },
        action: { col: 1, row: 0 },
        looks: { col: 1, row: -8 },
        place: { col: -1, row: -8 },
        goes_with: { col: -1, row: 0 },
    },
} as const;

/** Specs view budget about the camera-centre gaze. */
export const VIEW = { halfHDeg: 13.5, halfVDeg: 18.3 } as const;

export const LAYOUT = {
    /** Wheel anchor = object centre moved max(halfDepth + anchorExtraDepthCm, anchorMinCm) toward the eye. */
    anchorExtraDepthCm: 2,
    anchorMinCm: 6,
    /** Lowest petal bottom stays >= this above the surface top. */
    petalClearanceAboveSurfaceCm: 2,
    /** Name card in-plane centre y = max(halfHeight, nameCardMinHalfHeightCm) + nameCardGapCm. */
    nameCardMinHalfHeightCm: 11,
    nameCardGapCm: 10,
    /** Near tray: eye + trayDistanceCm along (object elevation - trayElevationBelowDeg), same azimuth. */
    trayElevationBelowDeg: 12.5,
    foundLabelAboveTopCm: 6,
    dotFrontOffsetCm: 1,
    dotFlatTopOffsetCm: 2,
    flatHeightCm: 3,
    sessionEndDistanceCm: 100,
    sessionEndMinY: -60,
    pickerDistanceCm: 70,
    pickerHalfHeightCm: 13,
    edgeArrowDistanceCm: 80,
    edgeArrowEdgeFraction: 0.85,
    outOfViewChimeDeg: 60,
    foundLabelGazeConeDeg: 10,
    tagRayLengthCm: 300,
    tagFallbackDistanceCm: 100,
    defaultTagHalfSizeCm: 10,
} as const;

/** Seam: one-shot timer provided by WhatsitMain (DelayedCallbackEvent under the hood). */
export type ScheduledHandle = { cancel(): void };
export type Scheduler = (seconds: number, fn: () => void) => ScheduledHandle;
