// WhatsitSessionEndUI.ts — the short end-of-session card ("4 of 5 words today").
//
// Passive view: renders the counts it is given, holds no domain state. Scripts own
// the root pose (~100 cm on gaze) and the timing (show, then hide a few seconds
// later). Starts hidden. hideSessionEnd() fades out (0.6 s), disables the host,
// THEN fires onCloseSessionEnd exactly once per visible->hidden transition.
//
// Layout (24 x 10 cm): SessionEndHost (Canvas) -> Plate (outline rect, z 0)
//   -> Content (+LAYER_Z) -> Column flex: task_alt icon (2.6 cm) / count line
//   (2.4 cm, textColor) / 'Session complete' (1.6 cm, dim).

import Event, {PublicApi} from "InteractionKit.lspkg/Utils/Event"
import {
  FlexAlign,
  FlexJustify,
  FlexItem,
  FlexLayout,
  ElementContent,
  RoundedRectangle,
  addContentToElement,
  addColumnText,
  flexColumn,
  obj
} from "./UIKitHelpers"
import {
  ensureCanvas,
  makeOutlineRect,
  LAYER_Z,
  cmToTextSize,
  setContentColor,
  colorOr,
  numOr,
  withAlpha,
  lerpColor,
  UiTweens,
  FadeSet,
  easeOutCubic,
  easeInCubic,
  easeInOutSine,
  WHATSIT_IVORY,
  WHATSIT_SAGE,
  WHATSIT_OUTLINE_OPACITY,
  WHATSIT_DIM_ALPHA
} from "./WhatsitUIShared"

// ─── Geometry (cm) ─────────────────────────────────────────────────────────
const CARD_W = 24
const CARD_H = 10
const PAD = 0.6
const GAP = 0.25
const INNER_W = CARD_W - 2 * PAD // 22.8
const ICON_CM = 2.6
const COUNT_TEXT_CM = 2.4
const COUNT_CELL_H = 3.2 // ~1.33 em: one line of 2.4 cm text
const SUB_TEXT_CM = 1.6
const SUB_CELL_H = 2.2 // ~1.37 em: one line of 1.6 cm text
const MIN_TEXT_CM = 1.2
const GLYPH_EM = 0.5 // width budget per glyph, in em

// ─── Motion ────────────────────────────────────────────────────────────────
const SHOW_S = 0.5
const HIDE_S = 0.6
const ACCENT_SETTLE_S = 0.6
const FROM_SCALE = 0.94
const ACCENT_OUTLINE_ALPHA = 0.9
const KEY_VIS = "vis"
const KEY_ACCENT = "accent"

const SUBTITLE = "Session complete"

type Phase = "hidden" | "showing" | "shown" | "hiding"

@component
export class WhatsitSessionEndUI extends BaseScriptComponent {
  @input @widget(new ColorWidget()) textColor: vec4 = new vec4(0.953, 0.918, 0.847, 1) // #F3EAD8
  @input @widget(new ColorWidget()) accentColor: vec4 = new vec4(0.725, 0.804, 0.698, 1) // #B9CDB2
  @input @widget(new SliderWidget(0, 1, 0.05)) outlineOpacity: number = 0.55

  // Events are field initializers so subscribing before onAwake is valid.
  private readonly closeSessionEndEvent = new Event<void>()
  public readonly onCloseSessionEnd: PublicApi<void> = this.closeSessionEndEvent.publicApi()

  // Resolved inputs.
  private text: vec4 = WHATSIT_IVORY
  private accent: vec4 = WHATSIT_SAGE
  private outlineAlpha: number = WHATSIT_OUTLINE_OPACITY

  // Requested state (stored by public methods; replayed after build).
  private found: number = 0
  private total: number = 0
  private wantVisible: boolean = false

  // Built tree.
  private built: boolean = false
  private phase: Phase = "hidden"
  private hostScale: number = 1
  private tweens: UiTweens | null = null
  private fade: FadeSet = new FadeSet()
  private host: SceneObject | null = null
  private plate: RoundedRectangle | null = null
  private countEc: ElementContent | null = null
  private subEc: ElementContent | null = null
  private iconEc: ElementContent | null = null

