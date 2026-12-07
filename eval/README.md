# Whatsit evaluation harness

This harness checks the language layer of Whatsit offline. It covers the two decisions the Lens makes about what a person says:

1. **Attempt classification → next cue.** After someone tries to name the object, their attempt is labelled `correct`, `semantic`, `phonological`, `neologism` or `none` (the AI layer may also say `unrelated`). The label picks the next cue:

   | label | next cue |
   | --- | --- |
   | correct | confirm |
   | semantic | first sound |
   | phonological | hear the word |
   | neologism / unrelated / none | hint built from their own feature words |

2. **Feature checking (SFA petals).** The person says a feature for one of six petals (group, use, action, properties, location, association). The Lens accepts it, or gently asks again.

Results live in [`RESULTS.md`](RESULTS.md). That file is generated from `results/*.json`; don't edit it by hand.

## Reproduce

Needs Node 24. The AI layer also needs `GEMINI_API_KEY` in the environment; the deterministic classifiers run without it.

```bash
cd eval
npm i
npm run eval      # pilot (20 + 20 items), cost/time estimate, then the full run
npm run report    # renders RESULTS.md from results/*.json
```

Useful flags (`npm run eval -- <flags>`):

| flag | what it does |
| --- | --- |
| `--skip-ai` | deterministic classifiers only, no network |
| `--pilot-only` | stop after the pilot and its estimate |
| `--model <id>` / `--fallback-model <id>` | call substitute models instead of the shipped ones. Recorded as a substitute in the results and flagged in the report. A preflight records how the shipped models answered. |
| `--rpm <n>` | client-side pacing, e.g. `--rpm 14` for a key limited to 15 requests/min |
| `--cache-only` | re-score from the resume cache with zero model calls, e.g. after the Lens module changed (cached timeouts get their fallback label from the current Lens classifier) |
| `--fresh` | ignore the resume cache (`results/ai_cache.jsonl`) and call the model for every item again |
| `--max-calls <n>` | lower the call cap (the hard ceiling is 1,500 per run, pilot included) |
| `--max-usd <x>` | abort after the pilot if the estimated cost is above `x` (default 1) |
| `--dev` | run on the dev split and write to `results/dev/` (prompt sanity checks; never reported) |

The latest results were produced with:

```bash
npm run eval -- --model gemini-3.5-flash-lite --rpm 14
```

The shipped models, `gemini-2.5-flash-lite` and its fallback `gemini-2.5-flash`, returned HTTP 404 ("no longer available to new users") for the evaluation API key, and the key is on the free tier (15 requests/min). `RESULTS.md` states this up front, with the preflight responses. On device the Lens calls Gemini through Snap's Remote Service Gateway, which may still serve the shipped models. Re-run without `--model` when you have a key that can call them.

The free tier also caps this model at 500 requests per day. The current AI results are therefore **partial**; `RESULTS.md` shows the coverage and scores every classifier on the same evaluated subset. After the quota resets (midnight Pacific), re-run the same command: it resumes from `results/ai_cache.jsonl`, does the feature items first, then naming. Repeat after each reset until `RESULTS.md` no longer says "partial". A paid key finishes in one run; drop `--rpm` for that.

Run limits: 3 s client timeout per call (a timeout falls back to the deterministic layer and is never retried). At most one retry, only on HTTP 429/5xx: it backs off (server hint, max 60 s) and then retries on the fallback model. Concurrency ≤ 8. At most 1,500 calls per run. If a per-day quota runs out, the run stops, writes `results/ai_partial.json` and resumes from the cache next time. The same applies if the process dies: finished items are appended to `results/ai_cache.jsonl` as they complete. The cache key is the models, a hash of the prompt files, and the input. Cached timeouts keep their failure record, but their label is always recomputed with the current deterministic layer. The API key is sent in a request header, and is never written to disk or logs.

## The prompts the Lens ships

The Lens copies these files verbatim:

| file | use |
| --- | --- |
| [`prompts/classify_attempt.system.txt`](prompts/classify_attempt.system.txt) | system instruction for attempt classification |
| [`prompts/classify_attempt.schema.json`](prompts/classify_attempt.schema.json) | `responseSchema` → `{"label": ...}` |
| [`prompts/check_feature.system.txt`](prompts/check_feature.system.txt) | system instruction for feature checking |
| [`prompts/check_feature.schema.json`](prompts/check_feature.schema.json) | `responseSchema` → `{"fits": true/false}` |
| [`prompts/generation_config.json`](prompts/generation_config.json) | temperature 0, 32 output tokens, JSON output, thinking off |
| [`prompts/models.json`](prompts/models.json) | primary/fallback model and the 3 s timeout |

Request body, identical in the harness (`classifiers/ai.ts`) and through the Remote Service Gateway (`Gemini.models({ model, type: "generateContent", body })`):

```json
{
  "systemInstruction": { "parts": [{ "text": "<classify_attempt.system.txt>" }] },
  "contents": [{ "role": "user", "parts": [{ "text": "{\"target\":\"kettle\",\"said\":\"um a kennel\"}" }] }],
  "generationConfig": { "temperature": 0, "maxOutputTokens": 32, "responseMimeType": "application/json",
                        "thinkingConfig": { "thinkingBudget": 0 }, "responseSchema": "<classify_attempt.schema.json>" }
}
```

The user turn is always `JSON.stringify` of the inputs: `{target, said}` or `{object, petal, said}`. That way a transcript can never break out of its field.

