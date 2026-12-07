// DC6 — "Every button can be reached and pressed with one hand by someone standing at the counter."
//
// mode=ik (default): LEAF's IK body (Bitmoji arm + head, createIKInteractor) presses each button the
//   way a standing user would. A press counts as reached when the IK hand routes DIRECT (the button
//   is within the arm model's reach from that shoulder) and no error diagnostic (unreachable_*,
//   out_of_fov, convergence_timeout, target_missing) was recorded for it.
//   Practice tray (kettle and mug sit left of centre): Btn_HelpMe, HelpChoice_0, Btn_HelpClose,
//   Btn_ISaidIt, Btn_Skip with the LEFT hand only.
//   Caregiver setup panel (off to the right): Btn_TagObjects (on), TagWord_toaster, Btn_TagCancel,
//   Btn_TagObjects (off), Btn_LoadTomorrow, Btn_SetupDone, Btn_SetupOpen with the RIGHT hand only.
// mode=fallback: DefaultLeafInteractor presses + a reach-distance check (<= 65 cm from that shoulder).
// Every press also asserts its effect on the Lens state, and every press logs the distance from the
// same-side shoulder (LEAF arm-model anchor: 37 cm below the eye, 20 cm to the side).

import {Interactable} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {ScenarioConfig} from "Leaf.lspkg/Scenarios/scenario/ScenarioConfig"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {sleep, withTimeout} from "Leaf.lspkg/Utils/common/Utils"
import {findInteractableByName} from "Leaf.lspkg/Interactors/InteractableUtils"
import {DefaultLeafInteractor} from "Leaf.lspkg/Interactors/interactor/DefaultLeafInteractor"
import {createIKInteractor} from "Leaf.lspkg/Interactors/interactor/ik/visualizer/BitmojiAvatar"
import {IKBodyInteractor} from "Leaf.lspkg/Interactors/interactor/ik/IKBodyInteractor"
import {DiagnosticRecorder} from "Leaf.lspkg/Diagnostic/DiagnosticRecorder"
import {settleHandRigs} from "Leaf.lspkg/Interactors/interactor/handInput/HandRig"
import {
  brief,
  getRig,
  isolateFromLiveServices,
  log,
  type Rig,
  shoulders,
  v3s,
  waitInteractable,
  waitState,
} from "./WhatsitLeafRig"

const FALLBACK_REACH_CM = 65

type Hand = "left" | "right"
type PressResult = {
  name: string
  hand: Hand
  strategy: string
  shoulderCm: number
  diagnostics: string[]
  ok: boolean
}

@component
export class WhatsitDC6OneHandReach extends Scenario {
  private results: PressResult[] = []
  private ik: IKBodyInteractor | null = null
  private sim: DefaultLeafInteractor | null = null
  private headPos: vec3 = vec3.zero()
  private headRot: quat = quat.quatIdentity()

