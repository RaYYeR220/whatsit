// DC5 — "When tomorrow's words change (from the therapist's side, or from the bundled sample list
// when offline), the dots move to the new objects without restarting the Lens."
//
// path=button: pinch Btn_LoadTomorrow on the caregiver setup panel (bundled list:
//              teapot, bowl, toaster, mug, scissors).
// path=api   : WhatsitTargets.setTargets([...]) — the same store entry the therapist-room source
//              feeds when the therapist's page changes the list.
// Before the change one word (mug) is found in this session; afterwards the dots for teapot and
// bowl sit on the Teapot / Bowl stand-ins, Dot_kettle and Dot_spoon are gone, mug still counts as
// found (session state kept), and the same WhatsitMain instance is still running (no restart).

import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {ScenarioConfig} from "Leaf.lspkg/Scenarios/scenario/ScenarioConfig"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {findSceneObjectByName, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {findInteractableByName} from "Leaf.lspkg/Interactors/InteractableUtils"
import {DefaultLeafInteractor} from "Leaf.lspkg/Interactors/interactor/DefaultLeafInteractor"
import {
  brief,
  dist,
  getRig,
  isolateFromLiveServices,
  log,
  v3s,
  waitInteractable,
  waitInteractableGone,
  waitState,
  waitTextUnder,
} from "./WhatsitLeafRig"

const TOMORROW = ["teapot", "bowl", "toaster", "mug", "scissors"]

@component
export class WhatsitDC5TomorrowList extends Scenario {
  async run(config?: ScenarioConfig): Promise<void> {
    const path = (config && config.get("path")) || "button"
    log(`DC5 start (path=${path})`)
    const rig = await getRig()
    isolateFromLiveServices(rig)
    rig.gaze.dwellEnabled = false
    const interactor = new DefaultLeafInteractor()

    const token = "leaf-" + Math.floor(Math.random() * 1e9)
    ;(rig.main as any).__leafSessionToken = token
    const t0 = getTime()

    let s = rig.main.getState()
    expect(s.dotWords.indexOf("kettle") >= 0, `today's dots include kettle: ${s.dotWords}`).toBe(true)
    expect(s.dotWords.indexOf("teapot") < 0, `teapot is not a dot yet: ${s.dotWords}`).toBe(true)
    await waitInteractable("Dot_kettle", 15000)

    // Find one word in this session (mug), so we can see the session survive the list change.
    await interactor.trigger(await waitInteractable("Dot_mug", 8000))
    await waitState(rig, (st) => st.wheelOpen && st.activeWord === "mug", 8000, "mug wheel did not open")
    await sleep(800)
    await interactor.trigger(await waitInteractable("Btn_ISaidIt", 8000))
    s = await waitState(rig, (st) => st.foundWords.indexOf("mug") >= 0, 8000, "mug not found")
    const foundBefore = s.progressFound
    log(`DC5 before change: targets=${s.targets} dots=${s.dotWords} found=${s.foundWords}`)
    await sleep(600)

    if (path === "api") {
      rig.targets.setTargets(TOMORROW.slice())
      log("DC5 api: WhatsitTargets.setTargets(tomorrow) called")
    } else {
      await interactor.trigger(await waitInteractable("Btn_LoadTomorrow", 10000))
      log("DC5 button: Btn_LoadTomorrow pinched")
    }
    s = await waitState(
      rig,
      (st) => st.dotWords.indexOf("teapot") >= 0 && st.dotWords.indexOf("bowl") >= 0,
      10000,
      "dots did not move to the new list",
    )
    await sleep(800)
    s = rig.main.getState()
    log(`DC5 after change: targets=${s.targets} dots=${s.dotWords} found=${s.foundWords} progress=${s.progressFound}/${s.progressTotal}`)

    expect(JSON.stringify(s.targets), "targets are tomorrow's list").toBe(JSON.stringify(TOMORROW))
    expect(s.dotWords.indexOf("kettle") < 0, "kettle dot dropped").toBe(true)
    expect(s.dotWords.indexOf("spoon") < 0, "spoon dot dropped").toBe(true)
    await waitInteractableGone("Dot_kettle", 5000)
    expect(findSceneObjectByName("Dot_kettle") === undefined, "no SceneObject is named Dot_kettle any more").toBe(true)
    expect(findSceneObjectByName("Dot_spoon") === undefined, "no SceneObject is named Dot_spoon any more").toBe(true)

    // New dots sit on the new objects.
    for (const [word, standIn] of [
      ["teapot", "Teapot"],
      ["bowl", "Bowl"],
    ] as [string, string][]) {
      const dot = await waitInteractable(`Dot_${word}`, 5000)
      const p = dot.getSceneObject().getTransform().getWorldPosition()
      const anchor = s.dotPositions[word]
      const tag = rig.targets.getTag(word) as any
      const obj = findSceneObjectByName(standIn) as SceneObject
      const op = obj.getTransform().getWorldPosition()
      const dxz = Math.sqrt((p.x - op.x) * (p.x - op.x) + (p.z - op.z) * (p.z - op.z))
      log(`DC5 Dot_${word} at ${v3s(p)}; anchor ${v3s(anchor)}; ${standIn} at ${v3s(op)} (xz ${dxz.toFixed(1)} cm); tag centre ${v3s(tag.center)}`)
      expect(dist(p, anchor) < 1, `Dot_${word} is at its tag anchor`).toBe(true)
      expect(dxz <= Math.max(tag.halfSize.x, tag.halfSize.z) + 2, `Dot_${word} is on the ${standIn} (${dxz.toFixed(1)} cm off its centre)`).toBe(true)
    }
    // Kept words keep their dots (mug is found, so its dot steps aside).
    for (const w of ["toaster", "scissors"]) {
      expect(findInteractableByName(`Dot_${w}`, undefined, true) !== undefined, `Dot_${w} still shown`).toBe(true)
    }

    // Same session: same component instance, clock kept running, found word kept.
    expect((rig.main as any).__leafSessionToken, "same WhatsitMain instance (no Lens restart)").toBe(token)
    expect(getTime() > t0, "lens clock kept running").toBe(true)
    expect(s.foundWords.indexOf("mug") >= 0, "mug stays found after the change").toBe(true)
    expect(s.progressFound, "progress keeps mug (1 of the new 5)").toBe(foundBefore)
    expect(s.progressTotal).toBe(5)

    if (path === "button") {
      const line = await waitTextUnder("SetupPanelRoot", "teapot", 5000)
      log(`DC5 setup panel today line: "${line}"`)
    }
    log(`DC5 PASS-CHECKS (path=${path}); state=${brief(rig.main.getState())}`)
  }
}
