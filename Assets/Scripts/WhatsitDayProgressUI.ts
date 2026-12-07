// WhatsitDayProgressUI.ts — small world-anchored "2 of 5 / today" count near the counter.
//
// Passive view: renders the pushed (found, total) pair and holds no domain state.
// The root (DayProgressRoot) is posed by scripts; this module never writes its transform.
// Visible from launch (one of the few things in view at a head-level launch).
//
// Layout: one Canvas host -> outline plate (z 0) -> content layer (+LAYER_Z) holding a
// helper flex column (alignItems Center): count line (3 cm em) over a dim "today" (1.6 cm em).
// Change cue: when `found` changes after the first set, the count's own ElementContent
// node scales 1.12 -> 1 over 0.3 s (StandaloneContentHandler writes only local x/y on that
// node, so the scale never fights the layout) while its colour eases accent -> text.

import {
  ElementContent,
  FlexAlign,
  FlexJustify,
  addColumnText,
  flexColumn
} from "./UIKitHelpers"
import {
  LAYER_Z,
  UiTweens,
  WHATSIT_DIM_ALPHA,
  WHATSIT_IVORY,
  WHATSIT_OUTLINE_OPACITY,
  WHATSIT_SAGE,
  child,
  cmToTextSize,
  colorOr,
  easeOutCubic,
  ensureCanvas,
  lerpColor,
  makeOutlineRect,
  numOr,
  setContentColor,
  withAlpha
} from "./WhatsitUIShared"

/** Plate size (cm). Plan said ~10x6; widened so "10 of 12" at 3 cm fits on one line. */
const PLATE_W = 12
const PLATE_H = 6.5
/** Count line: 3 cm em-square text in a 1.25 em tall cell. */
const COUNT_TEXT_CM = 3
const COUNT_CELL_H = 3.75
/** "today": 1.6 cm em-square text. */
const LABEL_TEXT_CM = 1.6
const LABEL_CELL_H = 2.0
const ROW_GAP = 0.15
/** Width budget: ~0.5 em per glyph; shrink (never below this) only past the cell width. */
const GLYPH_EM = 0.5
const MIN_TEXT_CM = 1.2
/** Tick: quiet 0.3 s settle from 1.12. */
const TICK_S = 0.3
const TICK_FROM_SCALE = 1.12
const TICK_KEY = "tick"

@component
export class WhatsitDayProgressUI extends BaseScriptComponent {
  @input @widget(new ColorWidget()) textColor: vec4 = new vec4(0.953, 0.918, 0.847, 1) // #F3EAD8
  @input @widget(new ColorWidget()) accentColor: vec4 = new vec4(0.725, 0.804, 0.698, 1) // #B9CDB2
  @input @widget(new SliderWidget(0, 1, 0.05)) outlineOpacity: number = 0.55

  private inkColor: vec4 = WHATSIT_IVORY
  private accentCol: vec4 = WHATSIT_SAGE
  private outlineAlpha: number = WHATSIT_OUTLINE_OPACITY

  private tweens: UiTweens | null = null
  private built: boolean = false

  private countContent: ElementContent | null = null
  private countNode: SceneObject | null = null

  // Pushed state (replayed on build).
  private hasProgress: boolean = false
  private found: number = 0
  private total: number = 0

  onAwake(): void {
    this.inkColor = colorOr(this.textColor, WHATSIT_IVORY)
    this.accentCol = colorOr(this.accentColor, WHATSIT_SAGE)
    this.outlineAlpha = numOr(this.outlineOpacity, WHATSIT_OUTLINE_OPACITY)
    this.tweens = new UiTweens(this)

    this.build()
    this.built = true

    // Replay whatever was pushed before build (or show "0 of 0"); no tick on replay.
    this.applyCount()
  }

