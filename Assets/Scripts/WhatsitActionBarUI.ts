// WhatsitActionBarUI.ts — the one-handed action tray (~75 cm): Help me / I said it / Skip,
// with a small "Listening…" mic chip centred above the row.
//
// Size reason (~415 lines): three pinch + dwell buttons and the listening chip share one show/hide
// fade and one dwell-reset path.
//
// Passive view: it renders what Main pushes (shown/hidden, listening on/off) and reports
// intent through onHelpMe / onISaidIt / onSkip. It holds no domain state.
//
// Layout (local, front = +Z, centred on the root):
//   ActionBarHost (Canvas 32 x 9, fade + scale on show/hide)
//     Column 32 x 9 (gap 1, alignItems Center)
//       Item 9.5 x 3            — chip slot, always reserved (no reflow)
//         ListeningChip         — capsule outline plate (z 0)
//           ChipContent         — mic + "Listening…" (z +LAYER_Z)
//       Row 32 x 5 (gap 1.5, justify Center)
//         Btn_HelpMe | Btn_ISaidIt | Btn_Skip  (9.5 x 5, UIKit Secondary Rectangle)
//           AimRing  (+LAYER_Z)   — sage outline while dwell-aimed
//           DwellBar (+2*LAYER_Z) — sage progress bar near the bottom edge
//
// Depth: Secondary buttons use the flat RoundedRectangleVisual (face z 0, contentZOffset 0,
// companion label at +0.05). BaseButton keeps developer-owned children in the foreground of
// its Canvas, so the ring and bar draw after the label and sit in front of it in Z.

import Event, {PublicApi} from "InteractionKit.lspkg/Utils/Event"
import {IconLayout, TextAlignment} from "UIKit.lspkg/Scripts/Components/Content/ElementContent"
import {RoundedRectBlendMode} from "UIKit.lspkg/Scripts/Visuals/RoundedRectangle/RoundedRectangleTypes"
import {
  addButton,
  addContentToElement,
  Button,
  ElementContent,
  FlexAlign,
  flexChild,
  flexColumn,
  FlexJustify,
  flexRow,
  RoundedRectangle
} from "./UIKitHelpers"
import {
  child,
  clamp01,
  cmToTextSize,
  colorOr,
  easeInCubic,
  easeOutCubic,
  ensureCanvas,
  FadeSet,
  LAYER_Z,
  makeDwellBar,
  makeOutlineRect,
  numOr,
  setContentColor,
  UiTweens,
  WHATSIT_IVORY,
  WHATSIT_OUTLINE_OPACITY,
  WHATSIT_PLATE_FILL,
  WHATSIT_SAGE,
  WhatsitDwellTarget,
  withAlpha
} from "./WhatsitUIShared"

const LOG_TAG = "[WhatsitActionBarUI]"

// ─── Geometry (cm) ──────────────────────────────────────────────────────────
const BAR_W = 32
const BAR_H = 9
const ROW_GAP = 1
const CHIP_ROW_H = 3

const BTN_W = 9.5
const BTN_H = 5
const BTN_GAP = 1.5
const BTN_LABEL_CM = 1.5
const BTN_ICON_CM = 1.8
// Column content inside the 9.5 x 5 face: icon 1.8 + gap 0.2 + text cell 2.1 (>= 1.25 em).
const BTN_PADDING = {top: 0.4, right: 0.6, bottom: 0.5, left: 0.6}
const BTN_SPACING = 0.2
const BTN_DEFAULT_RADIUS = 0.5 // UIKit DEFAULT_BUTTON_CORNER_RADIUS (Rectangle)

// Chip: 9.5 wide (one button column) so mic + "Listening…" at 1.2 cm fits on one line.
const CHIP_W = 9.5
const CHIP_H = 3
const CHIP_TEXT_CM = 1.2
const CHIP_ICON_CM = 1.4
const CHIP_PADDING = {top: 0.4, right: 0.6, bottom: 0.4, left: 0.6}
const CHIP_SPACING = 0.3

// Dwell visuals on each button.
const DWELL_BAR_W = 7.5
const DWELL_BAR_Y = -2.1 // inside the bottom edge (-2.5), below the label's descenders
const AIM_RING_Z = LAYER_Z
const DWELL_BAR_Z = 2 * LAYER_Z
const AIM_ALPHA = 0.9
const AIM_RING_CM = 0.15

