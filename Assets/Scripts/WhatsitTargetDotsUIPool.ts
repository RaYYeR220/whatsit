// WhatsitTargetDotsUIPool.ts — the pooled gaze target dots behind WhatsitTargetDotsUI.
//
// Size reason (~420 lines): home/release, per-state look, dwell growth, breathing and fades all
// mutate the same DotSlot records; the public API and the reticle already live in their own files.
//
// Non-component helper (split out of WhatsitTargetDotsUI for size). Owns the 8 pooled
// dots: build, home/release by word (SceneObject name Dot_<word> / DotPool_<i>), per-state
// look, dwell growth, `next` breathing and fades. WhatsitTargetDotsUI keeps the public API,
// both events, the pending-state map and the dwell-target cache; this class only renders
// and reports pinches through `onPinch(word)`.
//
// Per dot (under the host passed in):
//   DotPool_<i> | Dot_<word>            Interactable (makePinchTarget 3 x 3 cm), billboarded
//     Collider                          (helper) box behind the face; disabled when not selectable
//     Visual                            Canvas 5.5 x 5.5; scale 1 -> 2 with dwell (2.5 -> 5 cm)
//       Ring       z 0                  2.5 cm thin outline circle
//       Centre     z +LAYER_Z           1.0 cm soft ivory circle
//       DwellFill  z +2*LAYER_Z         sage circle, diameter 0 -> ring inner diameter with t

import {RoundedRectangle, makeCardRect, obj} from "./UIKitHelpers"
import {
  FadeSet,
  LAYER_Z,
  UiTweens,
  clamp01,
  easeInCubic,
  easeOutCubic,
  ensureCanvas,
  faceCamera,
  findChild,
  makeOutlineRect,
  makePinchTarget,
  setUniformScale,
  withAlpha
} from "./WhatsitUIShared"

export type DotState = "idle" | "next" | "active" | "found" | "disabled"

export function isDotState(s: string): s is DotState {
  return s === "idle" || s === "next" || s === "active" || s === "found" || s === "disabled"
}

/** Resolved colour inputs shared by the dots and the tag reticle. */
export type DotsLook = {ivory: vec4; accent: vec4; outlineAlpha: number}

export type DotSlot = {
  index: number
  so: SceneObject
  visual: SceneObject
  collider: SceneObject | null
  ring: RoundedRectangle
  centre: RoundedRectangle
  fillObj: SceneObject
  fill: RoundedRectangle
  fade: FadeSet
  word: string | null
  state: DotState
  /** Dwell progress as pushed (0..1). */
  progress: number
  /** Displayed progress: tracks `progress` upward instantly, relaxes back down calmly. */
  shown: number
  hovered: boolean
  /** Breathing clock (s) for the `next` state. */
  breath: number
  /** Logically shown (enabled and not fading out). */
  visible: boolean
}

const LOG = "[WhatsitTargetDotsUI]"

export const DOT_POOL_SIZE = 8
export const DOT_DWELL_RADIUS_CM = 3

/** Near-transparent dark fill for outline circles (additive display: never relied on). */
export const NEAR_CLEAR_FILL = new vec4(0.06, 0.06, 0.055, 0.04)

const DOT_DIAMETER_CM = 2.5
const DOT_BORDER_CM = 0.15
const DOT_INNER_CM = DOT_DIAMETER_CM - 2 * DOT_BORDER_CM
const DOT_CENTRE_CM = 1.0
const DOT_HIT_CM = 3
const DOT_CANVAS_CM = 5.5
const DOT_GROW = 1.0 // visual scale 1 -> 2 (2.5 -> 5 cm) as t -> 1
const DOT_FADE_S = 0.25

const CENTRE_ALPHA = 0.35
const CENTRE_AIMED_ALPHA = 0.5
export const AIMED_RING_ALPHA = 0.9
const NEXT_RING_ALPHA_MIN = 0.75
const DISABLED_RING_ALPHA = 0.25
const DISABLED_CENTRE_ALPHA = 0.12
const FILL_ALPHA = 0.55

