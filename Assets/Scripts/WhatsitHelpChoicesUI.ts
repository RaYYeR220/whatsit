// WhatsitHelpChoicesUI.ts — the "Help me" sheet: a prompt line plus up to three choice cards.
//
// Size reason (~530 lines): prompt, three cards and Close share one show/hide/dim fade and one
// pinch + dwell select path (aim ring, dwell bar, wrong-dim); the text-fit estimate is shared in
// WhatsitUIShared.
//
// Passive view: renders the pushed prompt/choices, reports intent (onChoiceSelected,
// onCloseHelpChoices) and holds no domain state. It does not judge answers: a wrong
// choice stays open until scripts call markChoiceWrong (quiet dim) or hideHelpChoices.
// The root (HelpChoicesRoot) is posed by scripts in the near tray at ActionBarRoot's pose
// (the two are never co-visible); this module never writes the root's transform.
// Starts hidden.
//
// Layout (<= 33 x 12 cm, front = local +Z):
//   HelpChoicesHost (Canvas, Hierarchy sorting)
//     Plate      — outline plate 33 x 11.5, z 0
//     Content    — +LAYER_Z, helper flex column (pad 0.5, gap 0.8)
//       top row  (32 x 3.5): prompt (1.6 cm em, left, 28 cm wide) + Btn_HelpClose (3.5 cm Ghost, cancel icon)
//       card row (32 x 6):   HelpChoice_0..2 — UIKit Secondary Rectangle Buttons 10 x 6, gap 1.0
//   Each card carries its own overlay children at +2*LAYER_Z in front of its face
//   (installed Button visual is a flat RoundedRectangle on the Button object at local z 0;
//   the companion ElementContent sits at +0.05): an aimed ring (sage outline) and a dwell bar
//   just inside the bottom edge.
//
// Card text is 1.5 cm em in up to 2 lines; a label that would need more steps down by
// 0.1 cm (never below 1.2 cm, where 3 lines fit the card) instead of clipping.

import Event, {PublicApi} from "InteractionKit.lspkg/Utils/Event"
import {
  Button,
  ElementContent,
  FlexAlign,
  FlexJustify,
  RoundedRectangle,
  addButton,
  addIconButton,
  addRowText,
  flexColumn,
  flexRow
} from "./UIKitHelpers"
import {
  FadeSet,
  LAYER_Z,
  TEXT_MIN_CM,
  UiTweens,
  WHATSIT_DIM_ALPHA,
  WHATSIT_IVORY,
  WHATSIT_OUTLINE_OPACITY,
  WHATSIT_SAGE,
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
  numOr,
  setContentColor,
  withAlpha
} from "./WhatsitUIShared"
import type {WhatsitDwellTarget} from "./WhatsitUIShared"

const LOG = "[WhatsitHelpChoicesUI]"

// ─── Geometry (cm) ──────────────────────────────────────────────────────────
const PANEL_W = 33
const PANEL_H = 12
const PLATE_H = 11.5
const PLATE_RADIUS = 1.2
const PAD = 0.5
const COL_GAP = 0.8
const INNER_W = PANEL_W - 2 * PAD // 32

const TOP_ROW_H = 3.5
const CLOSE_SIZE = 3.5
const TOP_GAP = 0.5
const PROMPT_W = INNER_W - CLOSE_SIZE - TOP_GAP // 28
const PROMPT_PAD_LEFT = 0.4
const PROMPT_PAD_RIGHT = 0.2
const PROMPT_TEXT_CM = 1.6

const MAX_CHOICES = 3
const CARD_W = 10
const CARD_H = 6
const CARD_GAP = 1.0 // 3 * 10 + 2 * 1.0 = 32 = INNER_W
const CARD_RADIUS = 1.0
const CARD_PAD_X = 0.4
const CARD_PAD_TOP = 0.4
const CARD_PAD_BOTTOM = 0.6 // keeps the lowest text line clear of the dwell bar
const CARD_TEXT_CM = 1.5
const CARD_TEXT_W = CARD_W - 2 * CARD_PAD_X // 9.2
const CARD_TEXT_H = CARD_H - CARD_PAD_TOP - CARD_PAD_BOTTOM // 5.0