// ─── Motion ─────────────────────────────────────────────────────────────────
const SHOW_S = 0.35
const HIDE_S = 0.3
const CHIP_FADE_S = 0.25
const HIDDEN_SCALE = 0.94
const BREATH_PERIOD_S = 3.2 // 1.6 s up, 1.6 s down
const TWEEN_HOST = "host"
const TWEEN_CHIP = "chip"

@component
export class WhatsitActionBarUI extends BaseScriptComponent {
  @input @widget(new ColorWidget()) textColor: vec4 = new vec4(0.953, 0.918, 0.847, 1) // #F3EAD8
  @input @widget(new ColorWidget()) accentColor: vec4 = new vec4(0.725, 0.804, 0.698, 1) // #B9CDB2
  @input @widget(new SliderWidget(0, 1, 0.05)) outlineOpacity: number = 0.55

  // ─── Events (field initializers: subscribing before onAwake is valid) ─────
  private readonly helpMeEvent = new Event<void>()
  public readonly onHelpMe: PublicApi<void> = this.helpMeEvent.publicApi()
  private readonly iSaidItEvent = new Event<void>()
  public readonly onISaidIt: PublicApi<void> = this.iSaidItEvent.publicApi()
  private readonly skipEvent = new Event<void>()
  public readonly onSkip: PublicApi<void> = this.skipEvent.publicApi()

  // ─── Requested state (valid before build; replayed by onAwake) ────────────
  private wantVisible: boolean = false
  private listening: boolean = false

  // ─── Build state ──────────────────────────────────────────────────────────
  private built: boolean = false
  private visible: boolean = false
  private ink: vec4 = WHATSIT_IVORY
  private accent: vec4 = WHATSIT_SAGE
  private breathLow: number = 0.6
  private tweens!: UiTweens
  private fade: FadeSet = new FadeSet()
  private host!: SceneObject
  private chipNode!: SceneObject
  private chipPlate!: RoundedRectangle
  private chipContent!: ElementContent
  private chipAlpha: number = 0
  private breathTime: number = 0
  private targets: WhatsitDwellTarget[] = []

  onAwake(): void {
    this.ink = colorOr(this.textColor, WHATSIT_IVORY)
    this.accent = colorOr(this.accentColor, WHATSIT_SAGE)
    const outline = numOr(this.outlineOpacity, WHATSIT_OUTLINE_OPACITY)
    // Breathing floor tracks the resting outline alpha (0.55 -> 0.6), peak is 1.
    this.breathLow = Math.min(0.9, Math.max(0.4, outline + 0.05))

    this.tweens = new UiTweens(this)

    try {
      this.build()
    } catch (e) {
      print(LOG_TAG + " build failed: " + e)
      return
    }
    this.built = true
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())

    // Start state: hidden (UIKit widgets on the disabled host initialize on first enable).
    this.fade.setOpacity(0)
    this.host.getTransform().setLocalScale(vec3.one())
    this.host.enabled = false

