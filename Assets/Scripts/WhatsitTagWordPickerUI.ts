// WhatsitTagWordPickerUI.ts — caregiver word picker (passive view).
//
// Size reason (~410 lines): the fixed 9-slot word pool and Cancel share one show/settle fade and
// the pinch handlers; one slot is too small to be its own file.
//
// Opened ~70 cm on gaze after the caregiver tags an object. Renders a 30 x 26 cm
// outline panel: "Pick its word", a fixed 3 x 3 grid of 8.5 x 4.5 cm word buttons
// (1.5 cm text) and a Cancel button (cancel icon). Pinch only (no dwell targets).
//
// Owns: its own visuals under TagWordPickerHost. Holds no domain state: it shows
// the words pushed via showTagWordPicker and reports intent through
// onTagWordPicked / onCloseTagWordPicker. Scripts own the root pose.
//
// Interactables (LEAF/IK names): TagWord_<word> on each shown word button,
// Btn_TagCancel on Cancel. Unused pool buttons are named TagWordPool_<i>.

import Event, {PublicApi} from "InteractionKit.lspkg/Utils/Event"
import {
  Button,
  ElementContent,
  FlexAlign,
  FlexJustify,
  addButton,
  addColumnText,
  flexColumn,
  flexRow
} from "./UIKitHelpers"
import {
  FadeSet,
  LAYER_Z,
  UiTweens,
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
  makeOutlineRect,
  numOr,
  setContentColor,
  withAlpha
} from "./WhatsitUIShared"

const LOG = "[WhatsitTagWordPickerUI]"

// ─── Geometry (cm) ─────────────────────────────────────────────────────────
const PANEL_W = 30
const PANEL_H = 26
const GAP = 0.8
const PAD_Y = 0.8
const GRID_COLS = 3
const GRID_ROWS = 3
const SLOT_COUNT = GRID_COLS * GRID_ROWS
const WORD_W = 8.5
const WORD_H = 4.5
/** 3 x 8.5 + 2 x 0.8 = 27.1 cm: the grid row width and the column's inner width. */
const GRID_W = GRID_COLS * WORD_W + (GRID_COLS - 1) * GAP
/** (30 - 27.1) / 2 = 1.45 cm side padding. */
const PAD_X = (PANEL_W - GRID_W) / 2
const TITLE_TEXT_CM = 1.8
const TITLE_H = 2.4
const WORD_TEXT_CM = 1.5
const CANCEL_W = 10
const CANCEL_H = 4.5
const CANCEL_ICON_CM = 2.0
// Column content: 2.4 + 3 x 4.5 + 4.5 = 20.4, + 4 gaps x 0.8 = 23.6 <= 26 - 2 x 0.8 = 24.4.

// ─── Motion ────────────────────────────────────────────────────────────────
const SHOW_S = 0.35
const HIDE_S = 0.3
const HIDDEN_SCALE = 0.94
const VIS_KEY = "visibility"

type WordSlot = {
  index: number
  button: Button
  content: ElementContent
  word: string | null
}

@component
export class WhatsitTagWordPickerUI extends BaseScriptComponent {
  @input @widget(new ColorWidget()) textColor: vec4 = new vec4(0.953, 0.918, 0.847, 1) // #F3EAD8
  @input @widget(new ColorWidget()) accentColor: vec4 = new vec4(0.725, 0.804, 0.698, 1) // #B9CDB2
  @input @widget(new SliderWidget(0, 1, 0.05)) outlineOpacity: number = 0.55

  // ─── Events (field initializers: subscribing before onAwake is valid) ────
  private readonly tagWordPickedEvent = new Event<{word: string}>()
  public readonly onTagWordPicked: PublicApi<{word: string}> = this.tagWordPickedEvent.publicApi()
  private readonly closeTagWordPickerEvent = new Event<void>()
  public readonly onCloseTagWordPicker: PublicApi<void> = this.closeTagWordPickerEvent.publicApi()

  // ─── Requested state (valid before build) ───────────────────────────────
  private built: boolean = false
  private wantVisible: boolean = false
  private requestedWords: string[] = []
  private showSerial: number = 0

  // ─── Resolved inputs ─────────────────────────────────────────────────────
  private ink: vec4 = new vec4(0.953, 0.918, 0.847, 1)
  private accent: vec4 = new vec4(0.725, 0.804, 0.698, 1)
  private outlineAlpha: number = WHATSIT_OUTLINE_OPACITY

  // ─── Built tree ──────────────────────────────────────────────────────────
  private tweens: UiTweens | null = null
  private readonly fade: FadeSet = new FadeSet()
  private host: SceneObject | null = null
  private slots: WordSlot[] = []
  private cancelContent: ElementContent | null = null

  onAwake(): void {
    this.ink = colorOr(this.textColor, WHATSIT_IVORY)
    this.accent = colorOr(this.accentColor, WHATSIT_SAGE)
    this.outlineAlpha = clamp01(numOr(this.outlineOpacity, WHATSIT_OUTLINE_OPACITY))
    this.tweens = new UiTweens(this)

    this.build()
    this.built = true

    // Start state: hidden.
    this.fade.setOpacity(0)
    if (this.host) this.host.enabled = false

    // Replay a show requested before build.
    if (this.wantVisible) this.applyShow()
  }