const DWELL_BAR_W = CARD_W - 2.4
const DWELL_BAR_Y = -CARD_H / 2 + 0.4
const AIM_RING_CM = 0.15

// ─── Dwell ──────────────────────────────────────────────────────────────────
const CARD_DWELL_RADIUS_CM = 4
const CLOSE_DWELL_RADIUS_CM = 2

// ─── Motion ─────────────────────────────────────────────────────────────────
const SHOW_S = 0.35
const HIDE_S = 0.3
const DIM_S = 0.3
const SHOW_FROM_SCALE = 0.94
const WRONG_OPACITY = 0.4
const HOST_KEY = "host"

type CardView = {
  so: SceneObject
  button: Button
  content: ElementContent
  ringObject: SceneObject
  ring: RoundedRectangle
  setBar: (t: number) => void
  target: WhatsitDwellTarget
}

@component
export class WhatsitHelpChoicesUI extends BaseScriptComponent {
  @input @widget(new ColorWidget()) textColor: vec4 = new vec4(0.953, 0.918, 0.847, 1) // #F3EAD8
  @input @widget(new ColorWidget()) accentColor: vec4 = new vec4(0.725, 0.804, 0.698, 1) // #B9CDB2
  @input @widget(new SliderWidget(0, 1, 0.05)) outlineOpacity: number = 0.55

  // Events (field initializers: subscribing before onAwake is valid).
  private readonly choiceSelectedEvent = new Event<{index: number; text: string}>()
  public readonly onChoiceSelected: PublicApi<{index: number; text: string}> = this.choiceSelectedEvent.publicApi()
  private readonly closeEvent = new Event<void>()
  public readonly onCloseHelpChoices: PublicApi<void> = this.closeEvent.publicApi()

  // Resolved inputs.
  private ink: vec4 = WHATSIT_IVORY
  private accent: vec4 = WHATSIT_SAGE
  private outlineAlpha: number = WHATSIT_OUTLINE_OPACITY

  private tweens: UiTweens | null = null
  private readonly fade: FadeSet = new FadeSet()
  private built: boolean = false

  // Built views.
  private host: SceneObject | null = null
  private promptContent: ElementContent | null = null
  private closeRingObject: SceneObject | null = null
  private closeRing: RoundedRectangle | null = null
  private closeTarget: WhatsitDwellTarget | null = null
  private cards: CardView[] = []
  private cardBase: number[] = [0, 0, 0]

  // Pushed state (replayed on build).
  private shown: boolean = false
  private prompt: string = ""
  private choices: string[] = []
  private wrong: boolean[] = [false, false, false]

  onAwake(): void {
    this.ink = colorOr(this.textColor, WHATSIT_IVORY)
    this.accent = colorOr(this.accentColor, WHATSIT_SAGE)
    this.outlineAlpha = numOr(this.outlineOpacity, WHATSIT_OUTLINE_OPACITY)
    this.tweens = new UiTweens(this)

    this.build()
    this.built = true

    // Start state: hidden (UIKit widgets on the disabled host initialize on first enable).
    this.fade.setOpacity(0)
    if (this.host) this.host.enabled = false

    // Replay anything pushed before build.
    this.applyContent(false)
    if (this.shown) this.animateIn()
  }

  // ─── Public API (contract) ────────────────────────────────────────────────

  public showHelpChoices(prompt: string, choices: string[]): void {
    const p = typeof prompt === "string" ? prompt : prompt == null ? "" : String(prompt)
    let list: string[] = []
    if (Array.isArray(choices)) {
      list = choices.map((c) => (typeof c === "string" ? c : c == null ? "" : String(c)))
    } else {
      print(`${LOG} showHelpChoices: choices is not an array; showing none`)
    }
    if (list.length > MAX_CHOICES) {
      print(`${LOG} showHelpChoices: ${list.length} choices given; showing the first ${MAX_CHOICES}`)
      list = list.slice(0, MAX_CHOICES)
    }

    const wasShown = this.shown
    this.prompt = p
    this.choices = list
    this.wrong = [false, false, false]
    this.shown = true
    if (!this.built) return

    // Already up: update in place (card changes fade). Hidden or hiding: set, then fade+scale in.
    this.applyContent(wasShown)
    if (!wasShown) this.animateIn()
  }