  async run(config?: ScenarioConfig): Promise<void> {
    let mode = (config && config.get("mode")) || "ik"
    log(`DC6 start (mode=${mode})`)
    this.sim = new DefaultLeafInteractor()
    const rig = await getRig()
    isolateFromLiveServices(rig)
    rig.gaze.dwellEnabled = false // the IK head turns the camera; only pinches may select here
    const camT = rig.gaze.getCameraObject().getTransform()
    this.headPos = camT.getWorldPosition()
    this.headRot = camT.getWorldRotation()
    const sh = shoulders(this.headPos, this.headRot)
    log(`DC6 standing user: eye ${v3s(this.headPos)} left shoulder ${v3s(sh.left)} right shoulder ${v3s(sh.right)}`)

    if (mode === "ik") {
      try {
        // LEAF only waits ~2 s for IK's hand rigs before run(); on a loaded machine they take
        // longer, so wait for them here (createIKInteractor needs the loaded Full hand mesh).
        const t0 = getTime()
        await settleHandRigs(60000)
        log(`DC6 IK hand rigs settled after ${(getTime() - t0).toFixed(1)} s`)
        this.ik = createIKInteractor()
        await withTimeout(this.ik.ready, 90000, "IK avatar did not load in 90 s")
        log("DC6 IK body ready (Bitmoji arm + head)")
      } catch (e) {
        log(`DC6 IK body unavailable in this preview (${e}); falling back to simulated presses + reach distance`)
        this.ik = null
        mode = "fallback"
      }
    }

    if (this.ik) await this.calibrateDirect()

    const st = () => rig.main.getState()
    const enabled = (n: string) => findInteractableByName(n, undefined, true) !== undefined
    try {
      // ---- practice tray, left hand (kettle and mug are left of centre)
      await (this.sim as DefaultLeafInteractor).trigger(await waitInteractable("Dot_kettle", 15000))
      await waitState(rig, (s) => s.wheelOpen && s.activeWord === "kettle", 8000, "kettle wheel did not open")
      await sleep(1500)

      await this.press("Btn_HelpMe", "left", () => enabled("HelpChoice_0"))
      await sleep(800)
      // group petal: "a kitchen appliance" is the right choice
      await this.press("HelpChoice_0", "left", () => st().petals.group !== "")
      await waitInteractable("Btn_HelpMe", 8000)
      await sleep(800)

      await this.press("Btn_HelpMe", "left", () => enabled("Btn_HelpClose"))
      await sleep(800)
      await this.press("Btn_HelpClose", "left", () => !enabled("HelpChoice_0") && enabled("Btn_ISaidIt"))
      expect(st().petals.use, "closing help leaves the petal empty").toBe("")
      await sleep(800)

      await this.press("Btn_ISaidIt", "left", () => st().foundWords.indexOf("kettle") >= 0)
      await sleep(1000)

      await (this.sim as DefaultLeafInteractor).trigger(await waitInteractable("Dot_mug", 10000))
      await waitState(rig, (s) => s.wheelOpen && s.activeWord === "mug", 8000, "mug wheel did not open")
      await sleep(1500)
      await this.press("Btn_Skip", "left", () => st().skippedWords.indexOf("mug") >= 0 && !st().wheelOpen)
      await sleep(1000)

      // ---- caregiver setup panel, right hand
      await this.press("Btn_TagObjects", "right", () => st().tagMode)
      await this.tagToaster(rig, "TagWord_toaster")
      await this.tagToaster(rig, "Btn_TagCancel")
      rig.gaze.simulateGazeAt(null)
      await waitInteractable("Btn_TagObjects", 8000)
      await sleep(800)
      await this.press("Btn_TagObjects", "right", () => !st().tagMode)
      await sleep(800)

      await this.press("Btn_LoadTomorrow", "right", () => st().dotWords.indexOf("teapot") >= 0)
      await sleep(800)
      await this.press("Btn_SetupDone", "right", () => enabled("Btn_SetupOpen"))
      await sleep(1000)
      await this.press("Btn_SetupOpen", "right", () => enabled("Btn_SetupDone"))
    } finally {
      rig.gaze.simulateGazeAt(null)
    }

    // ---- report
    log(`DC6 summary (mode=${mode}): button | hand | route | cm from shoulder | diagnostics | reached`)
    for (const r of this.results) {
      log(`DC6 ${r.name} | ${r.hand} | ${r.strategy} | ${r.shoulderCm.toFixed(1)} | ${r.diagnostics.length ? r.diagnostics.join(" ; ") : "none"} | ${r.ok ? "yes" : "NO"}`)
    }
    const failed = this.results.filter((r) => !r.ok).map((r) => `${r.name}(${r.hand}, ${r.strategy}, ${r.shoulderCm.toFixed(1)} cm)`)
    expect(this.results.length >= 12, `all buttons were pressed (${this.results.length})`).toBe(true)
    expect(failed.length, `buttons not reachable with one hand: ${failed.join(", ")}`).toBe(0)
    log(`DC6 PASS-CHECKS (mode=${mode}); state=${brief(rig.main.getState())}`)
  }

  /** Tag mode is on: aim the gaze at the toaster, pinch the reticle (far-field, by design) and press `button` in the word picker. */
  private async tagToaster(rig: Rig, button: string): Promise<void> {
    const tag = rig.targets.getTag("toaster") as any
    rig.gaze.simulateGazeAt(new vec3(tag.center.x, tag.center.y, tag.center.z))
    await waitInteractable("TagReticle", 8000)
    await sleep(500)
    await (this.sim as DefaultLeafInteractor).trigger(await waitInteractable("TagReticle", 5000))
    await waitInteractable(button, 8000)
    await sleep(800)
    await this.press(button, "right", () => findInteractableByName(button, undefined, true) === undefined)
    await sleep(800)
  }