  // ─── Public API (contract) ───────────────────────────────────────────────

  /**
   * Show the picker with up to 9 words (first 9 unique non-empty words; extras are
   * logged and ignored). Unused grid cells stay reserved but invisible and not
   * selectable. An empty list shows only the title and Cancel.
   */
  public showTagWordPicker(words: string[]): void {
    if (!Array.isArray(words)) {
      print(LOG + " showTagWordPicker: words is not an array; ignored")
      return
    }
    const accepted: string[] = []
    const ignored: string[] = []
    for (let i = 0; i < words.length; i++) {
      const raw = words[i]
      if (typeof raw !== "string") {
        print(LOG + " showTagWordPicker: non-string entry at " + i + " skipped")
        continue
      }
      const word = raw.trim()
      if (word.length === 0) {
        print(LOG + " showTagWordPicker: empty word at " + i + " skipped")
        continue
      }
      if (accepted.indexOf(word) >= 0) {
        print(LOG + " showTagWordPicker: duplicate word '" + word + "' skipped")
        continue
      }
      if (accepted.length >= SLOT_COUNT) {
        ignored.push(word)
        continue
      }
      accepted.push(word)
    }
    if (ignored.length > 0) {
      print(LOG + " showTagWordPicker: only " + SLOT_COUNT + " words fit; ignored " + ignored.join(", "))
    }

    this.requestedWords = accepted
    this.wantVisible = true
    this.showSerial++
    if (!this.built) return
    this.applyShow()
  }

  /** Fade + scale out (0.3 s), then disable the host. Idempotent. */
  public hideTagWordPicker(): void {
    const wasWanted = this.wantVisible
    this.wantVisible = false
    if (!this.built) return
    const host = this.host
    const tweens = this.tweens
    if (!host || isNull(host) || !tweens) return
    if (!host.enabled) return
    if (!wasWanted) {
      // Already hiding; if somehow not, settle hidden now.
      if (!tweens.isRunning(VIS_KEY)) this.settleHidden()
      return
    }

    const fromOpacity = this.fade.opacity
    const fromScale = this.getHostScale()
    tweens.run(
      VIS_KEY,
      HIDE_S,
      (k: number) => {
        this.fade.setOpacity(fromOpacity * (1 - k))
        this.setHostScale(fromScale + (HIDDEN_SCALE - fromScale) * k)
      },
      {ease: easeInCubic, onDone: () => this.settleHidden()}
    )
  }

  // ─── Build ───────────────────────────────────────────────────────────────

  private build(): void {
    const root = this.getSceneObject()
    const host = child(root, "TagWordPickerHost")
    this.host = host

    // Depth by construction: Canvas (hierarchy sorting), plate first at z 0.
    ensureCanvas(host, PANEL_W, PANEL_H)
    const plate = makeOutlineRect(host, PANEL_W, PANEL_H, {
      borderColor: withAlpha(this.ink, this.outlineAlpha)
    })
    this.fade.add(plate, 1)

    // Content layer at one absolute +LAYER_Z.
    const contentLayer = child(host, "TagWordPickerContent", new vec3(0, 0, LAYER_Z))
    const column = flexColumn(contentLayer, PANEL_W, PANEL_H, {
      gap: GAP,
      padX: PAD_X,
      padY: PAD_Y,
      justify: FlexJustify.Center,
      align: FlexAlign.Center
    })

    // Title.
    const title = addColumnText(column, "Pick its word", "Title2", GRID_W, TITLE_H)
    title.textSize = cmToTextSize(TITLE_TEXT_CM)
    title.wrapText = false
    setContentColor(title, this.ink)
    this.fade.add(title, 1)

    // 3 x 3 word grid: fixed rows, pooled buttons (cells never reflow).
    for (let r = 0; r < GRID_ROWS; r++) {
      const row = flexRow(column, GRID_W, WORD_H, {
        gap: GAP,
        justify: FlexJustify.Center,
        align: FlexAlign.Center
      })
      row.name = "TagWordRow_" + r
      for (let c = 0; c < GRID_COLS; c++) {
        this.slots.push(this.buildWordSlot(row, r * GRID_COLS + c))
      }
    }

    // Cancel (cancel icon — the close icon did not import).
    let cancelIcon: Texture | undefined = undefined
    try {
      cancelIcon = requireAsset("../Icons/cancel.png") as Texture
    } catch (e) {
      print(LOG + " cancel icon missing; Cancel is text-only: " + e)
      cancelIcon = undefined
    }
    const cancel = addButton(column, "Cancel", CANCEL_W, CANCEL_H, () => this.handleCancel(), {
      variant: {shape: "Rectangle", style: "Secondary"},
      leadingIcon: cancelIcon
    })
    cancel.button.getSceneObject().name = "Btn_TagCancel"
    cancel.content.textSize = cmToTextSize(WORD_TEXT_CM)
    cancel.content.wrapText = false
    if (cancelIcon) cancel.content.leadingIconSize = CANCEL_ICON_CM
    setContentColor(cancel.content, this.ink)
    this.cancelContent = cancel.content
    this.fade.add(cancel.button, 1)
    this.fade.add(cancel.content, 1)
    cancel.button.onHoverEnter.add(() => this.tintContent(this.cancelContent, true))
    cancel.button.onHoverExit.add(() => this.tintContent(this.cancelContent, false))
  }

