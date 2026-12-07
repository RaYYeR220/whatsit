// WhatsitPetalWheelUI.ts — the six-petal answer wheel that blooms around a tagged object.
//
// Size reason (~615 lines): the six petals share one pose/tween/dwell state machine (bloom/fold
// stagger, pulse, current/aimed/filled outline, text fit) behind a 7-method API; splitting the
// choreography from the view would only pass the same PetalView arrays across files. The text-fit
// estimate already lives in WhatsitUIShared.
//
// Passive view: scripts push the petal list, the petal texts and the current petal;
// the module reports intent through `onPetalSelected` (pinch or gaze-dwell select,
// one code path). It never changes `current` itself.
//
// Geometry (plan ui_api note, sanctioned absolute placement): two 3-petal columns at
// local x = +/-(max(objectHalfWidthCm, 6) + 8), rows y = +8 / 0 / -8, z 0. Order:
// group(L,+8) use(R,+8) action(R,0) looks(R,-8) place(L,-8) goes_with(L,0).
// Outer rows are tilted 8 deg about local Z so the columns fan outward (bloom read).
//
// Hierarchy (root = this SceneObject, pose owned by scripts):
//   PetalWheelRoot
//   └ WheelHost                (Canvas, Hierarchy sorting; enabled only while shown)
//     └ Petal_<id> x6          (IK Interactable; pose/scale/opacity tweened)
//       ├ Plate                (12 x 6 outline capsule, z 0)
//       ├ Label                (standalone ElementContent, z +LAYER_Z)
//       ├ DwellBar             (sage progress bar, z +2*LAYER_Z)
//       └ Collider             (box collider behind the face)

import Event, {PublicApi} from "InteractionKit.lspkg/Utils/Event"
import {TextAlignment} from "UIKit.lspkg/Scripts/Components/Content/ElementContent"
import {ElementContent, RoundedRectangle, addContentToElement} from "./UIKitHelpers"
import {
  CanvasController,
  FadeSet,
  Interactable,
  LAYER_Z,
  TEXT_GLYPH_EM,
  TEXT_MIN_CM,
  UiTweens,
  WHATSIT_DIM_ALPHA,
  WHATSIT_IVORY,
  WHATSIT_OUTLINE_CM,
  WHATSIT_OUTLINE_OPACITY,
  WHATSIT_SAGE,
  WhatsitDwellTarget,
  child,
  clamp01,
  cmToTextSize,
  colorOr,
  easeInCubic,
  easeOutCubic,
  ensureCanvas,
  fitTextCm,
  makeDwellBar,
  makeOutlineRect,
  makePinchTarget,
  numOr,
  setContentColor,
  withAlpha
} from "./WhatsitUIShared"

// ─── Plan data / geometry ──────────────────────────────────────────────────

const MAX_PETALS = 6

/** Default ids/prompts (plan data) — also the build-time slot names `Petal_<id>`. */
const DEFAULT_PETALS: {id: string; prompt: string}[] = [
  {id: "group", prompt: "What group?"},
  {id: "use", prompt: "Used for?"},
  {id: "action", prompt: "What it does?"},
  {id: "looks", prompt: "Looks like?"},
  {id: "place", prompt: "Where is it?"},
  {id: "goes_with", prompt: "Goes with?"}
]

/** Slot i: column side (-1 = left, +1 = right) and row y (cm). */
const SLOT_SIDE = [-1, 1, 1, 1, -1, -1]
const SLOT_ROW_Y = [8, 8, 0, -8, -8, 0]

const MIN_HALF_WIDTH_CM = 6
const SLOT_GAP_CM = 8
const TILT_RAD = (8 * Math.PI) / 180

const PETAL_W = 12
const PETAL_H = 6
const LABEL_W = 11
const LABEL_H = 5
/** Horizontal text inset inside the label box (vertical inset 0). */
const LABEL_PAD_X = 0.3
const BAR_W = 8
const BAR_Y = -2.3
const DWELL_RADIUS_CM = 0.25 * (PETAL_W + PETAL_H) // 4.5

const CANVAS_MIN_W = 64
const CANVAS_H = 30

// ─── Look ──────────────────────────────────────────────────────────────────

const CURRENT_ALPHA = 0.95
const CURRENT_BORDER_CM = 0.18
const AIMED_ALPHA = 0.85
const FILLED_OUTLINE_BOOST = 0.2

// ─── Motion ────────────────────────────────────────────────────────────────

const BLOOM_S = 0.4
const BLOOM_STAGGER_S = 0.05
const FOLD_S = 0.35
const FOLDED_SCALE = 0.6
const PULSE_S = 0.25
const PULSE_SCALE = 1.05