  public markChoiceWrong(index: number): void {
    if (typeof index !== "number" || !isFinite(index) || Math.floor(index) !== index || index < 0 || index >= MAX_CHOICES) {
      print(`${LOG} markChoiceWrong: index ${index} out of range; ignored`)
      return
    }
    if (index >= this.choices.length) {
      print(`${LOG} markChoiceWrong: no choice at index ${index} (${this.choices.length} shown); ignored`)
      return
    }
    if (this.wrong[index]) return
    this.wrong[index] = true
    if (!this.built) return

    const card = this.cards[index]
    if (!card) return
    this.setCardProgress(index, 0)
    card.button.inactive = true
    this.setCardBase(index, WRONG_OPACITY, this.shown)
  }

  public hideHelpChoices(): void {
    if (!this.shown) return
    this.shown = false
    if (!this.built) return
    this.resetAllProgress()
    this.animateOut()
  }

  public getDwellTargets(): WhatsitDwellTarget[] {
    const out: WhatsitDwellTarget[] = []
    if (!this.built || !this.shown) return out
    for (let i = 0; i < this.cards.length; i++) {
      if (this.isSelectable(i)) out.push(this.cards[i].target)
    }
    if (this.closeTarget) out.push(this.closeTarget)
    return out
  }

  // ─── Build ────────────────────────────────────────────────────────────────

  private build(): void {
    const root = this.getSceneObject()
    const host = child(root, "HelpChoicesHost")
    this.host = host
    ensureCanvas(host, PANEL_W, PANEL_H)

    // Layer 0: plate (created first — Canvas Hierarchy sorting draws it first).
    const plateObject = child(host, "Plate")
    const plate = makeOutlineRect(plateObject, PANEL_W, PLATE_H, {
      cornerRadius: PLATE_RADIUS,
      borderColor: withAlpha(this.ink, this.outlineAlpha)
    })
    this.fade.add(plate, 1)

    // Layer 1: content, one absolute +Z.
    const contentLayer = child(host, "Content", new vec3(0, 0, LAYER_Z))
    const column = flexColumn(contentLayer, PANEL_W, PLATE_H, {
      padX: PAD,
      padY: PAD,
      gap: COL_GAP,
      justify: FlexJustify.Center,
      align: FlexAlign.Center
    })

    // Top row: prompt + close.
    const topRow = flexRow(column, INNER_W, TOP_ROW_H, {
      gap: TOP_GAP,
      justify: FlexJustify.Start,
      align: FlexAlign.Center
    })
    const prompt = addRowText(topRow, "", "Body", PROMPT_W, TOP_ROW_H, "left")
    prompt.textSize = cmToTextSize(PROMPT_TEXT_CM)
    prompt.paddingTop = 0
    prompt.paddingBottom = 0
    prompt.paddingLeft = PROMPT_PAD_LEFT
    prompt.paddingRight = PROMPT_PAD_RIGHT
    prompt.wrapText = true
    setContentColor(prompt, withAlpha(this.ink, WHATSIT_DIM_ALPHA))
    this.fade.add(prompt, 1)
    this.promptContent = prompt

    this.buildClose(topRow)

    // Card row: three choice cards.
    const cardRow = flexRow(column, INNER_W, CARD_H, {
      gap: CARD_GAP,
      justify: FlexJustify.Center,
      align: FlexAlign.Center
    })
    for (let i = 0; i < MAX_CHOICES; i++) {
      this.cards.push(this.buildCard(cardRow, i))
    }
  }

  private buildClose(row: SceneObject): void {
    const cancelTex = requireAsset("../Icons/cancel.png") as Texture
    const close = addIconButton(row, cancelTex, CLOSE_SIZE, () => this.handleClose(), {
      variant: {style: "Ghost"}
    })
    const closeSo = close.button.getSceneObject()
    closeSo.name = "Btn_HelpClose"
    this.fade.add(close.button, 1)
    this.fade.add(close.content, 1)

    // Aimed highlight: a sage ring in front of the face, off at rest.
    const ringObject = child(closeSo, "AimRing", new vec3(0, 0, 2 * LAYER_Z))
    this.closeRing = makeOutlineRect(ringObject, CLOSE_SIZE, CLOSE_SIZE, {
      cornerRadius: CLOSE_SIZE / 2,
      borderColor: withAlpha(this.accent, 0.9),
      borderCm: AIM_RING_CM,
      fill: new vec4(0, 0, 0, 0)
    })
    ringObject.enabled = false
    this.closeRingObject = ringObject

    this.closeTarget = {
      id: "choice:close",
      sceneObject: closeSo,
      radiusCm: CLOSE_DWELL_RADIUS_CM,
      dwellScale: 1,
      select: () => this.handleClose(),
      setProgress: (t: number) => this.setCloseProgress(t)
    }
  }

