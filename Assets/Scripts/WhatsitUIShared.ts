// WhatsitUIShared.ts — Whatsit-authored shared UI vocabulary (ui step).
//
// Size reason (~460 lines): the single shared UI vocabulary for 11 modules (theme, tweens, fades,
// Canvas/depth, camera, plates, pinch targets, dwell bar, text fit); splitting it would only
// scatter the imports.
//
// Split out of UIKitHelpers.ts so that file stays the vendored UIKit 4.0.0 / IK 4.0.0
// composition snapshot. Every Whatsit*UI.ts module imports the experience-specific
// pieces from here (dwell-target shape, theme, tweens, fades, Canvas + depth, camera
// billboard, outline plates, pinch targets, dwell bar, text-fit estimate) and the
// generic UIKit composition helpers from ./UIKitHelpers. Non-component module.

import {
  BUTTON_COLLIDER_DEPTH_CM,
  ElementContent,
  FONT_SIZE_SCALE,
  RoundedRectangle,
  makeCardRect,
  obj
} from "./UIKitHelpers"
import {CanvasController} from "UIKit.lspkg/Scripts/Utility/CanvasController"
import {Interactable} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import WorldCameraFinderProvider from "InteractionKit.lspkg/Providers/CameraProvider/WorldCameraFinderProvider"

// ─── Dwell-target shape (declared on both sides, no cross-import) ──────────

/**
 * One gaze-dwell target as consumed by the scripts-side gaze dweller.
 * `sceneObject` sits at the visual centre of the target; `select()` takes the
 * SAME path as a pinch on that target; `setProgress(t)` drives the dwell visual
 * (t in [0,1], 0 = reset).
 */
export interface WhatsitDwellTarget {
  id: string
  sceneObject: SceneObject
  radiusCm: number
  dwellScale: number
  select: () => void
  setProgress: (t: number) => void
}

// ─── Theme ─────────────────────────────────────────────────────────────────

/** #F3EAD8 warm ivory — all text and outlines. */
export const WHATSIT_IVORY = new vec4(0.953, 0.918, 0.847, 1)
/** #B9CDB2 muted sage — accent (current / next / dwell progress / listening). */
export const WHATSIT_SAGE = new vec4(0.725, 0.804, 0.698, 1)
/** Plate fill: dark + translucent. Invisible on the additive display — never rely on it. */
export const WHATSIT_PLATE_FILL = new vec4(0.06, 0.06, 0.055, 0.35)
/** Thin outline thickness in cm. */
export const WHATSIT_OUTLINE_CM = 0.12
/** Default outline alpha (the per-module `outlineOpacity` input). */
export const WHATSIT_OUTLINE_OPACITY = 0.55
/** Dim alpha for prompts / secondary lines. */
export const WHATSIT_DIM_ALPHA = 0.55

/** Serialized-unset colour guard: an all-black / zero input falls back to the default. */
export function colorOr(c: vec4 | null | undefined, fallback: vec4): vec4 {
  if (!c || c.r + c.g + c.b <= 0.001) {
    return new vec4(fallback.r, fallback.g, fallback.b, fallback.a)
  }
  return new vec4(c.r, c.g, c.b, c.a <= 0.001 ? 1 : c.a)
}

/** Serialized-unset number guard: non-finite or below `min` falls back. */
export function numOr(n: number | null | undefined, fallback: number, min: number = 0.0001): number {
  return typeof n === "number" && isFinite(n) && n >= min ? n : fallback
}

export function withAlpha(c: vec4, a: number): vec4 {
  return new vec4(c.r, c.g, c.b, a)
}

export function lerpColor(a: vec4, b: vec4, t: number): vec4 {
  const k = clamp01(t)
  return new vec4(a.r + (b.r - a.r) * k, a.g + (b.g - a.g) * k, a.b + (b.b - a.b) * k, a.a + (b.a - a.a) * k)
}

export function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t
}

/**
 * Plan text heights are EM-SQUARE centimetres ("1.5 cm text"). Convert to the
 * Text / ElementContent font number (em-square cm = size / 43.886, see TYPE_SCALE).
 * 1.5 cm -> 66, 2 cm -> 88, 2.4 cm -> 105 (Title1), 3 cm -> 132, 6 cm -> 263.
 */
export function cmToTextSize(cm: number): number {
  return cm * 43.886 * FONT_SIZE_SCALE
}

/** Ivory/colour text on an ElementContent (installed 4.0.0 override API). */
export function setContentColor(ec: ElementContent, color: vec4): void {
  ec.useTextColorOverride = true
  ec.textColorOverride = color
}