// ─── Per-petal view ────────────────────────────────────────────────────────

type PetalView = {
  so: SceneObject
  plate: RoundedRectangle
  label: ElementContent
  fade: FadeSet
  setBar: (t: number) => void
  target: WhatsitDwellTarget
  /** Id this view is currently named for ("" = free). */
  id: string
  /** Petal index this view shows, -1 = pooled. */
  index: number
  hovered: boolean
  dwellAimed: boolean
  angleRad: number
  scale: number
  shownText: string
  shownSizeCm: number
}

@component
export class WhatsitPetalWheelUI extends BaseScriptComponent {
  @input @widget(new ColorWidget()) textColor: vec4 = new vec4(0.953, 0.918, 0.847, 1) // #F3EAD8
  @input @widget(new ColorWidget()) accentColor: vec4 = new vec4(0.725, 0.804, 0.698, 1) // #B9CDB2
  @input @widget(new SliderWidget(0, 1, 0.05)) outlineOpacity: number = 0.55
  @input petalTextSizeCm: number = 2.0

  private readonly petalSelectedEvent = new Event<{index: number; id: string}>()
  public readonly onPetalSelected: PublicApi<{index: number; id: string}> = this.petalSelectedEvent.publicApi()

  // Resolved inputs
  private textCol: vec4 = WHATSIT_IVORY
  private accentCol: vec4 = WHATSIT_SAGE
  private outlineAlpha: number = WHATSIT_OUTLINE_OPACITY
  private textSizeCm: number = 2.0

  // Built tree
  private built: boolean = false
  private tweens!: UiTweens
  private host!: SceneObject
  private canvas!: CanvasController
  private views: PetalView[] = []
  /** petal index -> view index (valid while a layout exists and the tree is built). */
  private viewOfPetal: number[] = []

  // Pushed state (plain fields; safe before onAwake, replayed by build)
  private petals: {id: string; prompt: string}[] = []
  private texts: string[] = []
  private currentIndex: number = -1
  private open: boolean = false
  private hasLayout: boolean = false
  private slotX: number = MIN_HALF_WIDTH_CM + SLOT_GAP_CM
  private slots: vec3[] = []
  private tilts: number[] = []

  onAwake(): void {
    this.textCol = colorOr(this.textColor, WHATSIT_IVORY)
    this.accentCol = colorOr(this.accentColor, WHATSIT_SAGE)
    this.outlineAlpha = numOr(this.outlineOpacity, WHATSIT_OUTLINE_OPACITY)
    this.textSizeCm = numOr(this.petalTextSizeCm, 2.0, 0.5)
    this.tweens = new UiTweens(this)

    this.build()
    this.built = true

    // Start hidden; then replay anything pushed before build.
    for (let v = 0; v < this.views.length; v++) this.views[v].fade.setOpacity(0)
    this.host.enabled = false
    if (this.open) this.applyShow()
  }

  // ─── Public API (plan ui_api, verbatim signatures) ─────────────────────

  public showPetalWheel(petals: {id: string; prompt: string}[], objectHalfWidthCm: number): void {
    if (!petals || !Array.isArray(petals) || petals.length === 0) {
      print("[WhatsitPetalWheelUI] showPetalWheel: empty or invalid petal list — ignored")
      return
    }
    if (petals.length > MAX_PETALS) {
      print("[WhatsitPetalWheelUI] showPetalWheel: " + petals.length + " petals; showing the first " + MAX_PETALS)
    }
    const n = Math.min(petals.length, MAX_PETALS)
    const list: {id: string; prompt: string}[] = []
    const seen: {[id: string]: boolean} = {}
    for (let i = 0; i < n; i++) {
      const p = petals[i]
      const id = p && typeof p.id === "string" && p.id.length > 0 ? p.id : "petal" + i
      const prompt = p && typeof p.prompt === "string" ? p.prompt : ""
      if (seen[id]) print("[WhatsitPetalWheelUI] showPetalWheel: duplicate petal id '" + id + "'")
      seen[id] = true
      list.push({id: id, prompt: prompt})
    }

    this.petals = list
    this.texts = []
    for (let i = 0; i < n; i++) this.texts.push("")
    this.currentIndex = -1
    this.computeSlots(numOr(objectHalfWidthCm, MIN_HALF_WIDTH_CM, 0))
    this.hasLayout = true
    this.open = true

    if (!this.built) return
    this.applyShow()
  }

  public hidePetalWheel(): void {
    if (!this.open) return
    this.open = false
    if (!this.built) return
    this.applyHide()
  }