  onAwake(): void {
    this.text = colorOr(this.textColor, WHATSIT_IVORY)
    this.accent = colorOr(this.accentColor, WHATSIT_SAGE)
    this.outlineAlpha = numOr(this.outlineOpacity, WHATSIT_OUTLINE_OPACITY)
    this.tweens = new UiTweens(this)

    this.build()
    this.built = true

    // Start state: hidden.
    this.fade.setOpacity(0)
    this.setHostScale(1)
    if (this.host) this.host.enabled = false
    this.phase = "hidden"

    // Replay anything requested before build.
    this.applyCountText()
    if (this.wantVisible) this.startShow()
  }

  // ─── Public API (contract) ───────────────────────────────────────────────

  /** Show the card with `${found} of ${total} words today`; fades + scales in (~0.5 s). */
  public showSessionEnd(found: number, total: number): void {
    if (typeof found !== "number" || typeof total !== "number" || !isFinite(found) || !isFinite(total)) {
      print("[WhatsitSessionEndUI] showSessionEnd ignored: non-numeric counts (" + found + ", " + total + ")")
      return
    }
    this.found = Math.max(0, Math.round(found))
    this.total = Math.max(0, Math.round(total))
    this.wantVisible = true
    if (!this.built) return
    this.applyCountText()
    this.startShow()
  }

  /**
   * Fade out (0.6 s), disable the host, then fire onCloseSessionEnd. No-op (and no
   * event) when already hidden or already hiding.
   */
  public hideSessionEnd(): void {
    this.wantVisible = false
    if (!this.built) return
    if (this.phase === "hidden" || this.phase === "hiding") return
    this.startHide()
  }

  // ─── Build ───────────────────────────────────────────────────────────────

  private build(): void {
    const root = this.getSceneObject()
    const host = obj(root, "SessionEndHost")
    this.host = host

    // Depth by construction: Canvas (Hierarchy sorting) on the host, plate first at
    // z 0, then the content layer at +LAYER_Z.
    ensureCanvas(host, CARD_W, CARD_H)

    const plateObject = obj(host, "Plate", new vec3(0, 0, 0))
    this.plate = makeOutlineRect(plateObject, CARD_W, CARD_H, {borderColor: this.restOutline()})
    this.fade.add(this.plate, 1)

    const content = obj(host, "Content", new vec3(0, 0, LAYER_Z))
    const column = flexColumn(content, CARD_W, CARD_H, {
      gap: GAP,
      padX: PAD,
      padY: PAD,
      justify: FlexJustify.Center,
      align: FlexAlign.Center
    })

    // 1) task_alt icon — standalone icon-only ElementContent, FlexItem on its own
    //    host (same R1 / no-naked-item structure as addColumnText).
    let icon: Texture | null = null
    try {
      icon = requireAsset("../Icons/task_alt.png") as Texture
    } catch (e) {
      icon = null
      print("[WhatsitSessionEndUI] task_alt icon failed to load; card renders text-only")
    }
    if (icon) {
      this.iconEc = this.addIconCell(column, icon, ICON_CM)
      this.fade.add(this.iconEc, 1)
    }

    // 2) Count line — 2.4 cm, textColor, single line.
    const countEc = addColumnText(column, this.composeCount(), "Title1", INNER_W, COUNT_CELL_H, "center")
    countEc.textSize = cmToTextSize(COUNT_TEXT_CM)
    countEc.wrapText = false
    countEc.padding = {top: 0, right: 0, bottom: 0, left: 0}
    setContentColor(countEc, this.text)
    this.countEc = countEc
    this.fade.add(countEc, 1)

    // 3) 'Session complete' — 1.6 cm, dim.
    const subEc = addColumnText(column, SUBTITLE, "Body", INNER_W, SUB_CELL_H, "center")
    subEc.textSize = cmToTextSize(SUB_TEXT_CM)
    subEc.wrapText = false
    subEc.padding = {top: 0, right: 0, bottom: 0, left: 0}
    setContentColor(subEc, withAlpha(this.text, WHATSIT_DIM_ALPHA))
    this.subEc = subEc
    this.fade.add(subEc, 1)
  }

