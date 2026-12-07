// WhatsitFoundWordsUI — found-word labels anchored on their objects.
//
// Passive view: one billboarded raw-Text label per found word, a child of
// FoundWordsHost, named `Found_<word>`, placed in WORLD space with
// setWorldPosition on every showFoundWord call. Scripts own when a label is big,
// compact or visible; this module only renders what is pushed and holds no
// domain state.
//
//   showFoundWord        -> big (6 cm text), 0.6 s settle: scale 1.08 -> 1 + fade 0 -> 1
//   setFoundWordCompact  -> local scale 1 <-> 2.5/6 over 0.4 s (easeOutCubic)
//   setFoundWordVisible  -> 0.25 s fade; disabled at 0, enabled before fading in
//
// Doctrine: raw Component.Text is the sanctioned path for free-floating single
// labels (§6). One surface per label (no plate), so no Canvas / layer offset is
// needed. FoundWordsHost stays enabled; the root is never written or disabled.

import {panelRoot} from "./UIKitHelpers"
import {
  FadeSet,
  UiTweens,
  cmToTextSize,
  colorOr,
  easeInCubic,
  easeOutCubic,
  Ease,
  faceCamera,
  child,
  WHATSIT_IVORY
} from "./WhatsitUIShared"

const TAG = "[WhatsitFoundWordsUI]"

/** Plan em-square text heights (cm). */
const BIG_TEXT_CM = 6
const COMPACT_TEXT_CM = 2.5
/** Compact is a uniform label scale, so the 6 cm glyphs render at 2.5 cm. */
const COMPACT_SCALE = COMPACT_TEXT_CM / BIG_TEXT_CM

/** Plan label extents (big): 36 x 8 cm. Text overflows horizontally, centred. */
const LABEL_W_CM = 36
const LABEL_H_CM = 8

const SETTLE_FROM_SCALE = 1.08
const SETTLE_S = 0.6
const COMPACT_S = 0.4
const VISIBLE_FADE_S = 0.25

type LabelView = {
  so: SceneObject
  text: Text
  fade: FadeSet
  /** Current uniform local scale (before the compact factor is reached). */
  scale: number
}

type FoundLabel = {
  /** Normalised word (trimmed, lowercase): map key and `Found_<key>` name. */
  key: string
  /** Text shown on the label. */
  display: string
  position: vec3
  compact: boolean
  visible: boolean
  view: LabelView | null
}

@component
export class WhatsitFoundWordsUI extends BaseScriptComponent {
  @input @widget(new ColorWidget()) textColor: vec4 = new vec4(0.953, 0.918, 0.847, 1) // #F3EAD8

  private tweens: UiTweens | null = null
  private host: SceneObject | null = null
  private built: boolean = false

  private resolvedText: vec4 = WHATSIT_IVORY

  private labels: {[key: string]: FoundLabel} = {}
  private order: string[] = []

  onAwake(): void {
    this.resolvedText = colorOr(this.textColor, WHATSIT_IVORY)

    this.tweens = new UiTweens(this)

    // Adopt an authored FoundWordsHost if the scene has one, else create it.
    this.host = panelRoot(this.getSceneObject(), "FoundWordsHost", vec3.zero())
    this.host.enabled = true

    this.built = true

    // Replay anything pushed before build.
    for (let i = 0; i < this.order.length; i++) {
      const rec = this.labels[this.order[i]]
      if (rec) this.replay(rec)
    }

    this.createEvent("UpdateEvent").bind(() => this.billboardAll())
    print(TAG + " ready")
  }

  // ─── Public API (ui_api contract) ─────────────────────────────────────────

  /** Show (or re-show) the big label for `word` at a world position. */
  public showFoundWord(word: string, position: vec3): void {
    const key = this.keyOf(word)
    if (key === "") {
      print(TAG + " showFoundWord: empty word ignored")
      return
    }
    if (!position) {
      print(TAG + " showFoundWord(" + key + "): no position, ignored")
      return
    }
    const display = String(word).trim()
    const pos = new vec3(position.x, position.y, position.z)
    let rec = this.labels[key]
    if (!rec) {
      rec = {key: key, display: display, position: pos, compact: false, visible: true, view: null}
      this.labels[key] = rec
      this.order.push(key)
    } else {
      rec.display = display
      rec.position = pos
      rec.compact = false // a re-show resets to big
      rec.visible = true
    }
    if (!this.built) return
    this.playShow(rec)
  }

  /** Shrink to (or grow back from) the compact 2.5 cm label. */
  public setFoundWordCompact(word: string, compact: boolean): void {
    const rec = this.find(word, "setFoundWordCompact")
    if (!rec) return
    const want = compact === true
    if (rec.compact === want) return
    rec.compact = want
    if (!this.built) return
    const view = this.ensureView(rec)
    if (!view) return
    this.tweenScale(rec.key, view, view.scale, want ? COMPACT_SCALE : 1, COMPACT_S)
  }

