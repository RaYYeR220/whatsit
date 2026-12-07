// WhatsitTargetDotsUI.ts — gaze target dots (pool of 8, re-homed live) + the caregiver tag reticle.
//
// Passive view: Main / WhatsitTargets push targets, per-word state and dwell progress; the module
// reports intent (onTargetSelected / onTagReticleSelected) and holds no domain state.
// This file owns the public API, input validation, the events and the dwell-target cache; the
// dot pool lives in WhatsitTargetDotsUIPool.ts and the tag reticle in WhatsitTargetDotsUIReticle.ts.
//
// Hierarchy (all runtime-built under the bootstrap-authored root TargetDotsRoot):
//   TargetDotsRoot (this component; transform never written)
//     DotsHost                              always enabled
//       DotPool_<i> | Dot_<word>            Interactable (makePinchTarget 3 x 3 cm), billboarded
//         Collider                          (helper) box behind the face; disabled when not selectable
//         Visual                            Canvas 5.5 x 5.5; scale 1 -> 2 with dwell (2.5 -> 5 cm)
//           Ring       z 0                  2.5 cm thin outline circle
//           Centre     z +LAYER_Z           1.0 cm soft ivory circle
//           DwellFill  z +2*LAYER_Z         sage circle, diameter 0 -> ring inner diameter with t
//       TagReticle                          Interactable (4 x 4 cm), billboarded, hidden until shown
//         Collider
//         Visual                            Canvas 5 x 5
//           Ring       z 0                  3 cm sage outline circle
//           Centre     z +LAYER_Z           0.6 cm centre dot

import Event, {PublicApi} from "InteractionKit.lspkg/Utils/Event"
import {obj} from "./UIKitHelpers"
import type {WhatsitDwellTarget} from "./WhatsitUIShared"
import {
  UiTweens,
  WHATSIT_IVORY,
  WHATSIT_OUTLINE_OPACITY,
  WHATSIT_SAGE,
  clamp01,
  colorOr,
  numOr
} from "./WhatsitUIShared"
import {DOT_DWELL_RADIUS_CM, DOT_POOL_SIZE, DotPool, DotState, DotsLook, isDotState} from "./WhatsitTargetDotsUIPool"
import {TagReticleView} from "./WhatsitTargetDotsUIReticle"

const LOG = "[WhatsitTargetDotsUI]"

@component
export class WhatsitTargetDotsUI extends BaseScriptComponent {
  @input @widget(new ColorWidget()) textColor: vec4 = new vec4(0.953, 0.918, 0.847, 1) // #F3EAD8
  @input @widget(new ColorWidget()) accentColor: vec4 = new vec4(0.725, 0.804, 0.698, 1) // #B9CDB2
  @input @widget(new SliderWidget(0, 1, 0.05)) outlineOpacity: number = 0.55

  private readonly targetSelectedEvent = new Event<{word: string}>()
  public readonly onTargetSelected: PublicApi<{word: string}> = this.targetSelectedEvent.publicApi()

  private readonly tagReticleSelectedEvent = new Event<{position: vec3}>()
  public readonly onTagReticleSelected: PublicApi<{position: vec3}> = this.tagReticleSelectedEvent.publicApi()

  private built: boolean = false
  private tweens!: UiTweens
  private pool: DotPool | null = null
  private reticle: TagReticleView | null = null

  // Requests stored by public methods (replayed by build).
  private requestedTargets: {word: string; position: vec3}[] | null = null
  private readonly pendingStates: Map<string, DotState> = new Map<string, DotState>()
  private readonly dwellTargets: Map<string, WhatsitDwellTarget> = new Map<string, WhatsitDwellTarget>()
  private reticleWanted: boolean = false
  private reticlePosition: vec3 | null = null

  // ─── Lifecycle ───────────────────────────────────────────────────────────

  onAwake(): void {
    const look: DotsLook = {
      ivory: colorOr(this.textColor, WHATSIT_IVORY),
      accent: colorOr(this.accentColor, WHATSIT_SAGE),
      outlineAlpha: numOr(this.outlineOpacity, WHATSIT_OUTLINE_OPACITY)
    }
    this.tweens = new UiTweens(this)

    // Build: pool first, then the reticle (hierarchy order = draw order under DotsHost).
    const host = obj(this.getSceneObject(), "DotsHost")
    this.pool = new DotPool(
      host,
      this.tweens,
      look,
      () => this.getSceneObject().isEnabledInHierarchy,
      this.pendingStates,
      (word: string) => this.selectWord(word)
    )
    this.reticle = new TagReticleView(host, this.tweens, look, (position: vec3) =>
      this.tagReticleSelectedEvent.invoke({position: position})
    )
    this.built = true

    // Replay anything pushed before build.
    if (this.requestedTargets) this.pool.applyTargets(this.requestedTargets)
    if (this.reticleWanted && this.reticlePosition) this.reticle.reveal(this.reticlePosition)

    this.createEvent("UpdateEvent").bind(() => this.onUpdate(getDeltaTime()))
  }