  public setPetalText(index: number, text: string): void {
    if (typeof index !== "number" || !isFinite(index) || index < 0 || index >= this.petals.length || index % 1 !== 0) {
      print("[WhatsitPetalWheelUI] setPetalText: index " + index + " out of range (" + this.petals.length + " petals)")
      return
    }
    this.texts[index] = typeof text === "string" ? text : ""
    if (!this.built) return
    const view = this.viewForPetal(index)
    if (!view) return
    this.applyText(view)
    this.applyOutline(view)
  }

  public setCurrentPetal(index: number): void {
    const valid =
      typeof index === "number" && isFinite(index) && index % 1 === 0 && index >= 0 && index < this.petals.length
    this.currentIndex = valid ? index : -1
    if (!this.built) return
    for (let v = 0; v < this.views.length; v++) this.applyOutline(this.views[v])
  }

  public getPetalWorldPositions(): vec3[] {
    if (!this.hasLayout) return []
    const m = this.getSceneObject().getTransform().getWorldTransform()
    const out: vec3[] = []
    for (let i = 0; i < this.slots.length; i++) out.push(m.multiplyPoint(this.slots[i]))
    return out
  }

  public getDwellTargets(): WhatsitDwellTarget[] {
    const out: WhatsitDwellTarget[] = []
    if (!this.built || !this.open) return out
    for (let i = 0; i < this.petals.length; i++) {
      const view = this.viewForPetal(i)
      if (view) out.push(view.target)
    }
    return out
  }

  public isOpen(): boolean {
    return this.open
  }

  // ─── Build ─────────────────────────────────────────────────────────────

  private build(): void {
    this.host = child(this.getSceneObject(), "WheelHost")
    this.canvas = ensureCanvas(this.host, CANVAS_MIN_W, CANVAS_H)
    for (let v = 0; v < MAX_PETALS; v++) this.views.push(this.buildPetal(v))
  }

  private buildPetal(v: number): PetalView {
    const def = DEFAULT_PETALS[v]
    const so = child(this.host, "Petal_" + def.id)

    // Plate first (Canvas Hierarchy sorting = draw order), then content, then overlay.
    const plateObject = child(so, "Plate")
    const plate = makeOutlineRect(plateObject, PETAL_W, PETAL_H, {
      cornerRadius: PETAL_H / 2,
      borderColor: withAlpha(this.textCol, this.outlineAlpha),
      borderCm: WHATSIT_OUTLINE_CM
    })

    const labelObject = child(so, "Label", new vec3(0, 0, LAYER_Z))
    const label = addContentToElement(labelObject, {
      text: def.prompt,
      textSize: cmToTextSize(this.textSizeCm),
      sizeOverride: new vec2(LABEL_W, LABEL_H),
      textAlignment: TextAlignment.Center
    })
    label.wrapText = true
    // ElementContent's default padding (0.5 top/bottom, 0.8 sides) would leave a 4 cm box
    // and truncate the second line; the label cell IS the text box.
    label.padding = {top: 0, right: LABEL_PAD_X, bottom: 0, left: LABEL_PAD_X}
    setContentColor(label, withAlpha(this.textCol, WHATSIT_DIM_ALPHA))

    const setBar = makeDwellBar(so, BAR_W, BAR_Y, 2 * LAYER_Z, this.accentCol)

    const interactable: Interactable = makePinchTarget(so, PETAL_W, PETAL_H)

    const fade = new FadeSet()
    fade.add(plate, 1)
    fade.add(label, 1)

    const target: WhatsitDwellTarget = {
      id: "petal:" + def.id,
      sceneObject: so,
      radiusCm: DWELL_RADIUS_CM,
      dwellScale: 1,
      select: () => this.selectView(v),
      setProgress: (t: number) => this.setViewDwell(v, t)
    }

    const view: PetalView = {
      so: so,
      plate: plate,
      label: label,
      fade: fade,
      setBar: setBar,
      target: target,
      id: def.id,
      index: -1,
      hovered: false,
      dwellAimed: false,
      angleRad: 0,
      scale: 1,
      shownText: def.prompt,
      shownSizeCm: this.textSizeCm
    }

    // Wire at creation: pinch = select (same path as dwell), hover = highlight.
    interactable.onTriggerEnd.add(() => this.selectView(v))
    interactable.onHoverEnter.add(() => {
      view.hovered = true
      this.applyOutline(view)
    })
    interactable.onHoverExit.add(() => {
      view.hovered = false
      this.applyOutline(view)
    })

    return view
  }

  // ─── Show / hide ───────────────────────────────────────────────────────