    // Replay what public methods stored before build.
    this.applyListening(false)
    if (this.wantVisible) this.applyShow()
  }

  // ─── Public API (ui_api contract) ─────────────────────────────────────────

  public showActionBar(): void {
    this.wantVisible = true
    if (!this.built) return
    this.applyShow()
  }

  public hideActionBar(): void {
    this.wantVisible = false
    if (!this.built) return
    this.applyHide()
  }

  public setListening(on: boolean): void {
    const next = on === true
    if (this.built && next === this.listening) return
    this.listening = next
    if (!this.built) return
    this.applyListening(true)
  }

  public getDwellTargets(): WhatsitDwellTarget[] {
    if (!this.built || !this.visible) return []
    return this.targets.slice()
  }

  // ─── Build ────────────────────────────────────────────────────────────────

  private build(): void {
    const root = this.getSceneObject()
    const helpIcon = requireAsset("../Icons/help.png") as Texture
    const saidIcon = requireAsset("../Icons/check_circle.png") as Texture
    const skipIcon = requireAsset("../Icons/skip_next.png") as Texture
    const micIcon = requireAsset("../Icons/mic.png") as Texture

    this.host = child(root, "ActionBarHost")
    ensureCanvas(this.host, BAR_W, BAR_H)

    const column = flexColumn(this.host, BAR_W, BAR_H, {gap: ROW_GAP, align: FlexAlign.Center})

    // Chip slot first (top row), always laid out so the button row never moves.
    flexChild(column, {w: CHIP_W, h: CHIP_ROW_H}, (cell: SceneObject) => this.buildChip(cell, micIcon))

    const row = flexRow(column, BAR_W, BTN_H, {gap: BTN_GAP, justify: FlexJustify.Center, align: FlexAlign.Center})
    this.targets = [
      this.buildActionButton(row, "Help me", "Btn_HelpMe", helpIcon, "btn:help", 1, () => this.handleHelpMe()),
      this.buildActionButton(row, "I said it", "Btn_ISaidIt", saidIcon, "btn:said", 1.5, () => this.handleISaidIt()),
      this.buildActionButton(row, "Skip", "Btn_Skip", skipIcon, "btn:skip", 1.5, () => this.handleSkip())
    ]
  }

  private buildChip(cell: SceneObject, micIcon: Texture): void {
    this.chipNode = child(cell, "ListeningChip")

    // Plate first (Canvas sorting = Hierarchy), content one layer in front.
    this.chipPlate = makeOutlineRect(this.chipNode, CHIP_W, CHIP_H, {
      cornerRadius: CHIP_H / 2,
      borderColor: withAlpha(this.accent, 1),
      fill: WHATSIT_PLATE_FILL
    })
    // Runtime RoundedRectangle defaults to the opaque blend mode; the translucent fill and
    // the opacity fade need alpha blending.
    this.chipPlate.blendMode = RoundedRectBlendMode.Normal

    const contentObject = child(this.chipNode, "ChipContent", new vec3(0, 0, LAYER_Z))
    const ec = addContentToElement(contentObject, {
      text: "Listening…",
      leadingIcon: micIcon,
      textAlignment: TextAlignment.Center,
      textSize: cmToTextSize(CHIP_TEXT_CM),
      sizeOverride: new vec2(CHIP_W, CHIP_H)
    })
    ec.leadingIconSize = CHIP_ICON_CM
    ec.padding = CHIP_PADDING
    ec.spacing = CHIP_SPACING
    ec.wrapText = false // one line; never wrap-and-truncate the label away
    setContentColor(ec, this.ink)
    this.chipContent = ec

    // Chip visibility rides on the FadeSet base (host fade multiplies it).
    this.fade.add(this.chipPlate, 0)
    this.fade.add(this.chipContent, 0)
  }

  private buildActionButton(
    row: SceneObject,
    label: string,
    objectName: string,
    icon: Texture,
    dwellId: string,
    dwellScale: number,
    handler: () => void
  ): WhatsitDwellTarget {
    const made = addButton(row, label, BTN_W, BTN_H, handler, {
      variant: {shape: "Rectangle", style: "Secondary"},
      leadingIcon: icon
    })
    const button: Button = made.button
    const content: ElementContent = made.content
    const buttonObject = button.getSceneObject()
    buttonObject.name = objectName // LEAF/IK interactable contract name

    // Icon over label, set before the content builds (all setters are pre-init safe).
    content.iconLayout = IconLayout.Top
    content.leadingIconSize = BTN_ICON_CM
    content.textSize = cmToTextSize(BTN_LABEL_CM)
    content.padding = BTN_PADDING
    content.spacing = BTN_SPACING
    setContentColor(content, this.ink)

    this.fade.add(button, 1)
    this.fade.add(content, 1)

    // Aimed highlight: a sage outline over the button's own (theme) outline.
    const radius = button.cornerRadius
    const ringObject = child(buttonObject, "AimRing", new vec3(0, 0, AIM_RING_Z))
    const ring = makeOutlineRect(ringObject, BTN_W, BTN_H, {
      cornerRadius: typeof radius === "number" && isFinite(radius) && radius > 0 ? radius : BTN_DEFAULT_RADIUS,
      borderColor: withAlpha(this.accent, AIM_ALPHA),
      borderCm: AIM_RING_CM,
      fill: new vec4(0, 0, 0, 0)
    })
    ring.blendMode = RoundedRectBlendMode.Normal
    ringObject.enabled = false

    const setBar = makeDwellBar(buttonObject, DWELL_BAR_W, DWELL_BAR_Y, DWELL_BAR_Z, this.accent)

    return {
      id: dwellId,
      sceneObject: buttonObject,
      radiusCm: 0.25 * (BTN_W + BTN_H),
      dwellScale: dwellScale,
      select: handler, // same path as the pinch (onTriggerUp)
      setProgress: (t: number) => {
        const k = typeof t === "number" && isFinite(t) ? clamp01(t) : 0
        if (!isNull(ringObject)) ringObject.enabled = k > 0.001
        setBar(k)
      }
    }
  }

  // ─── Intent handlers (pinch and dwell share these) ────────────────────────

  private handleHelpMe(): void {
    if (!this.acceptsInput()) return
    this.helpMeEvent.invoke()
  }

  private handleISaidIt(): void {
    if (!this.acceptsInput()) return
    this.iSaidItEvent.invoke()
  }

  private handleSkip(): void {
    if (!this.acceptsInput()) return
    this.skipEvent.invoke()
  }

  private acceptsInput(): boolean {
    return this.built && this.visible
  }

  // ─── Show / hide ──────────────────────────────────────────────────────────

  private applyShow(): void {
    if (this.visible) return
    this.visible = true
    this.host.enabled = true
    const from = this.fade.opacity
    this.tweens.run(TWEEN_HOST, SHOW_S, (k: number) => this.setHostAlpha(from + (1 - from) * k), {
      ease: easeOutCubic,
      onDone: () => {
        this.fade.setOpacity(1)
        this.host.getTransform().setLocalScale(vec3.one())
      }
    })
  }

  private applyHide(): void {
    if (!this.visible) return // already hidden or hiding
    this.visible = false
    this.resetDwellProgress()
    const from = this.fade.opacity
    this.tweens.run(TWEEN_HOST, HIDE_S, (k: number) => this.setHostAlpha(from * (1 - k)), {
      ease: easeInCubic,
      onDone: () => {
        this.fade.setOpacity(0)
        this.host.enabled = false
        this.host.getTransform().setLocalScale(vec3.one())
      }
    })
  }

  private setHostAlpha(a: number): void {
    const k = clamp01(a)
    this.fade.setOpacity(k)
    const s = HIDDEN_SCALE + (1 - HIDDEN_SCALE) * k
    this.host.getTransform().setLocalScale(new vec3(s, s, s))
  }

  private resetDwellProgress(): void {
    for (let i = 0; i < this.targets.length; i++) {
      this.targets[i].setProgress(0)
    }
  }

  // ─── Listening chip ───────────────────────────────────────────────────────

  private applyListening(animate: boolean): void {
    const on = this.listening
    const to = on ? 1 : 0
    if (on) {
      this.chipNode.enabled = true
      this.breathTime = 0
      this.chipPlate.borderColor = withAlpha(this.accent, 1)
    }
    if (!animate || !this.host.enabled) {
      // Hidden tray: snap, so the state is simply there on the next show.
      this.tweens.cancel(TWEEN_CHIP)
      this.setChipAlpha(to)
      if (!on) this.chipNode.enabled = false
      return
    }
    const from = this.chipAlpha
    this.tweens.run(TWEEN_CHIP, CHIP_FADE_S, (k: number) => this.setChipAlpha(from + (to - from) * k), {
      ease: on ? easeOutCubic : easeInCubic,
      onDone: () => {
        if (!this.listening && !isNull(this.chipNode)) this.chipNode.enabled = false
      }
    })
  }

  private setChipAlpha(a: number): void {
    this.chipAlpha = clamp01(a)
    this.fade.setBase(this.chipPlate, this.chipAlpha)
    this.fade.setBase(this.chipContent, this.chipAlpha)
  }

  /** Quiet border breathing while listening and on screen. */
  private onUpdate(): void {
    if (!this.built || !this.listening || this.chipAlpha <= 0) return
    if (isNull(this.host) || !this.host.enabled || isNull(this.chipPlate)) return
    this.breathTime = (this.breathTime + getDeltaTime()) % BREATH_PERIOD_S
    const phase = (this.breathTime / BREATH_PERIOD_S) * Math.PI * 2
    const b = this.breathLow + (1 - this.breathLow) * (0.5 + 0.5 * Math.cos(phase))
    this.chipPlate.borderColor = withAlpha(this.accent, b)
  }
}
