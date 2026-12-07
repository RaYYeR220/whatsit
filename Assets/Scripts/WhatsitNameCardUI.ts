// WhatsitNameCardUI.ts — the "What's it called?" naming card.
//
// Passive view: renders what Main pushes (heard line, hint line + kind), reports
// nothing (no events, no interactables, no dwell targets). Scripts own the root pose;
// this module only builds under its own host and fades/scales that host.
//
// Layout (30 x 14 cm, centred on the root, front = local +Z):
//   NameCardHost (Canvas, Hierarchy sorting) + outline plate (z 0)
//     Content (+LAYER_Z)
//       Column flex 30 x 14, padding 1 -> inner 28 x 12, gap 0.5, alignItems Stretch
//         TitleRow  3.1 cm : "What's it called?"        2.4 cm em, textColor, 1 line
//         HeardRow  2.1 cm : I heard: "<t>"            1.6 cm em, textColor
//         HintRow   5.8 cm : [icon 2 cm] hint text      1.5 cm em, accentColor, wraps <= 3 lines
//   Row budget at ~1.25 em per line: 3.0 / 2.0 / 5.625 cm needed -> 3.1 / 2.1 / 5.8 + 2 gaps = 12.0.
//   Rows are fixed-size: an empty state is `text = ""` (+ no icon), never a disabled cell.