  private computeSlots(objectHalfWidthCm: number): void {
    const x = Math.max(objectHalfWidthCm, MIN_HALF_WIDTH_CM) + SLOT_GAP_CM
    this.slotX = x
    this.slots = []
    this.tilts = []
    for (let i = 0; i < this.petals.length; i++) {
      const side = SLOT_SIDE[i]
      const y = SLOT_ROW_Y[i]
      this.slots.push(new vec3(side * x, y, 0))
      this.tilts.push(TILT_RAD * side * Math.sign(y))
    }
  }

  /** petal index -> view; existing slot named for the id first, else the first free slot. */
  private assignViews(): number[] {
    const n = this.petals.length
    const result: number[] = []
    const taken: boolean[] = []
    for (let v = 0; v < this.views.length; v++) taken.push(false)
    for (let i = 0; i < n; i++) {
      result.push(-1)
      for (let v = 0; v < this.views.length; v++) {
        if (!taken[v] && this.views[v].id === this.petals[i].id) {
          result[i] = v
          taken[v] = true
          break
        }
      }
    }
    for (let i = 0; i < n; i++) {
      if (result[i] >= 0) continue
      for (let v = 0; v < this.views.length; v++) {
        if (!taken[v]) {
          result[i] = v
          taken[v] = true
          break
        }
      }
    }
    return result
  }

  private applyShow(): void {
    this.tweens.cancel("fold")
    this.host.enabled = true
    this.canvas.setSize(new vec2(Math.max(CANVAS_MIN_W, 2 * (this.slotX + PETAL_W / 2 + 1)), CANVAS_H))

    this.viewOfPetal = this.assignViews()
    for (let v = 0; v < this.views.length; v++) {
      const view = this.views[v]
      this.tweens.cancel("bloom" + v)
      this.tweens.cancel("pulse" + v)
      view.index = -1
      view.hovered = false
      view.dwellAimed = false
      view.setBar(0)
    }

    for (let i = 0; i < this.petals.length; i++) {
      const v = this.viewOfPetal[i]
      const view = this.views[v]
      const id = this.petals[i].id
      view.index = i
      view.id = id
      view.so.name = "Petal_" + id
      view.target.id = "petal:" + id
      view.so.enabled = true
      this.applyText(view)
      this.applyOutline(view)

      const slot = this.slots[i]
      const tilt = this.tilts[i]
      this.setPose(view, vec3.zero(), FOLDED_SCALE, 0)
      view.fade.setOpacity(0)
      this.tweens.run(
        "bloom" + v,
        BLOOM_S,
        (k: number) => {
          this.setPose(
            view,
            new vec3(slot.x * k, slot.y * k, 0),
            FOLDED_SCALE + (1 - FOLDED_SCALE) * k,
            tilt * k
          )
          view.fade.setOpacity(k)
        },
        {delayS: i * BLOOM_STAGGER_S, ease: easeOutCubic}
      )
    }

    // Unused slots: non-contract name, hidden, free for the next show.
    for (let v = 0; v < this.views.length; v++) {
      const view = this.views[v]
      if (view.index >= 0) continue
      view.id = ""
      view.so.name = "PetalPool_" + v
      view.target.id = "petal:"
      view.fade.setOpacity(0)
      view.so.enabled = false
    }
  }

  private applyHide(): void {
    const folding: {view: PetalView; pos: vec3; scale: number; angle: number; opacity: number}[] = []
    for (let v = 0; v < this.views.length; v++) {
      const view = this.views[v]
      this.tweens.cancel("bloom" + v)
      this.tweens.cancel("pulse" + v)
      view.hovered = false
      view.dwellAimed = false
      view.setBar(0)
      this.applyOutline(view)
      if (view.index >= 0 && view.so.enabled) {
        folding.push({
          view: view,
          pos: view.so.getTransform().getLocalPosition(),
          scale: view.scale,
          angle: view.angleRad,
          opacity: view.fade.opacity
        })
      }
    }

    this.tweens.run(
      "fold",
      FOLD_S,
      (k: number) => {
        const r = 1 - k
        for (let j = 0; j < folding.length; j++) {
          const f = folding[j]
          this.setPose(
            f.view,
            new vec3(f.pos.x * r, f.pos.y * r, f.pos.z * r),
            f.scale + (FOLDED_SCALE - f.scale) * k,
            f.angle * r
          )
          f.view.fade.setOpacity(f.opacity * r)
        }
      },
      {
        ease: easeInCubic,
        onDone: () => {
          this.host.enabled = false
          // Hygiene: never leave a scaled transform behind once the tween is over.
          for (let j = 0; j < folding.length; j++) {
            this.setPose(folding[j].view, vec3.zero(), 1, 0)
          }
        }
      }
    )
  }

