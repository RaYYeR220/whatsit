// DC2 — "Saying or choosing 'you boil water in it' fills the 'use' petal with those words."
//
// path=voice : WhatsitSpeechInput.injectTranscript("you boil water in it", final) with no petal
//              selected (the Lens files it under "use"; the AI feature check may run, <= 3 s).
// path=choice: pinch Petal_use, pinch Btn_HelpMe, pinch the help choice that reads
//              "you boil water in it" (the one-hand / no-voice path).
// Both: getState().petals.use == "you boil water in it", no other petal filled, and the Petal_use
// label in the scene shows those words.

import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {ScenarioConfig} from "Leaf.lspkg/Scenarios/scenario/ScenarioConfig"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {findSceneObjectByName, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {DefaultLeafInteractor} from "Leaf.lspkg/Interactors/interactor/DefaultLeafInteractor"
import {PETAL_IDS} from "../../Scripts/WhatsitObjectData"
import {
  brief,
  getRig,
  isolateFromLiveServices,
  log,
  textsUnder,
  waitInteractable,
  waitInteractableGone,
  waitState,
  waitTextUnder,
} from "./WhatsitLeafRig"

const FEATURE = "you boil water in it"

@component
export class WhatsitDC2UsePetal extends Scenario {
  async run(config?: ScenarioConfig): Promise<void> {
    const path = (config && config.get("path")) || "voice"
    log(`DC2 start (path=${path})`)
    const rig = await getRig()
    isolateFromLiveServices(rig)
    rig.gaze.dwellEnabled = false
    const interactor = new DefaultLeafInteractor()

    // Open the kettle (DC1's pinch path).
    await interactor.trigger(await waitInteractable("Dot_kettle", 15000))
    let s = await waitState(rig, (st) => st.wheelOpen && st.activeWord === "kettle", 8000, "kettle wheel did not open")
    await sleep(1200)
    expect(s.petals.use, "use petal starts empty").toBe("")

    if (path === "choice") {
      await interactor.trigger(await waitInteractable("Petal_use", 5000))
      await waitState(rig, (st) => st.currentPetal === "use", 5000, "Petal_use pinch did not select the use petal")
      await interactor.trigger(await waitInteractable("Btn_HelpMe", 8000))
      await waitInteractable("HelpChoice_2", 8000)
      await sleep(600)
      // Pick the choice that reads the feature (fall back to the catalog's correct index 1).
      let pick = -1
      for (let i = 0; i < 3; i++) {
        const so = findSceneObjectByName(`HelpChoice_${i}`)
        const texts = so ? textsUnder(so) : []
        log(`DC2 HelpChoice_${i} texts=${JSON.stringify(texts)}`)
        if (pick < 0 && texts.some((t) => t.indexOf("boil water") >= 0)) pick = i
      }
      if (pick < 0) {
        log("DC2 no help choice text found; using catalog correctIndex 1")
        pick = 1
      }
      await interactor.trigger(await waitInteractable(`HelpChoice_${pick}`, 5000))
      s = await waitState(rig, (st) => st.petals.use !== "", 8000, "choosing the help choice did not fill the use petal")
      // Help sheet folds away and the action bar returns.
      await waitInteractableGone("HelpChoice_0", 5000)
      await waitInteractable("Btn_HelpMe", 5000)
      log(`DC2 choice: HelpChoice_${pick} filled use`)
    } else {
      rig.speech.injectTranscript(FEATURE, true)
      s = await waitState(rig, (st) => st.petals.use !== "", 15000, "spoken feature did not fill the use petal")
      log("DC2 voice: injected transcript filled use")
    }

    expect(s.petals.use, `use petal holds the words; state=${brief(s)}`).toBe(FEATURE)
    for (const id of PETAL_IDS) {
      if (id !== "use") expect(s.petals[id], `petal ${id} stays empty`).toBe("")
    }
    expect(s.petalsFilled).toBe(1)
    const shown = await waitTextUnder("Petal_use", FEATURE, 5000)
    log(`DC2 Petal_use label shows "${shown}"`)
    log(`DC2 PASS-CHECKS (path=${path}): petals.use="${s.petals.use}"; state=${brief(rig.main.getState())}`)
  }
}