  private buildCard(row: SceneObject, index: number): CardView {
    const built = addButton(row, "", CARD_W, CARD_H, () => this.handleChoice(index), {
      variant: {shape: "Rectangle", style: "Secondary"}
    })
    const button = built.button
    const content = built.content
    const so = button.getSceneObject()
    so.name = `HelpChoice_${index}`
    button.cornerRadius = CARD_RADIUS

    content.textSize = cmToTextSize(CARD_TEXT_CM)
    content.wrapText = true
    content.paddingLeft = CARD_PAD_X
    content.paddingRight = CARD_PAD_X
    content.paddingTop = CARD_PAD_TOP
    content.paddingBottom = CARD_PAD_BOTTOM
    setContentColor(content, this.ink)

    this.fade.add(button, 0)
    this.fade.add(content, 0)

    // Overlays (+2*LAYER_Z in front of the face): aimed ring, then the dwell bar.
    const ringObject = child(so, "AimRing", new vec3(0, 0, 2 * LAYER_Z))
    const ring = makeOutlineRect(ringObject, CARD_W, CARD_H, {
      cornerRadius: CARD_RADIUS,
      borderColor: withAlpha(this.accent, 0.9),
      borderCm: AIM_RING_CM,
      fill: new vec4(0, 0, 0, 0)
    })
    ringObject.enabled = false
    const setBar = makeDwellBar(so, DWELL_BAR_W, DWELL_BAR_Y, 2 * LAYER_Z, this.accent)

    const target: WhatsitDwellTarget = {
      id: `choice:${index}`,
      sceneObject: so,
      radiusCm: CARD_DWELL_RADIUS_CM,
      dwellScale: 1,
      select: () => this.handleChoice(index),
      setProgress: (t: number) => this.setCardProgress(index, t)
    }

    return {so, button, content, ringObject, ring, setBar, target}
  }

  // ─── Content ──────────────────────────────────────────────────────────────

  /** Push prompt + cards to the views. `animate` = fade card changes (panel already up). */
  private applyContent(animate: boolean): void {
    if (!this.built) return
    if (this.promptContent) {
      this.promptContent.textSize = cmToTextSize(this.fitOrLog(this.prompt, PROMPT_TEXT_CM, PROMPT_W - PROMPT_PAD_LEFT - PROMPT_PAD_RIGHT, TOP_ROW_H))
      this.promptContent.text = this.prompt
    }
    for (let i = 0; i < this.cards.length; i++) {
      const card = this.cards[i]
      this.setCardProgress(i, 0)
      if (i < this.choices.length) {
        const text = this.choices[i]
        card.content.textSize = cmToTextSize(this.fitOrLog(text, CARD_TEXT_CM, CARD_TEXT_W, CARD_TEXT_H))
        card.content.text = text
        card.button.inactive = this.wrong[i]
        this.setCardBase(i, this.wrong[i] ? WRONG_OPACITY : 1, animate)
      } else {
        // Missing card: fade out, not selectable, not a dwell target; clear its text once gone.
        card.button.inactive = true
        this.setCardBase(i, 0, animate, () => {
          card.content.text = ""
        })
      }
    }
  }

  private fitOrLog(text: string, startCm: number, areaW: number, areaH: number): number {
    // Shared estimate (WhatsitUIShared): ~0.5 em per glyph, ~0.3 em per space, ~1.25 em per line.
    const cm = fitTextCm(text, startCm, TEXT_MIN_CM, areaW, areaH)
    if (cm < 0) {
      print(`${LOG} text too long for its cell even at ${TEXT_MIN_CM} cm: "${text}"`)
      return TEXT_MIN_CM
    }
    return cm
  }