  /**
   * Show `${found} of ${total}`. Values are clamped to non-negative integers.
   * A quiet 0.3 s tick plays only when `found` changes after the first set.
   */
  public setProgress(found: number, total: number): void {
    const f = WhatsitDayProgressUI.toCount(found)
    const t = WhatsitDayProgressUI.toCount(total)
    if (f === null || t === null) {
      print(`[WhatsitDayProgressUI] setProgress ignored: non-numeric input (${found}, ${total})`)
      return
    }
    const changed = this.hasProgress && f !== this.found
    this.found = f
    this.total = t
    this.hasProgress = true
    if (!this.built) return
    this.applyCount()
    if (changed) this.playTick()
  }

  // ─── Build ────────────────────────────────────────────────────────────────

  private build(): void {
    const root = this.getSceneObject()
    const host = child(root, "DayProgressHost")

    // Canvas first (Sorting = Hierarchy): plate, then content.
    try {
      ensureCanvas(host, PLATE_W, PLATE_H)
    } catch (e) {
      print(`[WhatsitDayProgressUI] Canvas unavailable (${e}); continuing with Z separation only`)
    }

    const plateNode = child(host, "Plate", new vec3(0, 0, 0))
    makeOutlineRect(plateNode, PLATE_W, PLATE_H, {
      borderColor: withAlpha(this.inkColor, this.outlineAlpha)
    })

    const layer = child(host, "Content", new vec3(0, 0, LAYER_Z))
    const column = flexColumn(layer, PLATE_W, PLATE_H, {
      gap: ROW_GAP,
      justify: FlexJustify.Center,
      align: FlexAlign.Center
    })

    const count = addColumnText(column, "0 of 0", "Title1", PLATE_W, COUNT_CELL_H, "center")
    count.textSize = cmToTextSize(COUNT_TEXT_CM)
    count.wrapText = false // single line always; the fit below keeps it inside the cell
    setContentColor(count, this.inkColor)
    this.countContent = count
    this.countNode = count.getSceneObject()

    const today = addColumnText(column, "today", "Body", PLATE_W, LABEL_CELL_H, "center")
    today.textSize = cmToTextSize(LABEL_TEXT_CM)
    today.wrapText = false
    setContentColor(today, withAlpha(this.inkColor, WHATSIT_DIM_ALPHA))
  }

  // ─── State -> visuals ─────────────────────────────────────────────────────

  private applyCount(): void {
    const ec = this.countContent
    if (!ec || isNull(ec)) return
    const value = `${this.found} of ${this.total}`
    // Fit: 3 cm unless the 0.5 em/glyph budget exceeds the cell width; never below 1.2 cm.
    const fitCm = PLATE_W / (GLYPH_EM * Math.max(1, value.length))
    const sizeCm = Math.max(MIN_TEXT_CM, Math.min(COUNT_TEXT_CM, fitCm))
    ec.textSize = cmToTextSize(sizeCm)
    ec.text = value
  }

  private playTick(): void {
    const node = this.countNode
    const ec = this.countContent
    if (!this.tweens || !node || isNull(node) || !ec || isNull(ec)) return
    const transform = node.getTransform()
    this.tweens.run(
      TICK_KEY,
      TICK_S,
      (k: number) => {
        const s = TICK_FROM_SCALE + (1 - TICK_FROM_SCALE) * k
        transform.setLocalScale(new vec3(s, s, 1))
        setContentColor(ec, lerpColor(this.accentCol, this.inkColor, k))
      },
      {
        ease: easeOutCubic,
        onDone: () => {
          if (!isNull(node)) transform.setLocalScale(vec3.one())
          if (!isNull(ec)) setContentColor(ec, this.inkColor)
        }
      }
    )
  }

  // ─── Utils ────────────────────────────────────────────────────────────────

  /** Non-negative integer, or null for non-finite / non-number input. */
  private static toCount(n: number): number | null {
    if (typeof n !== "number" || !isFinite(n)) return null
    return Math.max(0, Math.round(n))
  }
}
