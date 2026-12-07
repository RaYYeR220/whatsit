// WhatsitEdgeArrowUI.ts — small edge-of-view arrow that points toward today's next
// object while it is out of view or behind the wearer; hidden otherwise.
//
// Passive view: Main decides when to show/hide and where the arrow sits (head-relative,
// per frame). This module only renders that and holds no domain state.
//
// Structure (root = the SceneObject bootstrap attached this component to, "EdgeArrowRoot"):
//   EdgeArrowRoot            <- setEdgeArrowPose writes this transform (the ONE sanctioned root move)
//     EdgeArrowHost          <- show/hide = fade, then host.enabled = false
//       EdgeArrowGlyph       <- standalone icon-only ElementContent (arrow_forward), 4 x 4 cm,
//                               centred at local (0,0,0), front facing +Z, glyph points along +X
//
// Single surface — no plate, no Canvas, no interactables, no dwell targets, no events.

import {ElementContent, addContentToElement} from "./UIKitHelpers"
import {
  FadeSet,
  UiTweens,
  WHATSIT_IVORY,
  WHATSIT_OUTLINE_OPACITY,
  child,
  cmToTextSize,
  colorOr,
  easeInCubic,
  easeOutCubic,
  numOr
} from "./WhatsitUIShared"

/** Glyph extent (cm) — plan: 4 x 4 cm arrow_forward. */
const GLYPH_CM = 4
/** Fade in / fade out duration (s). */
const FADE_S = 0.25
/** Pulse frequency (Hz) — one full bright->dim->bright cycle per second. */
const PULSE_HZ = 1
/** Tween key for the single fade channel. */
const FADE_KEY = "edgeArrowFade"

type ArrowPhase = "hidden" | "fadingIn" | "shown" | "fadingOut"

@component
export class WhatsitEdgeArrowUI extends BaseScriptComponent {
  @input @widget(new ColorWidget()) textColor: vec4 = new vec4(0.953, 0.918, 0.847, 1) // #F3EAD8
  @input @widget(new SliderWidget(0, 1, 0.05)) outlineOpacity: number = 0.55

  // ─── Requested state (valid before build; replayed by onAwake) ──────────
  private wantVisible: boolean = false

  // ─── Built tree ─────────────────────────────────────────────────────────
  private built: boolean = false
  private tweens: UiTweens | null = null
  private host: SceneObject | null = null
  private glyphContent: ElementContent | null = null
  private glyphText: Text | null = null
  private fade: FadeSet = new FadeSet()
  private rootTransform: Transform | null = null

  // ─── Resolved inputs ────────────────────────────────────────────────────
  private ivory: vec4 = WHATSIT_IVORY
  /** Pulse trough alpha (the crest is 1.0). Resolved from outlineOpacity (default 0.55). */
  private pulseLow: number = WHATSIT_OUTLINE_OPACITY

  // ─── Animation state ────────────────────────────────────────────────────
  private phase: ArrowPhase = "hidden"
  /** Fade factor 0..1 written by the fade tween; multiplied by the pulse each frame. */
  private fadeK: number = 0
  /** Pulse phase in seconds, wrapped to [0, 1 / PULSE_HZ). */
  private pulseT: number = 0
  private lastAlpha: number = -1
  private warnedBadPose: boolean = false

  onAwake(): void {
    // 1. Resolve inputs (serialized-unset values can arrive as 0).
    this.ivory = colorOr(this.textColor, WHATSIT_IVORY)
    const outline = numOr(this.outlineOpacity, WHATSIT_OUTLINE_OPACITY)
    this.pulseLow = Math.min(0.95, Math.max(0.2, outline))

    // 2. Tweens (binds one UpdateEvent on this always-enabled root component).
    this.tweens = new UiTweens(this)

    // 3. Build the tree.
    this.build()
    this.built = true

    // 4. Start state: hidden.
    this.phase = "hidden"
    this.fadeK = 0
    this.applyAlpha(0, true)
    if (this.host) this.host.enabled = false

    // 5. Per-frame pulse (early-outs while hidden).
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())

