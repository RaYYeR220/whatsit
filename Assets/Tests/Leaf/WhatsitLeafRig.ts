// WhatsitLeafRig.ts — shared LEAF test helpers for Whatsit (test-only; the Lens never imports it).
//
// Locates the Lens components under WhatsitSystems, isolates a run from the live services
// (therapist room, cloud attempt log) so tests are offline-equivalent and leave no rows in the
// therapist's data, reads the WhatsitMain.getState() read model, waits on it, and inspects UI
// text / positions. Every log line starts with [LEAF-WHATSIT] so a run can be grepped.

import {Interactable} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {findInteractableByName} from "Leaf.lspkg/Interactors/InteractableUtils"
import {findSceneObjectByName, waitUntil} from "Leaf.lspkg/Utils/common/Utils"
import {WhatsitMain} from "../../Scripts/WhatsitMain"
import {WhatsitSpeechInput} from "../../Scripts/WhatsitSpeechInput"
import {WhatsitGazeDwell} from "../../Scripts/WhatsitGazeDwell"
import {WhatsitTargets} from "../../Scripts/WhatsitTargets"
import {WhatsitAudio} from "../../Scripts/WhatsitAudio"
import type {WhatsitStateSnapshot} from "../../Scripts/WhatsitSessionState"

export const TAG = "[LEAF-WHATSIT]"

export function log(message: string): void {
  print(`${TAG} ${message}`)
}

export type Rig = {
  main: WhatsitMain
  speech: WhatsitSpeechInput
  gaze: WhatsitGazeDwell
  targets: WhatsitTargets
  audio: WhatsitAudio
}

function componentOn<T>(objectName: string, typeName: unknown): T | null {
  const so = findSceneObjectByName(objectName)
  if (!so) return null
  const c = so.getComponent(typeName as any)
  return c ? (c as unknown as T) : null
}

/** Waits until WhatsitMain has run its OnStart (targets pushed into the read model), then returns the rig. */
export async function getRig(timeoutMs: number = 90000): Promise<Rig> {
  let rig: Rig | null = null
  await waitUntil(
    () => {
      try {
        const main = componentOn<WhatsitMain>("WhatsitMain", WhatsitMain.getTypeName())
        const speech = componentOn<WhatsitSpeechInput>("WhatsitSpeechInput", WhatsitSpeechInput.getTypeName())
        const gaze = componentOn<WhatsitGazeDwell>("WhatsitGazeDwell", WhatsitGazeDwell.getTypeName())
        const targets = componentOn<WhatsitTargets>("WhatsitTargets", WhatsitTargets.getTypeName())
        const audio = componentOn<WhatsitAudio>("WhatsitAudio", WhatsitAudio.getTypeName())
        if (!main || !speech || !gaze || !targets || !audio) return false
        if (main.getState().targets.length === 0) return false
        rig = {main, speech, gaze, targets, audio}
        return true
      } catch (e) {
        return false
      }
    },
    timeoutMs,
    () => "WhatsitMain never finished OnStart (no targets in getState())",
  )
  const r = rig as unknown as Rig
  log(`rig ready: targets=${r.main.getState().targets.join(",")} dots=${r.main.getState().dotWords.join(",")}`)
  return r
}

/**
 * Offline-equivalent run: drop the therapist room (so a live `targets` signal or the startup
 * REST read cannot swap today's list mid-test and the voice bridge cannot inject speech), stop
 * the therapist targets source, and keep only the in-memory attempt sink (no test rows in the
 * therapist's attempt log). The AI layer (Gemini via RSG) is left on.
 */
export function isolateFromLiveServices(rig: Rig): void {
  const m = rig.main as any
  try {
    if (m.room && typeof m.room.disconnect === "function") {
      m.room.disconnect()
      log("live therapist room disconnected for this run")
    }
  } catch (e) {
    log("room disconnect failed: " + e)
  }
  try {
    const sources = (rig.targets as any).sources as any[]
    for (const s of sources || []) {
      if (s && s.name === "therapist-room" && typeof s.stop === "function") {
        s.stop()
        log("therapist targets source stopped")
      }
    }
  } catch (e) {
    log("targets source stop failed: " + e)
  }
  try {
    const mem = m.memorySink
    if (mem && Array.isArray(m.sinks)) {
      const before = m.sinks.length
      m.sinks = (m.sinks as any[]).filter((s) => s === mem)
      log(`attempt sinks ${before} -> ${m.sinks.length} (cloud attempt log off during the test)`)
    }
  } catch (e) {
    log("sink isolation failed: " + e)
  }
}

export function brief(s: WhatsitStateSnapshot): string {
  return JSON.stringify({
    phase: s.phase,
    activeWord: s.activeWord,
    wheelOpen: s.wheelOpen,
    petalsFilled: s.petalsFilled,
    petals: s.petals,
    nameCardVisible: s.nameCardVisible,
    heard: s.heard,
    missCount: s.missCount,
    hintLevel: s.hintLevel,
    hintSource: s.hintSource,
    hintText: s.hintText,
    found: s.foundWords,
    progress: `${s.progressFound}/${s.progressTotal}`,
    targets: s.targets,
    dots: s.dotWords,
    tagMode: s.tagMode,
    lastSfx: s.lastSfx,
    lastSpoken: s.lastSpoken,
  })
}

