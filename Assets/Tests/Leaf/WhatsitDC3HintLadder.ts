// DC3 — "A wrong name ('jug') gives a hint built from my own petals; a second miss gives the
// first sound 'k…'; a third plays the word."
//
// Fill two petals by voice (use: "you boil water in it", place: "on the worktop by the sink"),
// which brings up "What's it called?". Then three naming misses:
//   "jug"     -> hintLevel 1, source "ai" or "template" (never the pre-written one: petals are
//                filled), hint text reuses the person's own petal words and never says "kettle".
//   "kennel"  -> hintLevel 2, hint contains the first sound "k…".
//   "flimbar" -> hintLevel 3, lastSpoken "kettle" and the bundled clip played ("word:kettle").
// The AI layer may answer level 1 (Gemini via RSG); if it is offline the template answers.

import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {ScenarioConfig} from "Leaf.lspkg/Scenarios/scenario/ScenarioConfig"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {sleep} from "Leaf.lspkg/Utils/common/Utils"
import {DefaultLeafInteractor} from "Leaf.lspkg/Interactors/interactor/DefaultLeafInteractor"
import {
  brief,
  getRig,
  isolateFromLiveServices,
  log,
  spyAudio,
  waitInteractable,
  waitState,
  waitTextUnder,
} from "./WhatsitLeafRig"

const USE = "you boil water in it"
const PLACE = "on the worktop by the sink"
/** Content words of the two filled petals a personal hint should reuse. */
const PETAL_WORDS = ["boil", "water", "worktop", "sink"]

@component
export class WhatsitDC3HintLadder extends Scenario {
  async run(_config?: ScenarioConfig): Promise<void> {
    log("DC3 start")
    const rig = await getRig()
    isolateFromLiveServices(rig)
    rig.gaze.dwellEnabled = false
    const interactor = new DefaultLeafInteractor()
    const spy = spyAudio(rig.audio)
    try {
      await interactor.trigger(await waitInteractable("Dot_kettle", 15000))
      await waitState(rig, (s) => s.wheelOpen && s.activeWord === "kettle", 8000, "kettle wheel did not open")
      await sleep(1000)

      rig.speech.injectTranscript(USE, true)
      await waitState(rig, (s) => s.petals.use !== "", 15000, "use petal not filled")
      rig.speech.injectTranscript(PLACE, true)
      let s = await waitState(rig, (st) => st.petals.place !== "", 15000, "place petal not filled")
      expect(s.petals.use).toBe(USE)
      expect(s.petals.place).toBe(PLACE)
      s = await waitState(rig, (st) => st.nameCardVisible, 5000, "name card did not appear after two petals")
      expect(s.phase).toBe("naming")
      expect(s.hintLevel, "no hint before the first miss").toBe(0)
      log(`DC3 naming card up; state=${brief(s)}`)

      // ---- miss 1: "jug" -> hint from my own petals
      rig.speech.injectTranscript("jug", true)
      s = await waitState(rig, (st) => st.hintLevel === 1, 20000, "no level-1 hint after 'jug'")
      log(`DC3 L1 source=${s.hintSource} heard="${s.heard}" feedback="${s.heardFeedback}" text="${s.hintText}"`)
      expect(s.heard).toBe("jug")
      expect(s.missCount).toBe(1)
      expect(s.hintSource === "ai" || s.hintSource === "template", `level-1 source is ai or template, got ${s.hintSource}`).toBe(true)
      const lower = s.hintText.toLowerCase()
      const reused = PETAL_WORDS.filter((w) => lower.indexOf(w) >= 0)
      expect(reused.length > 0, `level-1 hint reuses my petal words ${JSON.stringify(PETAL_WORDS)}: "${s.hintText}"`).toBe(true)
      if (s.hintSource === "template") {
        expect(lower.indexOf("boil water") >= 0, `template hint quotes "boil water": "${s.hintText}"`).toBe(true)
      }
      expect(lower.indexOf("kettle") < 0, `level-1 hint does not give the word away: "${s.hintText}"`).toBe(true)
      expect(s.lastAttempt !== null && s.lastAttempt.said === "jug" && s.lastAttempt.hint_level === 1, `attempt logged for jug: ${JSON.stringify(s.lastAttempt)}`).toBe(true)
      const cardLine = await waitTextUnder("NameCardRoot", s.hintText.substring(0, Math.min(20, s.hintText.length)), 5000)
      log(`DC3 L1 name card shows "${cardLine}"`)

      // ---- miss 2: "kennel" -> first sound
      rig.speech.injectTranscript("kennel", true)
      s = await waitState(rig, (st) => st.hintLevel === 2, 20000, "no level-2 hint after 'kennel'")
      log(`DC3 L2 source=${s.hintSource} heard="${s.heard}" feedback="${s.heardFeedback}" text="${s.hintText}"`)
      expect(s.missCount).toBe(2)
      expect(s.hintText.indexOf("k…") >= 0, `level-2 hint gives the first sound "k…": "${s.hintText}"`).toBe(true)
      expect(s.hintText.toLowerCase().indexOf("kettle") < 0, "level-2 hint does not say the word").toBe(true)
      await waitTextUnder("NameCardRoot", "k…", 5000)

      // ---- miss 3: "flimbar" -> hear the word
      const callsBefore = spy.calls.length
      rig.speech.injectTranscript("flimbar", true)
      s = await waitState(rig, (st) => st.hintLevel === 3, 20000, "no level-3 hint after 'flimbar'")
      const lastPlayed = rig.audio.getLastPlayed()
      const cues = spy.calls.slice(callsBefore)
      log(`DC3 L3 text="${s.hintText}" lastSpoken="${s.lastSpoken}" audio.lastPlayed="${lastPlayed}" audio.lastSpoken="${rig.audio.getLastSpoken()}" cues=${JSON.stringify(cues)}`)
      expect(s.missCount).toBe(3)
      expect(s.lastSpoken, "the Lens says the word").toBe("kettle")
      expect(rig.audio.getLastSpoken(), "WhatsitAudio spoke kettle").toBe("kettle")
      expect(cues.indexOf("word:kettle") >= 0, `the kettle word clip was played; cues=${JSON.stringify(cues)}`).toBe(true)
      expect(lastPlayed, "last cue is the word clip").toBe("word:kettle")
      expect(s.wheelOpen, "still practising the kettle after the third hint").toBe(true)
      log(`DC3 PASS-CHECKS: ladder 1->2->3 ok; state=${brief(rig.main.getState())}`)
    } finally {
      spy.restore()
    }
  }
}