  /** Fade the label in or out (0.25 s); disabled once fully faded out. */
  public setFoundWordVisible(word: string, visible: boolean): void {
    const rec = this.find(word, "setFoundWordVisible")
    if (!rec) return
    const want = visible === true
    if (rec.visible === want) return
    rec.visible = want
    if (!this.built) return
    const view = this.ensureView(rec)
    if (!view) return
    if (want) {
      view.so.enabled = true
      faceCamera(view.so)
      this.tweenFade(rec.key, view, view.fade.opacity, 1, VISIBLE_FADE_S, easeOutCubic, null)
    } else {
      this.tweenFade(rec.key, view, view.fade.opacity, 0, VISIBLE_FADE_S, easeInCubic, () => {
        if (!rec.visible && !isNull(view.so)) view.so.enabled = false
      })
    }
  }

  /** True once showFoundWord has been called for `word`. */
  public hasFoundWord(word: string): boolean {
    const key = this.keyOf(word)
    return key !== "" && this.labels[key] !== undefined
  }

  // ─── Internals ────────────────────────────────────────────────────────────

  private keyOf(word: string): string {
    if (word === null || word === undefined) return ""
    return String(word).trim().toLowerCase()
  }

  private find(word: string, caller: string): FoundLabel | null {
    const key = this.keyOf(word)
    const rec = key === "" ? undefined : this.labels[key]
    if (!rec) {
      print(TAG + " " + caller + ": unknown word '" + word + "', ignored")
      return null
    }
    return rec
  }

  /** Big label with the quiet settle: scale 1.08f -> f + fade 0 -> 1 (0.6 s). */
  private playShow(rec: FoundLabel): void {
    const view = this.ensureView(rec)
    if (!view) return
    if (view.text.text !== rec.display) view.text.text = rec.display
    view.so.getTransform().setWorldPosition(rec.position)
    view.so.enabled = true
    faceCamera(view.so)
    const factor = rec.compact ? COMPACT_SCALE : 1
    this.tweenScale(rec.key, view, SETTLE_FROM_SCALE * factor, factor, SETTLE_S)
    this.tweenFade(rec.key, view, 0, 1, SETTLE_S, easeOutCubic, null)
  }

  /** Build-time replay of state pushed before onAwake. */
  private replay(rec: FoundLabel): void {
    if (rec.visible) {
      this.playShow(rec)
      return
    }
    const view = this.ensureView(rec)
    if (!view) return
    if (view.text.text !== rec.display) view.text.text = rec.display
    view.so.getTransform().setWorldPosition(rec.position)
    this.applyScale(view, rec.compact ? COMPACT_SCALE : 1)
    view.fade.setOpacity(0)
    view.so.enabled = false
  }

  private ensureView(rec: FoundLabel): LabelView | null {
    if (rec.view && !isNull(rec.view.so) && !isNull(rec.view.text)) return rec.view
    if (!this.host || isNull(this.host)) {
      print(TAG + " FoundWordsHost missing; cannot build label for '" + rec.key + "'")
      return null
    }
    const so = child(this.host, "Found_" + rec.key)
    const text = so.createComponent("Component.Text") as Text
    text.text = rec.display
    text.depthTest = true
    text.size = cmToTextSize(BIG_TEXT_CM)
    text.horizontalAlignment = HorizontalAlignment.Center
    text.verticalAlignment = VerticalAlignment.Center
    text.horizontalOverflow = HorizontalOverflow.Overflow
    text.verticalOverflow = VerticalOverflow.Overflow
    text.layoutRect = Rect.create(-LABEL_W_CM / 2, LABEL_W_CM / 2, -LABEL_H_CM / 2, LABEL_H_CM / 2)

    const fade = new FadeSet()
    fade.addText(text, this.resolvedText)
    fade.setOpacity(0)

    const view: LabelView = {so: so, text: text, fade: fade, scale: 1}
    this.applyScale(view, 1)
    so.getTransform().setWorldPosition(rec.position)
    rec.view = view
    return view
  }

  private applyScale(view: LabelView, s: number): void {
    view.scale = s
    if (!isNull(view.so)) view.so.getTransform().setLocalScale(new vec3(s, s, s))
  }

  private tweenScale(key: string, view: LabelView, from: number, to: number, durationS: number): void {
    if (!this.tweens) {
      this.applyScale(view, to)
      return
    }
    this.tweens.run(
      "scale:" + key,
      durationS,
      (k: number) => this.applyScale(view, from + (to - from) * k),
      {ease: easeOutCubic}
    )
  }

  private tweenFade(
    key: string,
    view: LabelView,
    from: number,
    to: number,
    durationS: number,
    ease: Ease,
    onDone: (() => void) | null
  ): void {
    const step = (k: number) => {
      if (!isNull(view.text)) view.fade.setOpacity(from + (to - from) * k)
    }
    if (!this.tweens) {
      step(1)
      if (onDone) onDone()
      return
    }
    this.tweens.run("fade:" + key, durationS, step, {ease: ease, onDone: onDone ?? undefined})
  }

  /** One per-frame pass: every enabled label faces the camera. */
  private billboardAll(): void {
    if (this.order.length === 0) return
    for (let i = 0; i < this.order.length; i++) {
      const rec = this.labels[this.order[i]]
      const view = rec ? rec.view : null
      if (!view || isNull(view.so) || !view.so.enabled) continue
      faceCamera(view.so)
    }
  }
}
