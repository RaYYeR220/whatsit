# Claims ledger

Every public statement about Whatsit, tagged with how far we can stand behind it.

**Tiers**

- **REPRODUCIBLE**: you can rerun it from this repo.
- **VERIFIED-LIVE**: we saw it working in Lens Studio's preview or the deployed site. Logs or captures are noted.
- **MODELED**: computed, not observed.
- **NOT-CLAIMED**: we deliberately don't claim it.

| Claim | Tier | Evidence |
|---|---|---|
| Six petals open around the kettle after a ~1 s gaze dwell, all inside SPECS' view | VERIFIED-LIVE · REPRODUCIBLE | README screenshot; LEAF DC1 ([`devpost/leaf-results.md`](devpost/leaf-results.md)); view math in `Assets/Scripts/WhatsitPracticeLayout.ts` |
| A spoken feature fills the right petal | VERIFIED-LIVE · REPRODUCIBLE | Preview log `transcript from preview-bridge -> SpeechInput: "you boil water in it"`, then the "Used for?" petal shows it; LEAF DC2 |
| A wrong name gets a hint from your own words, then the first sound, then the word | VERIFIED-LIVE · REPRODUCIBLE | Log `classify "jug" for kettle -> semantic` and `hint for kettle: "You boil water in it. It's a…"`; LEAF DC3; `Tests/node/whatsit-logic.test.ts` |
| Finding the word settles it on the object with a chime and raises the day's count | REPRODUCIBLE | LEAF DC4 |
| Tomorrow's words move the dots live, without a restart | VERIFIED-LIVE · REPRODUCIBLE | Realtime `targets` signal → REST re-read logged in the preview; therapist page end-to-end test; LEAF DC5 (bundled list) |
| Every button is reachable with one hand at the counter | MODELED · REPRODUCIBLE | Tray reach 52.8–56.8 cm from the shoulder, computed in `WhatsitPracticeLayout` tests; LEAF DC6 |
| Attempts reach the therapist's page live | VERIFIED-LIVE | `attempt` broadcast received in 55 ms; row stored in `attempts` |
| The AI layer agrees with clinicians on the kind of help a naming attempt calls for, 84.8% vs 53.9% spelling-distance | REPRODUCIBLE | [`eval/RESULTS.md`](eval/RESULTS.md), `eval/results/*.json`; `npm run report` in `eval/` re-renders it with no API calls |
| The AI feature check is right 97.1% of the time on 384 McRae features with mismatched controls | REPRODUCIBLE | [`eval/RESULTS.md`](eval/RESULTS.md) |
| The Lens model (`gemini-2.5-flash-lite` via Snap's gateway) behaves like the evaluated model (`gemini-3.5-flash-lite`) | NOT-CLAIMED | Different model ids; our API key could not reach 2.5 directly |
| Whatsit improves naming or recovery | NOT-CLAIMED | No user study. It's a practice aid built on a published technique |
| Comfort, dwell timing and real hand tracking on SPECS | NOT-CLAIMED | Tried only in the preview (feel unproven) |
| Real object recognition | NOT-CLAIMED | Objects are tagged once by a caregiver; the preview uses a stand-in counter |
| On-device speech recognition | NOT-CLAIMED in the demo | It runs only on SPECS; the preview uses the browser voice bridge |

## What is simulated (and where)
- **Kitchen:** a generated counter and objects stand in for the user's real kitchen.
- **Speech:** in the preview, the Web Speech API on the laptop feeds transcripts over the live channel (`companion/web/app/bridge`).
- **Therapist:** the "therapist" in the video is us using the deployed page and the MCP tools; `demo-home` is a demo household.