  private setPose(view: PetalView, pos: vec3, scale: number, angleRad: number): void {
    const t = view.so.getTransform()
    t.setLocalPosition(pos)
    t.setLocalScale(new vec3(scale, scale, scale))
    t.setLocalRotation(quat.angleAxis(angleRad, vec3.forward()))
    view.scale = scale
    view.angleRad = angleRad
  }

  // ─── Select / dwell ────────────────────────────────────────────────────

  /** The ONE select path: pinch (onTriggerEnd) and dwell select() both land here. */
  private selectView(v: number): void {
    const view = this.views[v]
    if (!view || !this.open || view.index < 0 || view.index >= this.petals.length) return
    const index = view.index
    const id = this.petals[index].id
    // Pulse before invoking: a subscriber that hides the wheel cancels it cleanly.
    this.pulse(v)
    this.petalSelectedEvent.invoke({index: index, id: id})
  }

  private pulse(v: number): void {
    if (this.tweens.isRunning("bloom" + v) || this.tweens.isRunning("fold")) return
    const view = this.views[v]
    this.tweens.run(
      "pulse" + v,
      PULSE_S,
      (k: number) => {
        const s = PULSE_SCALE + (1 - PULSE_SCALE) * k
        view.so.getTransform().setLocalScale(new vec3(s, s, s))
        view.scale = s
      },
      {ease: easeOutCubic}
    )
  }

  private setViewDwell(v: number, t: number): void {
    const view = this.views[v]
    if (!view) return
    const k = typeof t === "number" && isFinite(t) ? clamp01(t) : 0
    if (!this.open || view.index < 0) {
      view.setBar(0)
      if (view.dwellAimed) {
        view.dwellAimed = false
        this.applyOutline(view)
      }
      return
    }
    view.setBar(k)
    const aimed = k > 0
    if (aimed !== view.dwellAimed) {
      view.dwellAimed = aimed
      this.applyOutline(view)
    }
  }

  // ─── Look ──────────────────────────────────────────────────────────────

  private viewForPetal(index: number): PetalView | null {
    if (index < 0 || index >= this.viewOfPetal.length) return null
    const view = this.views[this.viewOfPetal[index]]
    return view && view.index === index ? view : null
  }

  private isFilled(index: number): boolean {
    const t = this.texts[index]
    return typeof t === "string" && t.trim().length > 0
  }

  private applyText(view: PetalView): void {
    const i = view.index
    if (i < 0 || i >= this.petals.length) return
    const filled = this.isFilled(i)
    const shown = filled ? this.texts[i].trim() : this.petals[i].prompt
    const cm = this.fitSizeCm(shown)
    if (shown !== view.shownText) {
      view.label.text = shown
      view.shownText = shown
    }
    if (cm !== view.shownSizeCm) {
      view.label.textSize = cmToTextSize(cm)
      view.shownSizeCm = cm
    }
    setContentColor(view.label, filled ? this.textCol : withAlpha(this.textCol, WHATSIT_DIM_ALPHA))
  }

  private applyOutline(view: PetalView): void {
    if (view.index < 0) return
    const isCurrent = view.index === this.currentIndex
    const aimed = view.hovered || view.dwellAimed
    let color: vec4
    let border = WHATSIT_OUTLINE_CM
    if (isCurrent) {
      color = withAlpha(this.accentCol, aimed ? 1 : CURRENT_ALPHA)
      border = CURRENT_BORDER_CM
    } else if (aimed) {
      color = withAlpha(this.accentCol, AIMED_ALPHA)
    } else if (this.isFilled(view.index)) {
      color = withAlpha(this.textCol, Math.min(1, this.outlineAlpha + FILLED_OUTLINE_BOOST))
    } else {
      color = withAlpha(this.textCol, this.outlineAlpha)
    }
    view.plate.borderColor = color
    view.plate.borderSize = border
  }

  /**
   * Plan size (petalTextSizeCm) when the string wraps into the label in <= 2 lines;
   * otherwise shrink in 0.1 cm steps (doctrine floor 1.2 cm) so it never spills out
   * of the capsule.
   */
  private fitSizeCm(text: string): number {
    // Shared estimate (WhatsitUIShared); spaces count as a full glyph here, as before.
    const base = this.textSizeCm
    const cm = fitTextCm(text, base, TEXT_MIN_CM, LABEL_W - 2 * LABEL_PAD_X, LABEL_H, TEXT_GLYPH_EM)
    return cm < 0 ? Math.min(base, TEXT_MIN_CM) : cm
  }
}