    // 6. Replay a show requested before build.
    if (this.wantVisible) this.beginShow()
  }

  // ─── Public API (verbatim from ui_api) ──────────────────────────────────

  /** Show the arrow: enable, fade in 0.25 s, then a gentle 1 Hz opacity pulse. Idempotent. */
  public showEdgeArrow(): void {
    this.wantVisible = true
    if (!this.built) return
    if (this.phase === "shown" || this.phase === "fadingIn") return
    this.beginShow()
  }

  /** Hide the arrow: fade out 0.25 s, then disable the host. Idempotent. */
  public hideEdgeArrow(): void {
    this.wantVisible = false
    if (!this.built) return
    if (this.phase === "hidden" || this.phase === "fadingOut") return
    this.beginHide()
  }

  /**
   * The one sanctioned root move: head-relative world pose, called every frame by Main.
   * Root local +X is the pointing direction; root local +Z faces the viewer.
   */
  public setEdgeArrowPose(position: vec3, rotation: quat): void {
    if (!position || !rotation) {
      if (!this.warnedBadPose) {
        this.warnedBadPose = true
        print("[WhatsitEdgeArrowUI] setEdgeArrowPose: missing position or rotation; ignored")
      }
      return
    }
    let t = this.rootTransform
    if (t === null || isNull(t)) {
      t = this.getSceneObject().getTransform()
      this.rootTransform = t
    }
    t.setWorldPosition(position)
    t.setWorldRotation(rotation)
  }

  // ─── Build ──────────────────────────────────────────────────────────────

  private build(): void {
    const root = this.getSceneObject()
    const host = child(root, "EdgeArrowHost")
    this.host = host
    const glyph = child(host, "EdgeArrowGlyph", new vec3(0, 0, 0))

    let tex: Texture | null = null
    try {
      tex = requireAsset("../Icons/arrow_forward.png") as Texture
    } catch (e) {
      tex = null
      print("[WhatsitEdgeArrowUI] arrow_forward icon unavailable; using text glyph fallback")
    }

    if (tex) {
      // Standalone icon-only content: no sibling VisualElement, so sizeOverride is required.
      // The Material arrow_forward glyph already points to +X — no rotation needed.
      const ec = addContentToElement(glyph, {
        leadingIcon: tex,
        sizeOverride: new vec2(GLYPH_CM, GLYPH_CM)
      })
      ec.leadingIconSize = GLYPH_CM
      ec.padding = {top: 0, right: 0, bottom: 0, left: 0} // icon fills the 4 x 4 box exactly
      this.glyphContent = this.fade.add(ec, 1)
    } else {
      // Fallback: raw single-glyph Text, outside any layout (doctrine §6).
      const t = glyph.createComponent("Component.Text") as Text
      t.text = "→"
      t.size = cmToTextSize(GLYPH_CM)
      t.depthTest = true
      t.horizontalAlignment = HorizontalAlignment.Center
      t.verticalAlignment = VerticalAlignment.Center
      t.horizontalOverflow = HorizontalOverflow.Overflow
      t.verticalOverflow = VerticalOverflow.Overflow
      this.glyphText = this.fade.addText(t, this.ivory)
    }
  }

  // ─── Show / hide ────────────────────────────────────────────────────────

  private beginShow(): void {
    if (!this.host || isNull(this.host) || !this.tweens) return
    if (this.phase === "hidden") {
      this.pulseT = 0 // start the pulse at its crest so it continues the fade-in smoothly
      this.fadeK = 0
      this.applyAlpha(0, true)
    }
    const from = this.fadeK
    this.host.enabled = true
    this.phase = "fadingIn"
    this.tweens.run(
      FADE_KEY,
      FADE_S,
      (k: number) => {
        this.fadeK = from + (1 - from) * k
      },
      {
        ease: easeOutCubic,
        onDone: () => {
          this.fadeK = 1
          this.phase = "shown"
        }
      }
    )
  }

  private beginHide(): void {
    if (!this.tweens) return
    const from = this.fadeK
    this.phase = "fadingOut"
    this.tweens.run(
      FADE_KEY,
      FADE_S,
      (k: number) => {
        this.fadeK = from * (1 - k)
      },
      {
        ease: easeInCubic,
        onDone: () => {
          this.fadeK = 0
          this.applyAlpha(0, true)
          this.phase = "hidden"
          if (this.host && !isNull(this.host)) this.host.enabled = false
        }
      }
    )
  }

  // ─── Per frame ──────────────────────────────────────────────────────────

  private onUpdate(): void {
    if (!this.built || this.phase === "hidden") return
    const period = 1 / PULSE_HZ
    this.pulseT += getDeltaTime()
    if (this.pulseT >= period) this.pulseT = this.pulseT % period
    // Cosine so the pulse starts at its crest (1.0) and dips to pulseLow (~0.55).
    const wave = 0.5 + 0.5 * Math.cos(2 * Math.PI * PULSE_HZ * this.pulseT)
    const pulse = this.pulseLow + (1 - this.pulseLow) * wave
    this.applyAlpha(this.fadeK * pulse, false)
  }

  private applyAlpha(alpha: number, force: boolean): void {
    const a = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha
    if (!force && Math.abs(a - this.lastAlpha) < 0.002) return
    this.lastAlpha = a
    this.fade.setOpacity(a)
  }
}
