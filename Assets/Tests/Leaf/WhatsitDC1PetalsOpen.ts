// DC1 — "Looking at the kettle for about a second (or pinching its dot) opens the six petals
// around the kettle, all inside my view."
//
// path=pinch: DefaultLeafInteractor triggers Dot_kettle (gaze dwell off, so only the pinch can open it).
// path=gaze : WhatsitGazeDwell.simulateGazeAt(<Dot_kettle world position>) with dwell on; asserts the
//             dwell fired for "dot:kettle" after ~1 s, not instantly.
// Both: wheelOpen for kettle, six enabled Petal_<id> interactables, three petals each side of the
// kettle, and every petal (planned slot AND live bloomed position) inside the Specs view budget
// (+-13.5 deg H / +-18.3 deg V) around the gaze aimed at the kettle (WhatsitPracticeLayout.isInView).

import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {ScenarioConfig} from "Leaf.lspkg/Scenarios/scenario/ScenarioConfig"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {findSceneObjectByName, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {findInteractableByName} from "Leaf.lspkg/Interactors/InteractableUtils"
import {DefaultLeafInteractor} from "Leaf.lspkg/Interactors/interactor/DefaultLeafInteractor"
import {PETAL_IDS} from "../../Scripts/WhatsitObjectData"
import {isInView} from "../../Scripts/WhatsitPracticeLayout"
import {VIEW} from "../../Scripts/WhatsitSceneContracts"
import {brief, dist, getRig, isolateFromLiveServices, log, v3s, viewAngles, waitInteractable, waitState} from "./WhatsitLeafRig"

@component
export class WhatsitDC1PetalsOpen extends Scenario {
  async run(config?: ScenarioConfig): Promise<void> {
    const path = (config && config.get("path")) || "pinch"
    log(`DC1 start (path=${path})`)
    const rig = await getRig()
    isolateFromLiveServices(rig)
    // Only the path under test may open the wheel.
    rig.gaze.dwellEnabled = false
    rig.gaze.simulateGazeAt(null)

    const s0 = rig.main.getState()
    expect(s0.wheelOpen, `precondition: no wheel open before the test; state=${brief(s0)}`).toBe(false)
    expect(s0.dotWords.indexOf("kettle") >= 0, `precondition: kettle is one of today's dots; dots=${s0.dotWords}`).toBe(true)
    const dot = await waitInteractable("Dot_kettle", 15000)
    const dotPos = dot.getSceneObject().getTransform().getWorldPosition()
    log(`DC1 Dot_kettle at ${v3s(dotPos)}`)

    const dwellIds: string[] = []
    const unsubscribe = rig.gaze.onDwellSelected.add((e) => dwellIds.push(e.id))
    try {
      if (path === "gaze") {
        rig.gaze.dwellEnabled = true
        const t0 = getTime()
        rig.gaze.simulateGazeAt(dotPos)
        await waitState(rig, (s) => s.wheelOpen && s.activeWord === "kettle", 8000, "gaze dwell on Dot_kettle did not open the kettle wheel")
        const elapsed = getTime() - t0
        rig.gaze.dwellEnabled = false
        log(`DC1 gaze: wheel opened ${elapsed.toFixed(2)} s after the gaze landed; dwell events=${JSON.stringify(dwellIds)}`)
        expect(dwellIds.indexOf("dot:kettle") >= 0, `dwell selection event for dot:kettle; got ${JSON.stringify(dwellIds)}`).toBe(true)
        expect(elapsed, `opened by a ~1 s dwell, not instantly (${elapsed.toFixed(2)} s)`).toBeGreaterThan(0.8)
        expect(elapsed < 2.5, `opened within about a second (${elapsed.toFixed(2)} s, limit 2.5 s)`).toBe(true)
      } else {
        const interactor = new DefaultLeafInteractor()
        await interactor.trigger(dot)
        await waitState(rig, (s) => s.wheelOpen && s.activeWord === "kettle", 8000, "pinching Dot_kettle did not open the kettle wheel")
        expect(dwellIds.length, `no dwell selection on the pinch path; got ${JSON.stringify(dwellIds)}`).toBe(0)
        log("DC1 pinch: Dot_kettle trigger opened the kettle wheel")
      }

      // Let the bloom tween settle (6 petals, staggered).
      await sleep(1500)
      const s1 = rig.main.getState()
      expect(s1.phase).toBe("petals")
      expect(s1.activeWord).toBe("kettle")
      expect(s1.wheelOpen).toBe(true)

      // Six petals present and enabled.
      const live: vec3[] = []
      for (const id of PETAL_IDS) {
        const it = findInteractableByName(`Petal_${id}`, undefined, true)
        expect(it !== undefined, `Petal_${id} is present and enabled`).toBe(true)
        live.push((it as any).getSceneObject().getTransform().getWorldPosition())
      }
      expect(PETAL_IDS.length).toBe(6)
      expect(rig.main.petalWheelUI.isOpen()).toBe(true)

      const planned = rig.main.petalWheelUI.getPetalWorldPositions()
      expect(planned.length, "six planned petal slots").toBe(6)

      // View budget around the gaze aimed at the kettle.
      const eye = rig.gaze.getGazeRay().origin
      const tag = rig.targets.getTag("kettle")
      expect(tag !== null, "kettle has a tag").toBe(true)
      const centre = (tag as any).center as {x: number; y: number; z: number}
      log(`DC1 eye ${v3s(eye)} kettle centre ${v3s(centre)} budget +-${VIEW.halfHDeg} H / +-${VIEW.halfVDeg} V`)
      let left = 0
      let right = 0
      for (let i = 0; i < 6; i++) {
        const id = PETAL_IDS[i]
        for (const [label, p] of [
          ["slot", planned[i]],
          ["live", live[i]],
        ] as [string, vec3][]) {
          const a = viewAngles(eye, centre, p)
          const inView = isInView({x: eye.x, y: eye.y, z: eye.z}, centre, {x: p.x, y: p.y, z: p.z})
          const d = dist(p, centre)
          log(`DC1 petal ${id} ${label} ${v3s(p)} h=${a.h.toFixed(1)} v=${a.v.toFixed(1)} deg, ${d.toFixed(1)} cm from kettle centre, inView=${inView}`)
          expect(inView, `petal ${id} (${label}) inside the view budget: h=${a.h.toFixed(1)} v=${a.v.toFixed(1)}`).toBe(true)
          expect(d < 40, `petal ${id} (${label}) sits around the kettle (${d.toFixed(1)} cm from its centre)`).toBe(true)
          if (label === "slot") {
            if (a.h < 0) left++
            else right++
          }
        }
      }
      expect(left, "three petals on the left of the kettle").toBe(3)
      expect(right, "three petals on the right of the kettle").toBe(3)

      const wheelRoot = findSceneObjectByName("PetalWheelRoot")
      expect(wheelRoot !== undefined && (wheelRoot as SceneObject).isEnabledInHierarchy).toBe(true)
      log(`DC1 PASS-CHECKS (path=${path}): wheel open for kettle, 6 petals, all in view; state=${brief(rig.main.getState())}`)
    } finally {
      unsubscribe()
      rig.gaze.simulateGazeAt(null)
      rig.gaze.dwellEnabled = false
    }
  }
}
