# Reviewing Whatsit in five minutes

The video: https://youtu.be/LZ-BuCylNzU

| Criterion | Where to look |
|---|---|
| **Design**: a complete, coherent product | The video (one uncut stretch in Lens Studio's preview), [`devpost/design-brief.md`](devpost/design-brief.md), and [`devpost/design-changes.md`](devpost/design-changes.md), which covers what the glasses' narrow view and one-handed users changed. It's a two-sided product: the Lens, plus the therapist's page at https://whatsit-therapist.vercel.app and an MCP server. |
| **Technical implementation**: CLAD, Lens Studio, Lens Studio MCP | [`devpost/clad-build-log.md`](devpost/clad-build-log.md) records every CLAD step, the fix cycle, and how each change was checked through the MCP. [`devpost/leaf-results.md`](devpost/leaf-results.md) has the LEAF scenario per done criterion. [`eval/RESULTS.md`](eval/RESULTS.md) is the offline test of the AI layer. `Tests/node/` holds the unit tests. |
| **Innovation**: off the beaten path | Semantic feature analysis, a standard speech-therapy technique, drawn around the person's real objects. It's voice-first, with a Gemini layer that classifies each miss the way clinicians do. The therapist's AI assistant can set the next day's words in the patient's kitchen over MCP. |
| **Presentation** | The video: problem, who it's for, the uncut demo, the therapist side, the proof, and what we learned. |

## The 60-second check
1. **Planning came before the build.** Commit `6457f67`, "Plan the Lens with plan-lens", comes before any `Assets/Scripts` file appears in `git log`.
2. **The petals bloom around the kettle.** See the screenshot at the top of the README, or the video at 0:24.
3. **The AI layer is measured, not assumed.** See `eval/RESULTS.md`. On 501 real aphasic naming attempts: 84.8% for the AI, 53.9% for spelling-distance, 46.1% for exact match.
4. **Every done criterion has a LEAF test.** See `devpost/leaf-results.md`.
5. **We say what we don't know.** See "Honest limits" in the README and [`CLAIMS.md`](CLAIMS.md).
