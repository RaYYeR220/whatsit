# Whatsit

**Word-finding practice on the real objects in your home, for people with aphasia after a stroke. A Lens for SPECS.**

**Demo video (2:45):** https://youtu.be/LZ-BuCylNzU · **Therapist page:** https://whatsit-therapist.vercel.app

> After her stroke, Ana knows exactly what the thing on her counter is. She makes tea with it every morning. She just can't find the word. She calls it "the jug for heating water". It's a kettle.

About one in three strokes leaves aphasia behind, and difficulty finding words is "essentially universal" in aphasia (ASHA). Speech therapy helps, but people get minutes of it a day. Words practised on flashcards and tablets also carry over less to real life than the ones practised directly.

Whatsit moves the practice onto the real kettle, in the person's own kitchen, with their hands free.

![The six petals around the kettle in Lens Studio's preview](docs/images/petals-kettle.jpg)

## What it does

1. **Look at the kettle for a second.** A small dot on it grows, and six petals open around the real object. No pinch is needed, because most stroke survivors have one weak hand; pinch still works.
2. **Say what you know.** The petals are the six questions of *semantic feature analysis*, a standard speech-therapy technique:
   - What group?
   - Used for?
   - What it does?
   - Looks like?
   - Where is it?
   - Goes with?

   "You boil water in it" fills *Used for?* with your own words.
3. **Try the name.** Say "jug" and the card answers *"Close in meaning."* with a hint built from your own petals: *"You boil water in it… It's a…"*. Miss again and you get the first sound, *"k…"*. Miss a third time and you hear the word.
4. **Find it.** "Kettle". A soft chime, the word settles on the kettle and stays there, and the day's count goes up. Over the week, the kitchen fills with words found again.
5. **The therapist sees it live.** Their page shows each attempt as it happens and what kind of miss it was: semantic, sound-alike, unrelated, or no response. They set tomorrow's words from the page, or by asking their AI assistant over MCP, and the dots move to the new objects while the Lens is running.

![A hint built from her own words](docs/images/hint-own-words.jpg)

![The therapist sends tomorrow's words and the dots move in the room](docs/images/therapist-live.jpg)

## Why glasses

- **It shares your view.** The object you're looking at is the exercise.
- **It draws in the world.** The petals and the found word sit on the real kettle, not on a picture of one.
- **It leaves your body free.** Gaze selects, so no hands are needed, and your eyes stay on the object instead of a tablet.

## How it's built

```
              plan-lens (Devpost skill pack) ──► devpost/design-brief.md
                                                        │
                              CLAD (ls-clad) + Lens Studio MCP build the Lens
                                                        ▼
 ┌──────────────── Lens (SPECS 27, InteractionKit/UIKit 4.0, TypeScript) ────────────────┐
 │ gaze dwell ─► petals ─► SpeechInput ─► classifier ─► hint ladder ─► found word + chime │
 │                            ▲               │  ▲            │                            │
 │        on-device ASR ──────┘               │  └── Gemini via Remote Service Gateway     │
 │   (preview: voice bridge)                  │       (3 s timeout → local fallbacks)      │
 └────────────────────────────────────────────┼───────────────────────────────────────────┘
                     attempts (REST + live)   │   targets (signal → REST re-read)
                                              ▼
                       Supabase (Realtime channel + tables) ◄── therapist page · MCP tools
```

| Part | Where | What it is |
|---|---|---|
| The Lens | `Assets/`, `Packages/`, `whatsit.esproj` | Lens Studio 5.25 project for SPECS. 31 TypeScript files: the pure logic is unit-tested in Node, and the UI is built on UIKit 4.0. |
| Planning | `devpost/` | The approved brief from `plan-lens`, the interview record, design changes after the brief, the CLAD build log, and LEAF results. |
| Tests | `Assets/Tests/Leaf/`, `Tests/node/` | LEAF scenarios for every done criterion, and a Node test suite for the logic modules. |
| Therapist side | `companion/web` | Next.js page: today's words, live attempts, choose the words. Also `/bridge`, the preview voice bridge. |
| Therapist's assistant | `companion/mcp` | MCP server with `get_progress`, `recent_attempts` and `set_words`. |
| Evaluation | `eval/` | Offline test of the AI layer's prompts on real aphasic naming errors (MAPPD-12K) and on feature norms (McRae 2005). |

Built with Snap's **CLAD** agents through the **Lens Studio MCP**:

- planned with the Devpost Learn skill pack;
- 8 models from SPECS text-to-3D;
- 6 sounds synthesized locally;
- 11 UIKit modules;
- scene bootstrapped with `VirtualScene`;
- audited, fixed and LEAF-tested by CLAD's agents.

The step-by-step record is in [`devpost/clad-build-log.md`](devpost/clad-build-log.md).

## Evidence

- **Done criteria:** LEAF results in [`devpost/leaf-results.md`](devpost/leaf-results.md).
- **AI layer, offline:**
  - On 501 real naming attempts by people with aphasia (a random sample from MAPPD-12K plus correct and no-response controls), the Gemini layer agrees with clinicians' error codes on which kind of help an attempt calls for **84.8%** of the time (95% CI 81.4–87.7). Spelling-distance matching gets 53.9% and exact matching 46.1%. It missed none of the 77 correct answers.
  - On 384 spoken features for 22 household objects (McRae norms, with mismatched features as a negative control), it accepts or rejects correctly **97.1%** of the time.
  - Details and honest limits are in [`eval/RESULTS.md`](eval/RESULTS.md).
- **Unit tests:** `node --import ./Tests/node/ts-resolve.mjs --test "Tests/node/*.test.ts"` gives 21/21.
- **For reviewers:** [`JUDGES.md`](JUDGES.md) is a five-minute path, and [`CLAIMS.md`](CLAIMS.md) is the claims ledger.

## Run it

1. Open `whatsit.esproj` in Lens Studio 5.25 or later.
2. Set the Preview to SPECS 27 and Interactive (Sunlit Room).
3. Look down at the counter and rest your gaze on the kettle.
4. Voice in the preview: open https://whatsit-therapist.vercel.app/bridge in Chrome and press *Start listening*.
5. Therapist's page: https://whatsit-therapist.vercel.app.

The AI layer needs Remote Service Gateway tokens, generated from Lens Studio while signed in. Without them, the local fallbacks run.

## Honest limits

- **Practice aid only.** Whatsit is not a treatment and makes no therapeutic claim. It has not yet been used by a person with aphasia.
- **No real recognition.** The glasses don't recognize objects. A caregiver or therapist tags them once, and in the preview the kitchen is a stand-in counter with generated objects.
- **Speech recognition in the preview.** On-device speech recognition only runs on SPECS. In the preview, voice comes through the browser bridge. Recognizing aphasic speech is hard, so every voice step has a button.
- **Partial evaluation.** The naming evaluation covers 501 of 975 items, a random subset, because the free API quota ran out. It uses written transcriptions of picture-naming errors, not live speech about real objects. The offline runs used `gemini-3.5-flash-lite`; the Lens calls `gemini-2.5-flash-lite` through Snap's gateway.
- **Open demo room.** The demo channel is a public Realtime channel with no accounts. A real deployment needs sign-in, per-home access and private channels.
- **Unproven feel.** Comfort, dwell timing and hand reach haven't been tried on real glasses.

## Credits

- Data: MAPPD-12K (Casilio et al., 2023, CC BY 4.0); McRae et al. (2005) feature norms (non-commercial research and educational use).
- Sources for the clinical facts are listed in [`eval/data/SOURCES.md`](eval/data/SOURCES.md) and [`docs/sources.md`](docs/sources.md).
- MIT licence.