  private buildWordSlot(row: SceneObject, index: number): WordSlot {
    const built = addButton(row, "", WORD_W, WORD_H, () => this.handleWordPinch(index), {
      variant: {shape: "Rectangle", style: "Secondary"}
    })
    built.button.getSceneObject().name = "TagWordPool_" + index
    built.content.textSize = cmToTextSize(WORD_TEXT_CM)
    built.content.wrapText = false
    setContentColor(built.content, this.ink)
    // Unused until a show assigns a word: invisible and not selectable.
    built.button.inactive = true
    this.fade.add(built.button, 0)
    this.fade.add(built.content, 0)

    const slot: WordSlot = {index: index, button: built.button, content: built.content, word: null}
    built.button.onHoverEnter.add(() => {
      if (slot.word !== null) this.tintContent(slot.content, true)
    })
    built.button.onHoverExit.add(() => this.tintContent(slot.content, false))
    return slot
  }

  // ─── Show / hide internals ───────────────────────────────────────────────

  private applyShow(): void {
    const host = this.host
    const tweens = this.tweens
    if (!host || isNull(host) || !tweens) return

    this.applyWords(this.requestedWords)
    this.resetTints()

    if (!host.enabled) {
      this.fade.setOpacity(0)
      this.setHostScale(HIDDEN_SCALE)
      host.enabled = true
    }
    const fromOpacity = this.fade.opacity
    const fromScale = this.getHostScale()
    tweens.run(
      VIS_KEY,
      SHOW_S,
      (k: number) => {
        this.fade.setOpacity(fromOpacity + (1 - fromOpacity) * k)
        this.setHostScale(fromScale + (1 - fromScale) * k)
      },
      {
        ease: easeOutCubic,
        onDone: () => {
          this.fade.setOpacity(1)
          this.setHostScale(1)
        }
      }
    )
  }

  private applyWords(words: string[]): void {
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i]
      const word = i < words.length ? words[i] : null
      slot.word = word
      const so = slot.button.getSceneObject()
      if (word !== null) {
        so.name = "TagWord_" + word
        slot.content.text = word
        slot.button.inactive = false
        this.fade.setBase(slot.button, 1)
        this.fade.setBase(slot.content, 1)
      } else {
        so.name = "TagWordPool_" + i
        slot.content.text = ""
        slot.button.inactive = true
        this.fade.setBase(slot.button, 0)
        this.fade.setBase(slot.content, 0)
      }
    }
  }

  private settleHidden(): void {
    if (this.tweens) this.tweens.cancel(VIS_KEY)
    this.fade.setOpacity(0)
    const host = this.host
    if (host && !isNull(host)) host.enabled = false
    this.setHostScale(1) // hosts rest at scale 1
    this.resetTints()
  }

  // ─── Intent handlers (pinch only) ────────────────────────────────────────

  private handleWordPinch(index: number): void {
    if (!this.built || !this.wantVisible) return
    const slot = this.slots[index]
    if (!slot || slot.word === null) return
    const word = slot.word
    const serial = this.showSerial
    try {
      this.tagWordPickedEvent.invoke({word: word})
    } catch (e) {
      print(LOG + " onTagWordPicked handler threw: " + e)
    }
    // Self-hide unless a listener already hid or re-opened the picker.
    if (this.wantVisible && this.showSerial === serial) this.hideTagWordPicker()
  }

  private handleCancel(): void {
    if (!this.built || !this.wantVisible) return
    const serial = this.showSerial
    try {
      this.closeTagWordPickerEvent.invoke()
    } catch (e) {
      print(LOG + " onCloseTagWordPicker handler threw: " + e)
    }
    if (this.wantVisible && this.showSerial === serial) this.hideTagWordPicker()
  }

  // ─── Small helpers ───────────────────────────────────────────────────────

  /** Aimed = sage text; resting = ivory text. */
  private tintContent(ec: ElementContent | null, aimed: boolean): void {
    if (!ec || isNull(ec)) return
    setContentColor(ec, aimed ? this.accent : this.ink)
  }

  private resetTints(): void {
    for (let i = 0; i < this.slots.length; i++) this.tintContent(this.slots[i].content, false)
    this.tintContent(this.cancelContent, false)
  }

  private getHostScale(): number {
    const host = this.host
    if (!host || isNull(host)) return 1
    return host.getTransform().getLocalScale().x
  }

  private setHostScale(s: number): void {
    const host = this.host
    if (!host || isNull(host)) return
    host.getTransform().setLocalScale(new vec3(s, s, s))
  }
}