  // ─── Public API (declared in ui_api; safe at any time after construction) ─

  public setDotTargets(targets: {word: string; position: vec3}[]): void {
    if (!Array.isArray(targets)) {
      print(`${LOG} setDotTargets: expected an array (ignored)`)
      return
    }
    const clean: {word: string; position: vec3}[] = []
    const seen = new Set<string>()
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i]
      const word = t && typeof t.word === "string" ? t.word.trim() : ""
      const p = t ? t.position : null
      if (word.length === 0 || !p || typeof p.x !== "number" || typeof p.y !== "number" || typeof p.z !== "number") {
        print(`${LOG} setDotTargets: invalid target at index ${i} (skipped)`)
        continue
      }
      if (seen.has(word)) {
        print(`${LOG} setDotTargets: duplicate word "${word}" (skipped)`)
        continue
      }
      if (clean.length >= DOT_POOL_SIZE) {
        print(`${LOG} setDotTargets: more than ${DOT_POOL_SIZE} targets, ignoring "${word}"`)
        continue
      }
      seen.add(word)
      clean.push({word: word, position: new vec3(p.x, p.y, p.z)})
    }
    this.requestedTargets = clean
    if (!this.built || !this.pool) return
    this.pool.applyTargets(clean)
  }

  public setDotState(word: string, state: string): void {
    const w = typeof word === "string" ? word.trim() : ""
    if (w.length === 0) {
      print(`${LOG} setDotState: empty word (ignored)`)
      return
    }
    if (typeof state !== "string" || !isDotState(state)) {
      print(`${LOG} setDotState: unknown state "${state}" for "${w}" (ignored)`)
      return
    }
    const slot = this.built && this.pool ? this.pool.slotFor(w) : null
    if (!slot || !this.pool) {
      // Not homed yet: remember it and apply when the word gets a dot.
      this.pendingStates.set(w, state)
      return
    }
    this.pendingStates.delete(w)
    this.pool.enterState(slot, state)
  }

  public setDwellProgress(word: string, t: number): void {
    if (!this.built || !this.pool) return
    const slot = this.pool.slotFor(typeof word === "string" ? word.trim() : "")
    if (!slot) return
    this.pool.setProgress(slot, typeof t === "number" && isFinite(t) ? clamp01(t) : 0)
  }

  public getDwellTargets(): WhatsitDwellTarget[] {
    const out: WhatsitDwellTarget[] = []
    const pool = this.pool
    if (!this.built || !pool || !this.getSceneObject().isEnabledInHierarchy) return out
    for (let i = 0; i < pool.slots.length; i++) {
      const slot = pool.slots[i]
      if (!pool.isSelectable(slot)) continue
      const word = slot.word as string
      let target = this.dwellTargets.get(word)
      if (!target) {
        target = {
          id: "dot:" + word,
          sceneObject: slot.so,
          radiusCm: DOT_DWELL_RADIUS_CM,
          dwellScale: 1,
          select: () => this.selectWord(word),
          setProgress: (p: number) => this.setDwellProgress(word, p)
        }
        this.dwellTargets.set(word, target)
      }
      target.sceneObject = slot.so
      out.push(target)
    }
    return out
  }

  public showTagReticle(position: vec3): void {
    if (!position || typeof position.x !== "number" || typeof position.y !== "number" || typeof position.z !== "number") {
      print(`${LOG} showTagReticle: invalid position (ignored)`)
      return
    }
    this.reticleWanted = true
    this.reticlePosition = new vec3(position.x, position.y, position.z)
    if (!this.built || !this.reticle) return
    this.reticle.reveal(this.reticlePosition)
  }

  public hideTagReticle(): void {
    this.reticleWanted = false
    if (!this.built || !this.reticle) return
    this.reticle.hide()
  }

  // ─── Interaction (one code path for pinch and dwell select) ──────────────

  private selectWord(word: string): void {
    const slot = this.pool ? this.pool.slotFor(word) : null
    if (!slot || !this.pool) {
      print(`${LOG} select: "${word}" has no dot (ignored)`)
      return
    }
    if (!this.pool.isSelectable(slot)) return // disabled / hidden / fading: pinch ignored
    this.targetSelectedEvent.invoke({word: word})
  }

  // ─── Per frame: billboard, breathing, dwell relax ────────────────────────

  private onUpdate(dt: number): void {
    if (!this.built) return
    if (this.pool) this.pool.tick(dt)
    if (this.reticle) this.reticle.tick()
  }
}
