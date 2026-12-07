# Whatsit: automated tests for the done criteria

**Run on:** 7 December 2026, 11:38–11:51
**Where:** Lens Studio 5.25.1 preview (SPECS 27, Interactive, "Sunlit Room"), using LEAF, Snap's Lens test framework, with InteractionKit 4.0.0.
**Result:** all six done criteria pass. Criterion 6 passes on the reach-distance check, because LEAF's simulated arm can't press buttons up close in the preview yet (see below).

Each test starts from a fresh Lens. It drives the Lens the way a person would: it looks at things, pinches, speaks (a typed transcript stands in for the microphone) and presses buttons. Then it checks what the Lens did. During the tests the Lens stays off the therapist's live room, so no test attempts reach the therapist's practice log. The AI layer (Gemini through Snap's Remote Service Gateway) stays on, and it answered every call.

| # | Done criterion | Test(s) | Result |
|---|---|---|---|
| 1 | Looking at the kettle (or pinching its dot) opens six petals, all in view | `dc1-gaze-opens-petals`, `dc1-pinch-opens-petals` | **Pass** |
| 2 | Saying or choosing "you boil water in it" fills the "use" petal | `dc2-voice-fills-use-petal`, `dc2-choice-fills-use-petal` | **Pass** |
| 3 | "jug" gives a hint from my petals, then "k…", then the word | `dc3-hint-ladder` | **Pass** |
| 4 | "kettle" or "I said it" settles the word with a chime; the count goes up | `dc4-voice-settles-word`, `dc4-isaidit-settles-word` | **Pass** |
| 5 | Tomorrow's list moves the dots without a restart | `dc5-load-tomorrow-moves-dots`, `dc5-settargets-moves-dots` | **Pass** |
| 6 | Every button can be reached and pressed with one hand at the counter | `dc6-reach-distance-fallback` (pass), `dc6-ik-one-hand-reach` (blocked by the preview) | **Pass** (reach-distance check) |

## What each test checks

**1. Petals open, in view.**
- **Gaze test:** the test looks at the kettle's dot. The petals open 1.06 s later, through the dwell (`dot:kettle`), not instantly.
- **Pinch test:** a pinch on the dot opens them. Gaze dwell is off for this test, so only the pinch can open them.
- **Both:** all six petals appear (group, use, action, looks, place, goes with), three on each side of the kettle and 21.5–22.9 cm from its centre. Every petal sits within 9.4° sideways and 4.0° up or down of the kettle, well inside the Specs view (±13.5° by ±18.3°).

**2. The "use" petal fills.**
- **Spoken:** "you boil water in it" goes to the "use" petal by itself. The AI checked that it fits in 1.2 s.
- **Without speaking:** pinch the petal, then "Help me", then the choice that reads "you boil water in it". The help sheet closes and the buttons come back.
- **Both:** the petal label in the scene shows those words.

**3. The hint ladder.** With two petals filled ("you boil water in it", "on the worktop by the sink"):
- **"jug":** the hint is built from the person's own words: *"You boil water in it on the worktop by the sink. It's a…"*. The AI wrote it here; the local template is the offline fallback. It is marked "close in meaning" and never says "kettle".
- **"kennel":** *It starts with "k…"*, marked "sounds close".
- **"flimbar":** the Lens plays the recorded word "kettle".

**4. The word is found.**
- **Spoken:** saying "kettle" settles the word.
- **Button:** pressing "I said it" settles it too.
- **Both:** the chime plays and the petals fold away. A "kettle" label appears 6 cm above the kettle, and the day counter goes from "0 of 5" to "1 of 5".

**5. Tomorrow's words.** First the mug is found. Then the list changes in two ways: the "Load tomorrow's list" button (the bundled offline list) and the same entry point the therapist's live update uses.
- New dots sit on the teapot and the bowl. The kettle and spoon dots are gone.
- The mug still counts as found (1 of 5), in the same running Lens, with no restart.
- The setup panel lists the new words.

**6. One-hand reach.** The test presses all 13 buttons from a standing position: "Help me", a help choice, "Close", "I said it" and "Skip" with the left hand (the kettle and mug sit left of centre), and the caregiver panel with the right hand ("Tag objects", a word in the tag picker, "Cancel", "Load tomorrow's list", "Done", the settings gear). Each press must do its job in the Lens, and each button must be within 65 cm of that hand's shoulder.
- **Result:** every button works and is in reach. Distances run from 44.6 cm (help choice) to 64.9 cm (the word picker button, the farthest).

## What isn't covered yet

- **Up-close presses with LEAF's simulated arm.** The arm-and-head test (`dc6-ik-one-hand-reach`) fails in the preview. The simulated hand reaches each button, but up-close pinches never register. That also happened with a plain test target that has no Whatsit UI at all, so the preview tool is at fault, not the Lens. Its far-away (ray) pinches did press buttons.
  - In one run, LEAF also flagged that "Close" on the help sheet is 25.7 cm across the body for the left hand. It flagged this once and not on the next run, so it's worth checking on the glasses.
- **Real speech recognition, and whether the chime and word are loud enough.** The tests check that the sounds play, not how they sound.
- **The live therapist room itself.** The tests use the same entry point, but no network.
- **How comfortable the dwell feels.**
- **Specs hardware.** No tests ran on the glasses.