**Petal names are part of the contract.** The feature prompt names the petals `group`, `use`, `action`, `properties`, `location`, `association`. The Lens's `PETAL_IDS` (in `Assets/Scripts/WhatsitObjectData.ts`) are `group`, `use`, `action`, `looks`, `place`, `goes_with`. Before calling the model, the Lens should send `looks` → `properties`, `place` → `location`, `goes_with` → `association`. The alternative is to change the prompt to the Lens's names and re-run the feature set; editing any prompt file invalidates the resume cache by design. Gemini 3.x models reject `thinkingBudget`, so the harness drops it for those models only; the Lens must do the same if it moves to 3.x. An empty transcript is decided without a call (`none` / ask again). An unparseable answer counts as a failure and falls back.

## Classifiers

| file | what it is |
| --- | --- |
| `classifiers/baseline_exact.ts` | exact match after case/punctuation normalisation; everything else gets the own-words hint |
| `classifiers/baseline_editdistance.ts` | normalised Levenshtein: equal → correct, ≤ 0.5 → phonological, else neologism (never semantic) |
| `classifiers/baseline_accept.ts` | feature check that accepts everything (what the Lens does offline) |
| `classifiers/ai.ts` + `classifiers/gemini.ts` | the AI layer as shipped, with the deterministic fallback |
| `classifiers/lens_deterministic.ts` | adapter that imports the Lens's own `classifyAttempt(target, said)` from `../Assets/Scripts/` |

The Lens adapter searches `Assets/Scripts/` on every run and records the module's sha256 in the results. It currently finds `Assets/Scripts/WhatsitClassifyAttempt.ts`; if no module exported `classifyAttempt`, it would be reported as not evaluated. The module is imported and scored, and it replaces edit distance as the AI layer's timeout fallback. The Lens has no deterministic feature checker yet, so `lens_deterministic` is scored on naming only. It accepts a bare label or an object with a `label`/`kind`/`class` field. That module only knows related words for the Lens's own practice objects, so expect low semantic recall on Philadelphia Naming Test targets.

## How the test sets are built

`data/build.ts` makes them from `data/raw/` (seed 1207). Every choice lives in `data/config.ts`. Rebuilding gives byte-identical files.

**Naming set** (`data/naming.jsonl`, 975 items):

| MAPPD code | our gold label | cue | rows |
| --- | --- | --- | --- |
| S semantic | semantic | first sound | 125 |
| M mixed (meaning + sound) | semantic (also reported separately) | first sound | 125 |
| F formal (real word that sounds like the target) | phonological | hear the word | 125 |
| N neologism close in sound | phonological | hear the word | 125 |
| AN abstruse neologism | neologism | own-words hint | 125 |
| O unrelated real word | unrelated (own class; cue as neologism) | own-words hint | 125 |
| — target itself | correct | confirm | 100 |
| — target + light speech-to-text noise ("a kettle", "kettles", "um kettle", "it's a kettle", "Kettle.") | correct | confirm | 50 |
| — no response ("I don't know", "um", "", "can't", "no", …) | none | own-words hint | 75 |

- Rows are sampled from unique (target, production) pairs, with at most 2 per target within a code. That makes 125 per code rather than 150, which keeps a full run inside the 1,500-call cap.
- Real-word errors use MAPPD's orthographic transcription.
- Non-words (N, AN) have no spelling in MAPPD, so `data/ipa_respell.ts` respells their IPA with a fixed rule table (`kænət` → `kanet`).
- Macro-F1 is computed over the five Lens classes, with `unrelated` folded into `neologism` because the cue is the same. The per-code table keeps M and O separate.

**Feature set** (`data/features.jsonl`, 384 items, balanced):

- **Objects.** 22 household objects from the McRae norms: kettle, toaster, mug, cup, spoon, scissors, fork, knife, plate, bowl, pan, pot, stove, fridge, microwave, chair, sofa, lamp, pillow, broom, key, telephone.
- **Positives.** Real features named by ≥ 5 of 30 participants. Properties and use are capped at 3 per object (the norms are dominated by them). One sense error was dropped: a pan used for finding gold.
- **Petal mapping (WB_Label).**
  - superordinate → group
  - function → use
  - action, entity_behavior → action
  - external_surface_property, made_of, external_component → properties
  - location → location
  - associated_entity, participant → association
  - anything else is skipped
- **Phrasing.** Features are rewritten as speech: `used_for_boiling_water` → "used for boiling water", `inbeh_-_whistles` → "it whistles", `is_sharp` → "it's sharp". About a third get a telegraphic form ("boiling water", "sharp"), applied identically to each positive and its paired negative.
- **Negatives.** Each positive is paired with a wrong feature for the same petal. It is taken from a concept that is dissimilar to the object (McRae cosine ≤ 0.02) and must be distinctive (listed for ≤ 3 concepts; group labels exempt). Features the object itself has are excluded. A reviewer vetoed candidates that were plausibly true anyway (a spoon "found on tables", a sofa "has 2 arms"); the vetoes are listed in `config.ts`.

**Dev split** (`data/naming_dev.jsonl`, `data/features_dev.jsonl`): disjoint MAPPD rows, plus 4 different objects (blender, clock, umbrella, mirror). Prompt sanity checks use only this split.

## Files

```text
eval/
  data/         extract.ts, build.ts, config.ts, ipa_respell.ts, SOURCES.md, raw/ (source subsets), *.jsonl
  prompts/      the shipped prompt, schema and config files
  classifiers/  baselines, AI layer, Lens adapter
  run.ts        runs everything -> results/<classifier>.json, results/summary.json, results/ai_calls.jsonl
  metrics.ts    cue-decision accuracy, macro-F1, confusion matrices, Wilson intervals
  report.ts     results/*.json -> RESULTS.md
```

## Data citations

See [`data/SOURCES.md`](data/SOURCES.md):

- MAPPD-12K and ParAlg outputs: Casilio et al., 2023, CC BY 4.0.
- McRae et al., 2005 feature norms: non-commercial research/education use, citation required.