// ─── Motion: keyed tweens on the owner's UpdateEvent ───────────────────────

export type Ease = (t: number) => number
export const easeLinear: Ease = (t: number) => t
export const easeOutCubic: Ease = (t: number) => 1 - Math.pow(1 - t, 3)
export const easeInCubic: Ease = (t: number) => t * t * t
export const easeInOutSine: Ease = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2

type TweenEntry = {
  elapsed: number
  delay: number
  duration: number
  ease: Ease
  step: (k: number) => void
  onDone?: () => void
}

/**
 * Keyed tween runner. Construct ONCE in onAwake (`this.tweens = new UiTweens(this)`)
 * — it binds one UpdateEvent on the owning component, so the owner must live on an
 * object that stays enabled (the module's root). `run()` with a key that is already
 * running REPLACES it (the replaced tween's onDone is not called).
 * `step(k)` receives the EASED progress 0..1.
 */
export class UiTweens {
  private entries: {[key: string]: TweenEntry} = {}

  constructor(owner: BaseScriptComponent) {
    owner.createEvent("UpdateEvent").bind(() => this.tick(getDeltaTime()))
  }

  run(
    key: string,
    durationS: number,
    step: (k: number) => void,
    opts?: {delayS?: number; ease?: Ease; onDone?: () => void}
  ): void {
    const entry: TweenEntry = {
      elapsed: 0,
      delay: Math.max(0, opts?.delayS ?? 0),
      duration: Math.max(0.0001, durationS),
      ease: opts?.ease ?? easeOutCubic,
      step: step,
      onDone: opts?.onDone
    }
    this.entries[key] = entry
    if (entry.delay <= 0) {
      step(entry.ease(0))
    }
  }

  cancel(key: string): void {
    delete this.entries[key]
  }

  /** Jump a running tween to its end state and fire its onDone. */
  finish(key: string): void {
    const entry = this.entries[key]
    if (!entry) return
    delete this.entries[key]
    entry.step(entry.ease(1))
    if (entry.onDone) entry.onDone()
  }

  isRunning(key: string): boolean {
    return this.entries[key] !== undefined
  }

  private tick(dt: number): void {
    const keys = Object.keys(this.entries)
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]
      const entry = this.entries[key]
      if (!entry) continue
      if (entry.delay > 0) {
        entry.delay -= dt
        if (entry.delay > 0) continue
      }
      entry.elapsed += dt
      const raw = Math.min(1, entry.elapsed / entry.duration)
      entry.step(entry.ease(raw))
      if (raw >= 1) {
        if (this.entries[key] === entry) delete this.entries[key]
        if (entry.onDone) entry.onDone()
      }
    }
  }
}

/** Anything with a 0..1 `opacity` factor: RoundedRectangle, ElementContent, Button. */
export type Fadeable = {opacity: number}

/**
 * Explicit fade list for one host. `add(item, base)` records the item's resting
 * opacity; `setOpacity(a)` writes `base * a` to every item. Raw Text is faded with
 * `addText` (writes textFill alpha). Use this instead of VisibilityGroup.
 */
export class FadeSet {
  private items: Fadeable[] = []
  private bases: number[] = []
  private texts: Text[] = []
  private textBases: vec4[] = []
  private current: number = 1

  add<T extends Fadeable>(item: T, baseOpacity: number = 1): T {
    this.items.push(item)
    this.bases.push(baseOpacity)
    item.opacity = baseOpacity * this.current
    return item
  }

  addText(t: Text, color: vec4): Text {
    this.texts.push(t)
    this.textBases.push(new vec4(color.r, color.g, color.b, color.a))
    t.textFill.color = new vec4(color.r, color.g, color.b, color.a * this.current)
    return t
  }

  /** Change one item's resting opacity (e.g. a prompt dims) without breaking the fade. */
  setBase(item: Fadeable, baseOpacity: number): void {
    const i = this.items.indexOf(item)
    if (i < 0) return
    this.bases[i] = baseOpacity
    item.opacity = baseOpacity * this.current
  }

  setTextBase(t: Text, color: vec4): void {
    const i = this.texts.indexOf(t)
    if (i < 0) return
    this.textBases[i] = new vec4(color.r, color.g, color.b, color.a)
    t.textFill.color = new vec4(color.r, color.g, color.b, color.a * this.current)
  }