  /**
   * Press `name` with one hand and check `effect` (the Lens state change the button promises).
   * IK mode: the press counts as reached only if the IK hand routed DIRECT, recorded no error
   * diagnostic and the effect happened from the IK press itself. When the IK press did not take
   * effect, the button is pressed again by simulation so the remaining buttons still get checked.
   */
  private async press(name: string, hand: Hand, effect: () => boolean): Promise<void> {
    const it: Interactable = await waitInteractable(name, 10000)
    const p = it.getSceneObject().getTransform().getWorldPosition()
    const sh = shoulders(this.headPos, this.headRot)[hand]
    const shoulderCm = p.sub(sh).length
    const recorder = DiagnosticRecorder.getInstance()
    const before = recorder.getAll().length
    let hovered = false
    let triggered = false
    const offHover = it.onHoverEnter.add(() => (hovered = true))
    const offTrigger = it.onTriggerEnd.add(() => (triggered = true))
    let strategy = "simulated"
    let effectByPress = false
    try {
      if (this.ik) {
        strategy = this.ik[hand].isIndirect(it) ? "indirect" : "direct"
        await this.ik.trigger(it, hand)
      } else {
        await (this.sim as DefaultLeafInteractor).trigger(it)
      }
      effectByPress = await this.settles(effect, 3000)
    } finally {
      offHover()
      offTrigger()
    }
    const entries = recorder.getAll().slice(before)
    const diagnostics = entries.map((e) => `${e.diagnostic.severity}:${e.diagnostic.category}`)
    const errors = entries.filter((e) => e.diagnostic.severity === "error")
    const ok = this.ik
      ? strategy === "direct" && errors.length === 0 && effectByPress
      : shoulderCm <= FALLBACK_REACH_CM && effectByPress
    this.results.push({name, hand, strategy, shoulderCm, diagnostics, ok})
    log(
      `DC6 press ${name} with ${hand} hand at ${v3s(p)}: route=${strategy}, ${shoulderCm.toFixed(1)} cm from the ${hand} shoulder, ` +
        `hover=${hovered} triggerEnd=${triggered} effect=${effectByPress}, diagnostics=${JSON.stringify(diagnostics)}${ok ? "" : " -> NOT REACHED"}`,
    )
    for (const e of entries) log(`DC6   diagnostic: ${e.diagnostic.message}`)
    if (!effectByPress) {
      // Keep the flow going so every other button still gets its own verdict.
      const again = findInteractableByName(name, undefined, true)
      if (again) {
        await (this.sim as DefaultLeafInteractor).trigger(again)
        const viaSim = await this.settles(effect, 3000)
        log(`DC6   ${name}: simulated press after the miss -> effect=${viaSim}`)
        expect(viaSim, `${name} works when pressed (simulated)`).toBe(true)
      }
    }
    await sleep(500)
  }

  /**
   * Harness calibration (no Lens UI involved): a plain IK Interactable with an 8 x 5 x 2 cm box
   * collider, 45 cm from the left shoulder where no Whatsit UI is showing, pressed by the IK left
   * hand. Tells whether IK's direct pinch registers hovers at all in this preview.
   */
  private async calibrateDirect(): Promise<void> {
    const ik = this.ik as IKBodyInteractor
    const at = new vec3(-24, -52, -40)
    const so = global.scene.createSceneObject("LeafProbe_DirectTarget")
    so.getTransform().setWorldPosition(at)
    so.getTransform().setWorldRotation(quat.lookAt(this.headPos.sub(at).normalize(), vec3.up()))
    const col = so.createComponent("Physics.ColliderComponent") as ColliderComponent
    const box = Shape.createBoxShape()
    box.size = new vec3(8, 5, 2)
    col.shape = box
    col.fitVisual = false
    const it = so.createComponent(Interactable.getTypeName()) as Interactable
    await sleep(500)
    let hovered = false
    let triggered = false
    it.onHoverEnter.add(() => (hovered = true))
    it.onTriggerEnd.add(() => (triggered = true))
    const recorder = DiagnosticRecorder.getInstance()
    const before = recorder.getAll().length
    const route = ik.left.isIndirect(it) ? "indirect" : "direct"
    const shoulderCm = at.sub(shoulders(this.headPos, this.headRot).left).length
    await ik.trigger(it, "left")
    const diags = recorder.getAll().slice(before).map((e) => `${e.diagnostic.severity}:${e.diagnostic.category}`)
    log(`DC6 CALIBRATION plain Interactable (no UIKit) ${shoulderCm.toFixed(1)} cm from the left shoulder: route=${route} hover=${hovered} triggerEnd=${triggered} diagnostics=${JSON.stringify(diags)}`)
    so.destroy()
    await sleep(800)
  }

  private async settles(effect: () => boolean, timeoutMs: number): Promise<boolean> {
    const deadline = getTime() + timeoutMs / 1000
    while (getTime() < deadline) {
      if (effect()) return true
      await sleep(100)
    }
    return effect()
  }
}
