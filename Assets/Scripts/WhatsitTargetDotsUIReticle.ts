// WhatsitTargetDotsUIReticle.ts — the caregiver tag reticle behind WhatsitTargetDotsUI.
//
// Non-component helper (split out of WhatsitTargetDotsUI for size). One pinchable sage ring
// that follows the gaze hit while tag mode is on; a pinch reports its world position through
// `onSelected(position)`. WhatsitTargetDotsUI keeps showTagReticle / hideTagReticle and the
// onTagReticleSelected event; this class only renders, fades and reports.
//
// Under the host passed in:
//   TagReticle                          Interactable (4 x 4 cm), billboarded, hidden until shown
//     Collider                          (helper) box behind the face; enabled only while shown
//     Visual                            Canvas 5 x 5
//       Ring       z 0                  3 cm sage outline circle
//       Centre     z +LAYER_Z           0.6 cm centre dot

import {RoundedRectangle, makeCardRect, obj} from "./UIKitHelpers"
import {
  FadeSet,
  LAYER_Z,
  UiTweens,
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
import {AIMED_RING_ALPHA, DotsLook, NEAR_CLEAR_FILL} from "./WhatsitTargetDotsUIPool"

const RETICLE_DIAMETER_CM = 3
const RETICLE_BORDER_CM = 0.15
const RETICLE_CENTRE_CM = 0.6
const RETICLE_HIT_CM = 4
const RETICLE_CANVAS_CM = 5
const RETICLE_FADE_S = 0.25
const RETICLE_RING_ALPHA = 0.8
const RETICLE_TWEEN_KEY = "reticle"

export class TagReticleView {
  private readonly tweens: UiTweens
  private readonly look: DotsLook
  private readonly onSelected: (position: vec3) => void

  private readonly so: SceneObject
  private readonly visual: SceneObject
  private readonly collider: SceneObject | null
  private readonly ring: RoundedRectangle
  private readonly centre: RoundedRectangle
  private readonly fade: FadeSet
  private shown: boolean = false
  private hovered: boolean = false

  /** Builds the reticle under `host`, hidden (opacity 0, disabled). */
  constructor(host: SceneObject, tweens: UiTweens, look: DotsLook, onSelected: (position: vec3) => void) {
    this.tweens = tweens
    this.look = look
    this.onSelected = onSelected

    const so = obj(host, "TagReticle")
    const interactable = makePinchTarget(so, RETICLE_HIT_CM, RETICLE_HIT_CM)
    this.collider = findChild(so, "Collider")

    const visual = obj(so, "Visual")
    ensureCanvas(visual, RETICLE_CANVAS_CM, RETICLE_CANVAS_CM)

    const ringObj = obj(visual, "Ring")
    const ring = makeOutlineRect(ringObj, RETICLE_DIAMETER_CM, RETICLE_DIAMETER_CM, {
      cornerRadius: RETICLE_DIAMETER_CM / 2,
      borderColor: withAlpha(look.accent, RETICLE_RING_ALPHA),
      borderCm: RETICLE_BORDER_CM,
      fill: NEAR_CLEAR_FILL
    })

    const centreObj = obj(visual, "Centre", new vec3(0, 0, LAYER_Z))
    const centre = makeCardRect(centreObj, RETICLE_CENTRE_CM, RETICLE_CENTRE_CM, {
      cornerRadius: RETICLE_CENTRE_CM / 2,
      color: withAlpha(look.accent, AIMED_RING_ALPHA)
    })

    const fade = new FadeSet()
    fade.add(ring, 1)
    fade.add(centre, 1)

    this.so = so
    this.visual = visual
    this.ring = ring
    this.centre = centre
    this.fade = fade

    interactable.onTriggerEnd.add(() => this.onPinched())
    interactable.onHoverEnter.add(() => this.setHovered(true))
    interactable.onHoverExit.add(() => this.setHovered(false))

    // Start state: hidden.
    fade.setOpacity(0)
    so.enabled = false
  }

  get isShown(): boolean {
    return this.shown
  }

  /** Show at `p` (fade + slight grow in); repeated calls while shown just follow. */
  reveal(p: vec3): void {
    const so = this.so
    const fade = this.fade
    const visual = this.visual
    so.getTransform().setWorldPosition(p)
    if (this.shown) {
      // Already up (repeated calls as the gaze hit moves): just follow, no re-fade.
      faceCamera(so)
      return
    }
    this.shown = true
    so.enabled = true
    if (this.collider) this.collider.enabled = true
    faceCamera(so)
    this.applyLook()
    const from = fade.opacity
    this.tweens.run(
      RETICLE_TWEEN_KEY,
      RETICLE_FADE_S,
      (k: number) => {
        const a = from + (1 - from) * k
        fade.setOpacity(a)
        setUniformScale(visual, 0.94 + 0.06 * a)
      },
      {
        ease: easeOutCubic,
        onDone: () => setUniformScale(visual, 1)
      }
    )
  }

  /** Fade out, then disable; no-op when not shown. */
  hide(): void {
    if (!this.shown) return
    const so = this.so
    const fade = this.fade
    const visual = this.visual
    this.shown = false
    this.hovered = false
    if (this.collider) this.collider.enabled = false
    this.applyLook()
    const from = fade.opacity
    this.tweens.run(
      RETICLE_TWEEN_KEY,
      RETICLE_FADE_S,
      (k: number) => {
        const a = from * (1 - k)
        fade.setOpacity(a)
        setUniformScale(visual, 0.94 + 0.06 * a)
      },
      {
        ease: easeInCubic,
        onDone: () => {
          setUniformScale(visual, 1)
          if (!this.shown) so.enabled = false
        }
      }
    )
  }

  /** Per frame: billboard while enabled. */
  tick(): void {
    if (this.so.enabled) faceCamera(this.so)
  }

  private onPinched(): void {
    if (!this.shown) return
    const p = this.so.getTransform().getWorldPosition()
    this.onSelected(new vec3(p.x, p.y, p.z))
  }

  private setHovered(hovered: boolean): void {
    const next = hovered && this.shown
    if (this.hovered === next) return
    this.hovered = next
    this.applyLook()
  }

  private applyLook(): void {
    if (this.hovered) {
      this.ring.borderColor = withAlpha(this.look.accent, 1)
      this.centre.backgroundColor = withAlpha(this.look.ivory, 0.95)
    } else {
      this.ring.borderColor = withAlpha(this.look.accent, RETICLE_RING_ALPHA)
      this.centre.backgroundColor = withAlpha(this.look.accent, AIMED_RING_ALPHA)
    }
  }
}