  /** Move a card's resting opacity (button face + label) to `target`, optionally over DIM_S. */
  private setCardBase(index: number, target: number, animate: boolean, onDone?: () => void): void {
    const card = this.cards[index]
    if (!card) return
    const key = `card${index}`
    const apply = (b: number) => {
      this.cardBase[index] = b
      this.fade.setBase(card.button, b)
      this.fade.setBase(card.content, b)
    }
    if (!animate || !this.tweens) {
      if (this.tweens) this.tweens.cancel(key)
      apply(target)
      if (onDone) onDone()
      return
    }
    const from = this.cardBase[index]
    this.tweens.run(key, DIM_S, (k: number) => apply(from + (target - from) * k), {
      ease: easeOutCubic,
      onDone: onDone
    })
  }

  private isSelectable(index: number): boolean {
    return this.built && this.shown && index >= 0 && index < this.choices.length && !this.wrong[index]
  }

  // ─── Intent (pinch and dwell share these) ─────────────────────────────────

  private handleChoice(index: number): void {
    if (!this.isSelectable(index)) return
    const text = this.choices[index]
    this.setCardProgress(index, 0)
    this.choiceSelectedEvent.invoke({index: index, text: text})
    // No self-hide: a wrong choice stays open; scripts decide (markChoiceWrong / hideHelpChoices).
  }

  private handleClose(): void {
    if (!this.built || !this.shown) return
    this.closeEvent.invoke()
    this.hideHelpChoices() // idempotent with the scripts' own hideHelpChoices
  }

  // ─── Dwell visuals ────────────────────────────────────────────────────────

  private setCardProgress(index: number, t: number): void {
    const card = this.cards[index]
    if (!card) return
    const k = this.isSelectable(index) ? clamp01(t) : 0
    card.setBar(k)
    const aimed = k > 0.001
    card.ringObject.enabled = aimed
    if (aimed) card.ring.borderColor = withAlpha(this.accent, 0.55 + 0.4 * k)
  }

  private setCloseProgress(t: number): void {
    if (!this.closeRingObject || !this.closeRing) return
    const k = this.built && this.shown ? clamp01(t) : 0
    const aimed = k > 0.001
    this.closeRingObject.enabled = aimed
    if (aimed) this.closeRing.borderColor = withAlpha(this.accent, 0.55 + 0.4 * k)
  }

  private resetAllProgress(): void {
    for (let i = 0; i < this.cards.length; i++) {
      const card = this.cards[i]
      card.setBar(0)
      card.ringObject.enabled = false
    }
    if (this.closeRingObject) this.closeRingObject.enabled = false
  }

  // ─── Show / hide motion ───────────────────────────────────────────────────

  private animateIn(): void {
    const host = this.host
    if (!host) return
    const tr = host.getTransform()
    host.enabled = true
    const from = this.fade.opacity
    const fromScale = SHOW_FROM_SCALE + (1 - SHOW_FROM_SCALE) * from
    if (!this.tweens) {
      tr.setLocalScale(vec3.one())
      this.fade.setOpacity(1)
      return
    }
    this.tweens.run(
      HOST_KEY,
      SHOW_S,
      (k: number) => {
        const s = fromScale + (1 - fromScale) * k
        tr.setLocalScale(new vec3(s, s, s))
        this.fade.setOpacity(from + (1 - from) * k)
      },
      {ease: easeOutCubic}
    )
  }

  private animateOut(): void {
    const host = this.host
    if (!host) return
    const tr = host.getTransform()
    const finish = () => {
      host.enabled = false
      tr.setLocalScale(vec3.one()) // rest at scale 1
    }
    const from = this.fade.opacity
    const fromScale = tr.getLocalScale().x
    if (!this.tweens || !host.enabled) {
      if (this.tweens) this.tweens.cancel(HOST_KEY)
      this.fade.setOpacity(0)
      finish()
      return
    }
    this.tweens.run(
      HOST_KEY,
      HIDE_S,
      (k: number) => {
        const s = fromScale + (SHOW_FROM_SCALE - fromScale) * k
        tr.setLocalScale(new vec3(s, s, s))
        this.fade.setOpacity(from * (1 - k))
      },
      {ease: easeInCubic, onDone: finish}
    )
  }
}