import {
  ElementContent,
  RoundedRectangle,
  addColumnText,
  flexColumn
} from "./UIKitHelpers"
import {
  CanvasController,
  FadeSet,
  LAYER_Z,
  UiTweens,
  WHATSIT_IVORY,
  WHATSIT_OUTLINE_OPACITY,
  WHATSIT_SAGE,
  child,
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

const CARD_W = 30
const CARD_H = 14
const CARD_PAD = 1
const ROW_GAP = 0.5
const INNER_W = CARD_W - 2 * CARD_PAD // 28

const TITLE_TEXT = "What's it called?"
const TITLE_CM = 2.4
const TITLE_ROW_H = 3.1
const HEARD_CM = 1.6
const HEARD_ROW_H = 2.1
const HINT_CM = 1.5
const HINT_ROW_H = 5.8
const HINT_ICON_CM = 2.0
const HINT_ICON_GAP = 0.6
const TEXT_PAD_X = 0.3

const SHOW_S = 0.35
const HIDE_S = 0.3
const HIDDEN_SCALE = 0.94
const VIS_KEY = "vis"

@component
export class WhatsitNameCardUI extends BaseScriptComponent {
  @input @widget(new ColorWidget()) textColor: vec4 = new vec4(0.953, 0.918, 0.847, 1) // #F3EAD8
  @input @widget(new ColorWidget()) accentColor: vec4 = new vec4(0.725, 0.804, 0.698, 1) // #B9CDB2
  @input @widget(new SliderWidget(0, 1, 0.05)) outlineOpacity: number = 0.55

  // ─── Pushed state (valid before build; replayed by build) ─────────────────
  private visible: boolean = false
  private heardText: string = ""
  private hintText: string = ""
  private hintKind: string = ""

  // ─── Built tree ───────────────────────────────────────────────────────────
  private built: boolean = false
  private tweens: UiTweens | null = null
  private fade: FadeSet = new FadeSet()
  private host: SceneObject | null = null
  private canvas: CanvasController | null = null
  private plate: RoundedRectangle | null = null
  private titleEc: ElementContent | null = null
  private heardEc: ElementContent | null = null
  private hintEc: ElementContent | null = null
  private lightbulbTex: Texture | null = null
  private volumeUpTex: Texture | null = null

  onAwake(): void {
    const ink = colorOr(this.textColor, WHATSIT_IVORY)
    const accent = colorOr(this.accentColor, WHATSIT_SAGE)
    const outlineA = numOr(this.outlineOpacity, WHATSIT_OUTLINE_OPACITY)

    this.tweens = new UiTweens(this)
    this.loadIcons()
    this.build(ink, accent, outlineA)
    this.built = true

    // Replay anything pushed before build.
    this.applyHeard()
    this.applyHint()

    // Start state: hidden.
    this.fade.setOpacity(0)
    this.host!.getTransform().setLocalScale(vec3.one())
    this.host!.enabled = false
    if (this.visible) {
      this.animateIn()
    }
  }

  // ─── Public API (plan ui_api, verbatim signatures) ────────────────────────

  public showNameCard(): void {
    this.visible = true
    if (!this.built) return
    this.animateIn()
  }

  public hideNameCard(): void {
    this.visible = false
    if (!this.built) return
    this.animateOut()
  }

  public setHeard(text: string): void {
    this.heardText = typeof text === "string" ? text : ""
    if (!this.built) return
    this.applyHeard()
  }

  public setHint(text: string, kind: string): void {
    this.hintText = typeof text === "string" ? text : ""
    this.hintKind = typeof kind === "string" ? kind.trim().toLowerCase() : ""
    if (!this.built) return
    this.applyHint()
  }

  public isVisible(): boolean {
    return this.visible
  }

  // ─── Build ────────────────────────────────────────────────────────────────

  private loadIcons(): void {
    try {
      this.lightbulbTex = requireAsset("../Icons/lightbulb.png") as Texture
    } catch (e) {
      this.lightbulbTex = null
      print("[WhatsitNameCardUI] lightbulb icon missing; hint shows text only")
    }
    try {
      this.volumeUpTex = requireAsset("../Icons/volume_up.png") as Texture
    } catch (e) {
      this.volumeUpTex = null
      print("[WhatsitNameCardUI] volume_up icon missing; hint shows text only")
    }
  }

  private build(ink: vec4, accent: vec4, outlineA: number): void {
    const root = this.getSceneObject()
    const host = child(root, "NameCardHost")
    this.host = host

    // Depth by construction: Canvas (Hierarchy sorting) -> plate first (z 0) -> content (+LAYER_Z).
    this.canvas = ensureCanvas(host, CARD_W, CARD_H)
    this.plate = makeOutlineRect(host, CARD_W, CARD_H, {borderColor: withAlpha(ink, outlineA)})
    this.fade.add(this.plate, 1)

    const content = child(host, "Content", new vec3(0, 0, LAYER_Z))
    const column = flexColumn(content, CARD_W, CARD_H, {padX: CARD_PAD, padY: CARD_PAD, gap: ROW_GAP})

    // Title — one line, never empty.
    const title = addColumnText(column, TITLE_TEXT, "Title1", INNER_W, TITLE_ROW_H, "left")
    this.styleText(title, TITLE_CM, ink)
    title.wrapText = false
    this.nameCell(title, "TitleRow")
    this.titleEc = title
    this.fade.add(title, 1)

    // Heard line — '' renders as an empty (still allocated) row.
    const heard = addColumnText(column, "", "Body", INNER_W, HEARD_ROW_H, "left")
    this.styleText(heard, HEARD_CM, ink)
    this.nameCell(heard, "HeardRow")
    this.heardEc = heard
    this.fade.add(heard, 1)

    // Hint line — leading icon by kind, wraps up to 3 lines in a fixed row.
    const hint = addColumnText(column, "", "Body", INNER_W, HINT_ROW_H, "left")
    this.styleText(hint, HINT_CM, accent)
    hint.wrapText = true
    hint.leadingIconSize = HINT_ICON_CM
    hint.spacing = HINT_ICON_GAP
    this.nameCell(hint, "HintRow")
    this.hintEc = hint
    this.fade.add(hint, 1)

    print("[WhatsitNameCardUI] built (hidden)")
  }

  /** Plan size (em-square cm), zero vertical padding (rows are budgeted per line), colour override. */
  private styleText(ec: ElementContent, cm: number, color: vec4): void {
    ec.textSize = cmToTextSize(cm)
    ec.padding = {top: 0, right: TEXT_PAD_X, bottom: 0, left: TEXT_PAD_X}
    setContentColor(ec, color)
  }

  /** Readable Hierarchy names for the helper's "ColText" cells. */
  private nameCell(ec: ElementContent, name: string): void {
    const cell = ec.getSceneObject().getParent()
    if (cell && !isNull(cell)) cell.name = name
  }

  // ─── State application ───────────────────────────────────────────────────

  private applyHeard(): void {
    if (!this.heardEc) return
    const t = this.heardText.trim()
    this.heardEc.text = t === "" ? "" : `I heard: "${t}"`
  }

  private applyHint(): void {
    if (!this.hintEc) return
    const t = this.hintText.trim()
    if (t === "") {
      this.hintEc.text = ""
      this.hintEc.leadingIcon = null
      return
    }
    this.hintEc.leadingIcon = this.iconForKind(this.hintKind)
    this.hintEc.text = t
  }

  private iconForKind(kind: string): Texture | null {
    switch (kind) {
      case "words":
      case "sound":
        return this.lightbulbTex
      case "listen":
        return this.volumeUpTex
      default:
        return null
    }
  }

  // ─── Motion ───────────────────────────────────────────────────────────────

  private animateIn(): void {
    if (!this.host || !this.tweens) return
    const tr = this.host.getTransform()
    if (!this.host.enabled) {
      this.fade.setOpacity(0)
      tr.setLocalScale(new vec3(HIDDEN_SCALE, HIDDEN_SCALE, HIDDEN_SCALE))
      this.host.enabled = true
    }
    const fromA = this.fade.opacity
    const fromS = tr.getLocalScale().x
    this.tweens.run(
      VIS_KEY,
      SHOW_S,
      (k: number) => {
        this.fade.setOpacity(fromA + (1 - fromA) * k)
        const s = fromS + (1 - fromS) * k
        tr.setLocalScale(new vec3(s, s, s))
      },
      {ease: easeOutCubic}
    )
  }

  private animateOut(): void {
    if (!this.host || !this.tweens) return
    const host = this.host
    const tr = host.getTransform()
    if (!host.enabled) {
      this.tweens.cancel(VIS_KEY)
      this.fade.setOpacity(0)
      tr.setLocalScale(vec3.one())
      return
    }
    const fromA = this.fade.opacity
    const fromS = tr.getLocalScale().x
    this.tweens.run(
      VIS_KEY,
      HIDE_S,
      (k: number) => {
        this.fade.setOpacity(fromA * (1 - k))
        const s = fromS + (HIDDEN_SCALE - fromS) * k
        tr.setLocalScale(new vec3(s, s, s))
      },
      {
        ease: easeInCubic,
        onDone: () => {
          if (this.visible) return
          host.enabled = false
          tr.setLocalScale(vec3.one())
        }
      }
    )
  }
}