  setOpacity(a: number): void {
    this.current = a
    for (let i = 0; i < this.items.length; i++) {
      if (!isNull(this.items[i] as unknown as ScriptComponent)) this.items[i].opacity = this.bases[i] * a
    }
    for (let i = 0; i < this.texts.length; i++) {
      const c = this.textBases[i]
      if (!isNull(this.texts[i])) this.texts[i].textFill.color = new vec4(c.r, c.g, c.b, c.a * a)
    }
  }

  get opacity(): number {
    return this.current
  }
}

// ─── Canvas + depth ────────────────────────────────────────────────────────

/** Reference rule 8 spelling, same as obj() without a position. */
export function child(parent: SceneObject, name: string, position?: vec3): SceneObject {
  return obj(parent, name, position)
}

/**
 * Reference rule 2: a Canvas on every visual host that stacks >1 surface.
 * Sorting = Hierarchy, so hierarchy order IS draw order: create the plate first,
 * then the content layer (one absolute +Z, LAYER_Z) after it.
 */
export function ensureCanvas(host: SceneObject, widthCm: number, heightCm: number): CanvasController {
  const controller = new CanvasController(host)
  controller.ensure(new vec2(widthCm, heightCm))
  return controller
}

/** Absolute +Z of the node that begins each stacked coplanar layer (plate z = 0). */
export const LAYER_Z = 0.08

// ─── Camera ────────────────────────────────────────────────────────────────

let cachedCameraTransform: Transform | null = null

/** World camera transform via IK's WorldCameraFinderProvider (cached; null if not found). */
export function getCameraTransform(): Transform | null {
  if (cachedCameraTransform !== null && !isNull(cachedCameraTransform)) return cachedCameraTransform
  try {
    cachedCameraTransform = WorldCameraFinderProvider.getInstance().getTransform()
  } catch (e) {
    cachedCameraTransform = null
  }
  return cachedCameraTransform
}

export function getCameraWorldPosition(): vec3 | null {
  const t = getCameraTransform()
  return t ? t.getWorldPosition() : null
}

/**
 * Billboard: rotate `so` (world rotation) so its local +Z (the content's front)
 * points at the camera, upright. Call per frame from the module's UpdateEvent.
 */
export function faceCamera(so: SceneObject): void {
  const cam = getCameraTransform()
  if (!cam) return
  const t = so.getTransform()
  const dir = cam.getWorldPosition().sub(t.getWorldPosition())
  if (dir.lengthSquared < 1e-6) return
  const fwd = dir.normalize()
  const up = Math.abs(fwd.dot(vec3.up())) > 0.995 ? vec3.forward() : vec3.up()
  t.setWorldRotation(quat.lookAt(fwd, up))
}

// ─── Surfaces ──────────────────────────────────────────────────────────────

/**
 * Whatsit plate: a RoundedRectangle with a THIN ivory outline and a translucent dark
 * fill (never relied upon on the additive display). Panels, cards, petals and dots
 * all use this; there is no Frame in this experience (scripts own every pose).
 */
export function makeOutlineRect(
  host: SceneObject,
  widthCm: number,
  heightCm: number,
  opts?: {cornerRadius?: number; borderColor?: vec4; borderCm?: number; fill?: vec4}
): RoundedRectangle {
  const rr = makeCardRect(host, widthCm, heightCm, {
    cornerRadius: opts?.cornerRadius ?? Math.min(1.2, Math.min(widthCm, heightCm) / 2),
    color: opts?.fill ?? WHATSIT_PLATE_FILL,
    border: true
  })
  rr.borderSize = opts?.borderCm ?? WHATSIT_OUTLINE_CM
  rr.borderColor = opts?.borderColor ?? withAlpha(WHATSIT_IVORY, WHATSIT_OUTLINE_OPACITY)
  return rr
}

// ─── Pinch targets for custom-look surfaces ────────────────────────────────

/**
 * Make `so` a pinchable IK Interactable (for custom outline surfaces: dots,
 * petals, the tag reticle). The box collider lives on a child pushed fully BEHIND
 * the face (-Z) so nothing protrudes toward the user; it is created BEFORE the
 * Interactable so IK's registration finds it. `so.name` is the LEAF/IK name
 * (e.g. "Petal_use"). Subscribe to `onTriggerEnd` for a pinch, `onHoverEnter` /
 * `onHoverExit` for highlight. UIKit Buttons do NOT use this (they own one).
 */