  private addIconCell(column: SceneObject, icon: Texture, sizeCm: number): ElementContent {
    const cell = obj(column, "IconCell")
    const iconHost = obj(cell, "TaskAltIcon")
    const ec = addContentToElement(iconHost, {
      leadingIcon: icon,
      sizeOverride: new vec2(sizeCm, sizeCm)
    })
    ec.leadingIconSize = sizeCm
    ec.padding = {top: 0, right: 0, bottom: 0, left: 0}

    const item = iconHost.createComponent(FlexItem.getTypeName()) as FlexItem
    item.overrideWidth = sizeCm
    item.overrideHeight = sizeCm
    item.flexGrow = 0
    item.flexShrink = 0
    const columnFlex = column.getComponent(FlexLayout.getTypeName()) as FlexLayout | null
    if (columnFlex) columnFlex.addItems([item])
    return ec
  }

  // ─── Content ─────────────────────────────────────────────────────────────

  private composeCount(): string {
    return `${this.found} of ${this.total} words today`
  }

  /** Writes the count line; shrinks the text (never below 1.2 cm) only if a long count would overflow the cell. */
  private applyCountText(): void {
    const ec = this.countEc
    if (!ec || isNull(ec)) return
    const value = this.composeCount()
    const fitCm = INNER_W / (GLYPH_EM * Math.max(1, value.length))
    const cm = Math.max(MIN_TEXT_CM, Math.min(COUNT_TEXT_CM, fitCm))
    ec.text = value
    ec.textSize = cmToTextSize(cm)
  }

  // ─── Visibility ──────────────────────────────────────────────────────────

  private startShow(): void {
    const host = this.host
    const tweens = this.tweens
    if (!host || isNull(host) || !tweens) return
    const was = this.phase
    host.enabled = true
    if (was === "shown" || was === "showing") return

    // From hidden: fade 0 -> 1, scale 0.94 -> 1. From a running hide: resume from
    // the current opacity/scale; replacing the KEY_VIS tween drops the hide's
    // onDone, so no close event fires.
    this.phase = "showing"
    const a0 = was === "hiding" ? this.fade.opacity : 0
    const s0 = was === "hiding" ? this.hostScale : FROM_SCALE
    tweens.run(
      KEY_VIS,
      SHOW_S,
      (k: number) => {
        this.fade.setOpacity(a0 + (1 - a0) * k)
        this.setHostScale(s0 + (1 - s0) * k)
      },
      {
        ease: easeOutCubic,
        onDone: () => {
          this.fade.setOpacity(1)
          this.setHostScale(1)
          this.phase = "shown"
        }
      }
    )

    // Completion accent: the outline arrives sage, then settles to the resting ivory.
    const plate = this.plate
    if (plate && !isNull(plate)) {
      const from = withAlpha(this.accent, ACCENT_OUTLINE_ALPHA)
      const to = this.restOutline()
      plate.borderColor = from
      tweens.run(
        KEY_ACCENT,
        ACCENT_SETTLE_S,
        (k: number) => {
          if (!isNull(plate)) plate.borderColor = lerpColor(from, to, k)
        },
        {delayS: SHOW_S, ease: easeInOutSine}
      )
    }
  }

  private startHide(): void {
    const tweens = this.tweens
    if (!tweens) return
    this.phase = "hiding"
    tweens.cancel(KEY_ACCENT)
    if (this.plate && !isNull(this.plate)) this.plate.borderColor = this.restOutline()

    const a0 = this.fade.opacity
    const s0 = this.hostScale
    tweens.run(
      KEY_VIS,
      HIDE_S,
      (k: number) => {
        this.fade.setOpacity(a0 * (1 - k))
        this.setHostScale(s0 + (FROM_SCALE - s0) * k)
      },
      {ease: easeInCubic, onDone: () => this.finishHide()}
    )
  }

  private finishHide(): void {
    this.fade.setOpacity(0)
    this.setHostScale(1)
    if (this.host && !isNull(this.host)) this.host.enabled = false
    this.phase = "hidden"
    this.closeSessionEndEvent.invoke()
  }

  // ─── Utilities ───────────────────────────────────────────────────────────

  private restOutline(): vec4 {
    return withAlpha(this.text, this.outlineAlpha)
  }

  private setHostScale(s: number): void {
    this.hostScale = s
    const host = this.host
    if (!host || isNull(host)) return
    host.getTransform().setLocalScale(new vec3(s, s, s))
  }
}