const BREATH_PERIOD_S = 4.0 // 2 s up (1 -> 1.06), 2 s down; cosine, no overshoot
const BREATH_AMPLITUDE = 0.06
const PROGRESS_RELAX_PER_S = 4.0 // an abandoned dwell shrinks back over ~0.25 s

function dotKey(slot: DotSlot): string {
  return "dot" + slot.index
}

export class DotPool {
  readonly slots: DotSlot[] = []

  private readonly tweens: UiTweens
  private readonly look: DotsLook
  private readonly rootEnabled: () => boolean
  private readonly pending: Map<string, DotState>
  private readonly onPinch: (word: string) => void

  /**
   * Builds DOT_POOL_SIZE pooled dots under `host`, all disabled. `pending` is the owner's
   * map of states pushed before a word got a dot (consumed on home); `rootEnabled` gates
   * selectability on the owning root; `onPinch(word)` reports a pinch on a homed dot.
   */
  constructor(
    host: SceneObject,
    tweens: UiTweens,
    look: DotsLook,
    rootEnabled: () => boolean,
    pending: Map<string, DotState>,
    onPinch: (word: string) => void
  ) {
    this.tweens = tweens
    this.look = look
    this.rootEnabled = rootEnabled
    this.pending = pending
    this.onPinch = onPinch
    for (let i = 0; i < DOT_POOL_SIZE; i++) {
      this.slots.push(this.buildDot(host, i))
    }
    // Start state: every dot pooled (disabled).
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i]
      slot.fade.setOpacity(0)
      this.applyLook(slot)
      this.applyScale(slot)
      slot.so.enabled = false
    }
  }

  // ─── Targets / pool ──────────────────────────────────────────────────────

  applyTargets(list: {word: string; position: vec3}[]): void {
    const wanted = new Set<string>()
    for (let i = 0; i < list.length; i++) wanted.add(list[i].word)

    // 1) Words no longer present go back to the pool (rename first so names never collide).
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i]
      if (slot.word !== null && !wanted.has(slot.word)) this.releaseSlot(slot)
    }

    // 2) Keep the dot already homed for a word (and its state); home new words on free slots.
    for (let i = 0; i < list.length; i++) {
      const t = list[i]
      let slot = this.slotFor(t.word)
      const isNew = !slot
      if (!slot) {
        slot = this.freeSlot()
        if (!slot) {
          print(`${LOG} setDotTargets: no free dot for "${t.word}" (ignored)`)
          continue
        }
      }
      slot.so.getTransform().setWorldPosition(t.position)
      if (isNew) this.homeSlot(slot, t.word)
      if (slot.so.enabled) faceCamera(slot.so)
    }
  }

  slotFor(word: string): DotSlot | null {
    if (word.length === 0) return null
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i].word === word) return this.slots[i]
    }
    return null
  }

  isSelectable(slot: DotSlot): boolean {
    return (
      slot.word !== null &&
      slot.visible &&
      (slot.state === "idle" || slot.state === "next") &&
      this.rootEnabled()
    )
  }

  /** Dwell progress (already clamped 0..1); a non-selectable dot always reads 0. */
  setProgress(slot: DotSlot, t: number): void {
    const k = this.isSelectable(slot) ? t : 0
    slot.progress = k
    if (k > slot.shown) slot.shown = k
    this.applyLook(slot)
    this.applyScale(slot)
  }

  enterState(slot: DotSlot, state: DotState): void {
    const prev = slot.state
    slot.state = state
    if (state === "next" && prev !== "next") slot.breath = 0

    const selectable = state === "idle" || state === "next"
    if (!selectable) {
      slot.progress = 0
      slot.hovered = false
    }
    // Non-selectable dots take no ray hits (and the pinch handler re-checks).
    if (slot.collider) slot.collider.enabled = selectable

    if (state === "active" || state === "found") {
      this.fadeOutDot(slot)
    } else {
      this.fadeInDot(slot)
    }
    this.applyLook(slot)
    this.applyScale(slot)
  }

  /** Per frame: billboard, breathing, dwell relax. */
  tick(dt: number): void {
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i]
      if (!slot.so.enabled) continue
      faceCamera(slot.so)
      if (slot.state === "next") slot.breath = (slot.breath + dt) % BREATH_PERIOD_S
      if (slot.shown > slot.progress) {
        slot.shown = Math.max(slot.progress, slot.shown - dt * PROGRESS_RELAX_PER_S)
      }
      this.applyScale(slot)
    }
  }

  // ─── Build ───────────────────────────────────────────────────────────────

  private buildDot(host: SceneObject, index: number): DotSlot {
    const so = obj(host, "DotPool_" + index)
    // Collider child first, then the IK Interactable on the dot object itself.
    const interactable = makePinchTarget(so, DOT_HIT_CM, DOT_HIT_CM)
    const collider = findChild(so, "Collider")

    const visual = obj(so, "Visual")
    ensureCanvas(visual, DOT_CANVAS_CM, DOT_CANVAS_CM)

    // Canvas sorting = Hierarchy: ring (plate) first, then centre, then the dwell overlay.
    const ringObj = obj(visual, "Ring")
    const ring = makeOutlineRect(ringObj, DOT_DIAMETER_CM, DOT_DIAMETER_CM, {
      cornerRadius: DOT_DIAMETER_CM / 2,
      borderColor: withAlpha(this.look.ivory, this.look.outlineAlpha),
      borderCm: DOT_BORDER_CM,
      fill: NEAR_CLEAR_FILL
    })

    const centreObj = obj(visual, "Centre", new vec3(0, 0, LAYER_Z))
    const centre = makeCardRect(centreObj, DOT_CENTRE_CM, DOT_CENTRE_CM, {
      cornerRadius: DOT_CENTRE_CM / 2,
      color: withAlpha(this.look.ivory, CENTRE_ALPHA)
    })

    const fillObj = obj(visual, "DwellFill", new vec3(0, 0, 2 * LAYER_Z))
    const fill = makeCardRect(fillObj, DOT_INNER_CM, DOT_INNER_CM, {
      cornerRadius: DOT_INNER_CM / 2,
      color: withAlpha(this.look.accent, FILL_ALPHA)
    })
    fillObj.enabled = false

    const fade = new FadeSet()
    fade.add(ring, 1)
    fade.add(centre, 1)
    fade.add(fill, 1)

    const slot: DotSlot = {
      index: index,
      so: so,
      visual: visual,
      collider: collider,
      ring: ring,
      centre: centre,
      fillObj: fillObj,
      fill: fill,
      fade: fade,
      word: null,
      state: "idle",
      progress: 0,
      shown: 0,
      hovered: false,
      breath: 0,
      visible: false
    }

    // Wire at creation (IK Interactable events are available immediately).
    interactable.onTriggerEnd.add(() => {
      if (slot.word !== null) this.onPinch(slot.word)
    })
    interactable.onHoverEnter.add(() => this.setHovered(slot, true))
    interactable.onHoverExit.add(() => this.setHovered(slot, false))
    return slot
  }

  // ─── Home / release ──────────────────────────────────────────────────────

  private homeSlot(slot: DotSlot, word: string): void {
    slot.word = word
    slot.so.name = "Dot_" + word
    slot.progress = 0
    slot.shown = 0
    slot.hovered = false
    slot.breath = 0
    slot.visible = false
    slot.state = "idle"
    const pending = this.pending.get(word)
    this.pending.delete(word)
    this.enterState(slot, pending !== undefined ? pending : "idle")
  }

  private releaseSlot(slot: DotSlot): void {
    this.tweens.cancel(dotKey(slot))
    slot.word = null
    slot.so.name = "DotPool_" + slot.index
    slot.state = "idle"
    slot.progress = 0
    slot.shown = 0
    slot.hovered = false
    slot.breath = 0
    slot.visible = false
    slot.fade.setOpacity(0)
    this.applyLook(slot)
    this.applyScale(slot)
    slot.so.enabled = false
  }

  private freeSlot(): DotSlot | null {
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i].word === null) return this.slots[i]
    }
    return null
  }

  // ─── Visuals ─────────────────────────────────────────────────────────────

  private fadeInDot(slot: DotSlot): void {
    if (slot.visible) return
    slot.visible = true
    slot.so.enabled = true
    faceCamera(slot.so)
    const fade = slot.fade
    const from = fade.opacity
    this.tweens.run(dotKey(slot), DOT_FADE_S, (k: number) => fade.setOpacity(from + (1 - from) * k), {
      ease: easeOutCubic
    })
  }

  private fadeOutDot(slot: DotSlot): void {
    const key = dotKey(slot)
    if (!slot.visible) {
      // Already hidden or already fading out.
      if (!this.tweens.isRunning(key)) {
        slot.fade.setOpacity(0)
        slot.so.enabled = false
      }
      return
    }
    slot.visible = false
    const fade = slot.fade
    const from = fade.opacity
    this.tweens.run(key, DOT_FADE_S, (k: number) => fade.setOpacity(from * (1 - k)), {
      ease: easeInCubic,
      onDone: () => {
        if (!slot.visible) slot.so.enabled = false
      }
    })
  }

  private applyLook(slot: DotSlot): void {
    const ivory = this.look.ivory
    const accent = this.look.accent
    const s = slot.state
    const selectable = s === "idle" || s === "next"
    const aimed = selectable && slot.visible && (slot.progress > 0 || slot.hovered)
    let ringColor: vec4
    let centreColor: vec4
    if (s === "disabled") {
      ringColor = withAlpha(ivory, DISABLED_RING_ALPHA)
      centreColor = withAlpha(ivory, DISABLED_CENTRE_ALPHA)
    } else if (aimed || s === "active") {
      ringColor = withAlpha(accent, AIMED_RING_ALPHA)
      centreColor = withAlpha(ivory, CENTRE_AIMED_ALPHA)
    } else if (s === "next") {
      ringColor = withAlpha(accent, Math.max(this.look.outlineAlpha, NEXT_RING_ALPHA_MIN))
      centreColor = withAlpha(ivory, CENTRE_ALPHA)
    } else {
      ringColor = withAlpha(ivory, this.look.outlineAlpha)
      centreColor = withAlpha(ivory, CENTRE_ALPHA)
    }
    slot.ring.borderColor = ringColor
    slot.centre.backgroundColor = centreColor
  }

  /** Visual scale = dwell growth (1 -> 2, eased) x quiet breathing (next only); fill = radial disc. */
  private applyScale(slot: DotSlot): void {
    const shown = clamp01(slot.shown)
    const grow = 1 + DOT_GROW * easeOutCubic(shown)
    const breath =
      slot.state === "next"
        ? 1 + (BREATH_AMPLITUDE * (1 - Math.cos((2 * Math.PI * slot.breath) / BREATH_PERIOD_S))) / 2
        : 1
    setUniformScale(slot.visual, grow * breath)

    if (shown <= 0.001) {
      if (slot.fillObj.enabled) slot.fillObj.enabled = false
    } else {
      if (!slot.fillObj.enabled) slot.fillObj.enabled = true
      slot.fillObj.getTransform().setLocalScale(new vec3(shown, shown, 1))
    }
  }

  private setHovered(slot: DotSlot, hovered: boolean): void {
    const next = hovered && this.isSelectable(slot)
    if (slot.hovered === next) return
    slot.hovered = next
    this.applyLook(slot)
  }
}