export async function waitState(
  rig: Rig,
  predicate: (s: WhatsitStateSnapshot) => boolean,
  timeoutMs: number,
  label: string,
): Promise<WhatsitStateSnapshot> {
  await waitUntil(
    () => predicate(rig.main.getState()),
    timeoutMs,
    () => `${label}; state=${brief(rig.main.getState())}`,
  )
  return rig.main.getState()
}

/** An enabled Interactable by its contract name (throws when absent). */
export function interactable(name: string): Interactable {
  const it = findInteractableByName(name, undefined, true)
  if (!it) throw new Error(`Interactable "${name}" not found or not enabled`)
  return it
}

export async function waitInteractable(name: string, timeoutMs: number): Promise<Interactable> {
  await waitUntil(
    () => findInteractableByName(name, undefined, true) !== undefined,
    timeoutMs,
    () => `Interactable "${name}" never became enabled`,
  )
  return interactable(name)
}

export async function waitInteractableGone(name: string, timeoutMs: number): Promise<void> {
  await waitUntil(
    () => findInteractableByName(name, undefined, true) === undefined,
    timeoutMs,
    () => `Interactable "${name}" is still enabled`,
  )
}

/** Every Text component under `root` (UIKit ElementContent renders into a child Text). */
export function textsUnder(root: SceneObject): string[] {
  const out: string[] = []
  const walk = (so: SceneObject) => {
    if (!so || isNull(so)) return
    const texts = so.getComponents("Component.Text") as Text[]
    for (const t of texts) if (t && !isNull(t)) out.push(t.text)
    for (let i = 0; i < so.getChildrenCount(); i++) walk(so.getChild(i))
  }
  walk(root)
  return out
}

export async function waitTextUnder(rootName: string, needle: string, timeoutMs: number): Promise<string> {
  let hit = ""
  await waitUntil(
    () => {
      const root = findSceneObjectByName(rootName)
      if (!root) return false
      for (const t of textsUnder(root)) {
        if (t && t.indexOf(needle) >= 0) {
          hit = t
          return true
        }
      }
      return false
    },
    timeoutMs,
    () => {
      const root = findSceneObjectByName(rootName)
      return `no text containing "${needle}" under "${rootName}"; texts=${JSON.stringify(root ? textsUnder(root) : [])}`
    },
  )
  return hit
}

/** Records every cue the practice flow plays (play / speakWord) without changing what is heard. */
export function spyAudio(audio: WhatsitAudio): {calls: string[]; restore: () => void} {
  const a = audio as any
  const calls: string[] = []
  const origPlay = a.play
  const origSpeak = a.speakWord
  a.play = function (name: string) {
    calls.push(name)
    return origPlay.call(audio, name)
  }
  a.speakWord = function (word: string) {
    calls.push("word:" + word)
    return origSpeak.call(audio, word)
  }
  return {
    calls,
    restore: () => {
      a.play = origPlay
      a.speakWord = origSpeak
    },
  }
}

export function v3s(v: {x: number; y: number; z: number}): string {
  return `(${v.x.toFixed(1)}, ${v.y.toFixed(1)}, ${v.z.toFixed(1)})`
}

export function dist(a: {x: number; y: number; z: number}, b: {x: number; y: number; z: number}): number {
  const dx = a.x - b.x
  const dy = a.y - b.y
  const dz = a.z - b.z
  return Math.sqrt(dx * dx + dy * dy + dz * dz)
}

/** Horizontal / vertical angle (deg) of `p` in the gaze frame eye -> target (right +, up +). */
export function viewAngles(
  eye: {x: number; y: number; z: number},
  target: {x: number; y: number; z: number},
  p: {x: number; y: number; z: number},
): {h: number; v: number} {
  const f = new vec3(target.x - eye.x, target.y - eye.y, target.z - eye.z).normalize()
  let r = f.cross(vec3.up())
  r = r.length < 1e-6 ? vec3.right() : r.normalize()
  const u = r.cross(f)
  const d = new vec3(p.x - eye.x, p.y - eye.y, p.z - eye.z)
  const fz = d.dot(f)
  return {
    h: (Math.atan2(d.dot(r), fz) * 180) / Math.PI,
    v: (Math.atan2(d.dot(u), fz) * 180) / Math.PI,
  }
}

/**
 * Shoulder anchors the way LEAF's IK arm model places them (37 cm below the eye, 20 cm to the
 * side along the level head-right axis) for a standing user with the given head pose.
 */
export function shoulders(headPos: vec3, headRot: quat): {left: vec3; right: vec3} {
  const right = headRot.multiplyVec3(vec3.right())
  let level = new vec3(right.x, 0, right.z)
  level = level.length < 1e-4 ? vec3.right() : level.normalize()
  const neck = new vec3(headPos.x, headPos.y - 37, headPos.z)
  return {left: neck.add(level.uniformScale(-20)), right: neck.add(level.uniformScale(20))}
}