export function makePinchTarget(
  so: SceneObject,
  widthCm: number,
  heightCm: number,
  depthCm: number = BUTTON_COLLIDER_DEPTH_CM
): Interactable {
  const colliderObject = obj(so, "Collider", new vec3(0, 0, -depthCm / 2))
  const collider = colliderObject.createComponent("Physics.ColliderComponent") as ColliderComponent
  const box = Shape.createBoxShape()
  box.size = new vec3(widthCm, heightCm, depthCm)
  collider.shape = box
  collider.fitVisual = false
  return so.createComponent(Interactable.getTypeName()) as Interactable
}

// ─── Dwell progress bar ────────────────────────────────────────────────────

/**
 * A thin sage bar that grows from the centre with dwell progress. Returns the
 * setter; t <= 0 hides it. Place it on the content layer of the target it belongs
 * to (yCm = just inside the bottom edge, zCm = LAYER_Z * 2 above the plate).
 */
export function makeDwellBar(
  parent: SceneObject,
  widthCm: number,
  yCm: number,
  zCm: number,
  color: vec4 = WHATSIT_SAGE
): (t: number) => void {
  const barObject = obj(parent, "DwellBar", new vec3(0, yCm, zCm))
  const bar = makeCardRect(barObject, widthCm, 0.35, {cornerRadius: 0.175, color: color})
  barObject.enabled = false
  return (t: number) => {
    const k = clamp01(t)
    if (k <= 0.001) {
      barObject.enabled = false
      return
    }
    barObject.enabled = true
    bar.size = new vec2(Math.max(0.35, widthCm * k), 0.35)
  }
}

// ─── Small scene helpers ───────────────────────────────────────────────────

/** Direct child of `parent` named `name` (SceneObject has no findChild); null if absent. */
export function findChild(parent: SceneObject, name: string): SceneObject | null {
  const count = parent.getChildrenCount()
  for (let i = 0; i < count; i++) {
    const c = parent.getChild(i)
    if (c.name === name) return c
  }
  return null
}

export function setUniformScale(so: SceneObject, s: number): void {
  so.getTransform().setLocalScale(new vec3(s, s, s))
}

// ─── Text fit (doctrine width budget: ~0.5 em per glyph, ~1.25 em per line) ─

/** Estimated glyph advance in em. */
export const TEXT_GLYPH_EM = 0.5
/** Estimated space advance in em (default; pass TEXT_GLYPH_EM to count spaces as glyphs). */
export const TEXT_SPACE_EM = 0.3
/** Estimated line pitch in em. */
export const TEXT_LINE_EM = 1.25
/** Doctrine floor for auto-shrunk text (cm em). */
export const TEXT_MIN_CM = 1.2
const TEXT_STEP_CM = 0.1

/**
 * Greedy word-wrap estimate of how many lines `text` needs at `emCm` inside `widthCm`.
 * A word wider than a line breaks across lines. Empty text needs 0 lines.
 */
export function estimateWrappedLines(
  text: string,
  emCm: number,
  widthCm: number,
  spaceEm: number = TEXT_SPACE_EM
): number {
  const words = text.split(/\s+/).filter((w) => w.length > 0)
  if (words.length === 0) return 0
  const glyph = TEXT_GLYPH_EM * emCm
  const space = spaceEm * emCm
  let lines = 0
  let lineW = 0
  for (let i = 0; i < words.length; i++) {
    const w = words[i].length * glyph
    if (lines > 0 && lineW + space + w <= widthCm) {
      lineW += space + w
      continue
    }
    const span = Math.max(1, Math.ceil(w / widthCm))
    lines += span
    lineW = w - (span - 1) * widthCm
  }
  return lines
}

/**
 * Largest em size from `startCm` down to `floorCm` (0.1 cm steps; the floor itself is
 * always tried) at which `text` fits `areaW` x `areaH` without clipping.
 * Returns -1 when even the floor does not fit — the caller decides (log / clamp).
 */
export function fitTextCm(
  text: string,
  startCm: number,
  floorCm: number,
  areaW: number,
  areaH: number,
  spaceEm: number = TEXT_SPACE_EM
): number {
  const floor = Math.min(startCm, floorCm)
  let cm = startCm
  for (;;) {
    const maxLines = Math.max(1, Math.floor(areaH / (TEXT_LINE_EM * cm) + 1e-6))
    if (estimateWrappedLines(text, cm, areaW, spaceEm) <= maxLines) return cm
    if (cm <= floor) return -1
    cm = Math.max(floor, Math.round((cm - TEXT_STEP_CM) * 100) / 100)
  }
}

export {Interactable, CanvasController}
