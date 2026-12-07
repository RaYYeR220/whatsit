// DC4 — "Saying 'kettle' (or pressing 'I said it') settles the word on the kettle with a chime,
// and the day's count goes up by one."
//
// path=voice : two petals by voice (name card up), then injectTranscript("kettle").
// path=button: open the kettle and pinch Btn_ISaidIt (the button for when speech recognition misses).
// Both: kettle in foundWords, progressFound +1 (relative to before), WordFoundChime played, the
// wheel folds away, a "kettle" label (Found_kettle) sits just above the kettle, and the day
// progress panel reads "<n> of <total>".

import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {ScenarioConfig} from "Leaf.lspkg/Scenarios/scenario/ScenarioConfig"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {findSceneObjectByName, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {DefaultLeafInteractor} from "Leaf.lspkg/Interactors/interactor/DefaultLeafInteractor"
import {
  brief,
  dist,
  getRig,
  isolateFromLiveServices,
  log,
  spyAudio,
  textsUnder,
  v3s,
  waitInteractable,
  waitState,
  waitTextUnder,
} from "./WhatsitLeafRig"

@component
export class WhatsitDC4WordFound extends Scenario {
  async run(config?: ScenarioConfig): Promise<void> {
    const path = (config && config.get("path")) || "voice"
    log(`DC4 start (path=${path})`)
    const rig = await getRig()
    isolateFromLiveServices(rig)
    rig.gaze.dwellEnabled = false
    const interactor = new DefaultLeafInteractor()
    const spy = spyAudio(rig.audio)
    try {
      const before = rig.main.getState()
      expect(before.foundWords.indexOf("kettle") < 0, "kettle not found yet").toBe(true)
      log(`DC4 before: ${before.progressFound} of ${before.progressTotal}`)

      await interactor.trigger(await waitInteractable("Dot_kettle", 15000))
      await waitState(rig, (s) => s.wheelOpen && s.activeWord === "kettle", 8000, "kettle wheel did not open")
      await sleep(1000)

      const callsBefore = spy.calls.length
      if (path === "button") {
        await interactor.trigger(await waitInteractable("Btn_ISaidIt", 8000))
      } else {
        rig.speech.injectTranscript("you boil water in it", true)
        await waitState(rig, (s) => s.petals.use !== "", 15000, "use petal not filled")
        rig.speech.injectTranscript("on the worktop by the sink", true)
        await waitState(rig, (s) => s.nameCardVisible, 15000, "name card did not appear")
        rig.speech.injectTranscript("kettle", true)
      }
      const s = await waitState(rig, (st) => st.foundWords.indexOf("kettle") >= 0, 15000, "kettle was not marked found")
      const cues = spy.calls.slice(callsBefore)
      log(`DC4 after: ${s.progressFound} of ${s.progressTotal}; cues=${JSON.stringify(cues)}; lastAttempt=${JSON.stringify(s.lastAttempt)}`)

      expect(s.progressFound, "day count up by one").toBe(before.progressFound + 1)
      expect(s.progressTotal, "same day list").toBe(before.progressTotal)
      expect(cues.indexOf("WordFoundChime") >= 0, `found chime played; cues=${JSON.stringify(cues)}`).toBe(true)
      expect(s.wheelOpen, "petals fold away once the word is found").toBe(false)
      expect(s.activeWord).toBeNull()
      expect(s.lastAttempt !== null && s.lastAttempt.kind === "correct" && s.lastAttempt.word === "kettle", `correct attempt logged: ${JSON.stringify(s.lastAttempt)}`).toBe(true)
      expect(s.lastAttempt !== null && s.lastAttempt.said === (path === "button" ? "(I said it)" : "kettle"), `attempt records how it was said: ${JSON.stringify(s.lastAttempt)}`).toBe(true)

      // The word settles on the kettle.
      expect(rig.main.foundWordsUI.hasFoundWord("kettle")).toBe(true)
      await sleep(500)
      const label = findSceneObjectByName("Found_kettle")
      expect(label !== undefined, "Found_kettle label exists").toBe(true)
      const labelSo = label as SceneObject
      expect(textsUnder(labelSo).indexOf("kettle") >= 0, `label reads "kettle": ${JSON.stringify(textsUnder(labelSo))}`).toBe(true)
      const tag = rig.targets.getTag("kettle") as any
      const lp = labelSo.getTransform().getWorldPosition()
      const top = tag.center.y + tag.halfSize.y
      const d = dist(lp, tag.center)
      log(`DC4 Found_kettle at ${v3s(lp)}; kettle centre ${v3s(tag.center)} top y=${top.toFixed(1)}; ${d.toFixed(1)} cm from centre`)
      expect(lp.y > top, `label sits above the kettle top (label y ${lp.y.toFixed(1)} vs top ${top.toFixed(1)})`).toBe(true)
      expect(d < 30, `label is on the kettle (${d.toFixed(1)} cm from its centre)`).toBe(true)

      const progressLine = await waitTextUnder("DayProgressRoot", `${s.progressFound} of ${s.progressTotal}`, 5000)
      log(`DC4 day progress shows "${progressLine}"`)
      log(`DC4 PASS-CHECKS (path=${path}): found kettle, count ${before.progressFound}->${s.progressFound}; state=${brief(rig.main.getState())}`)
    } finally {
      spy.restore()
    }
  }
}
