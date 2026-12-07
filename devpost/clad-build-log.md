# How Whatsit was built: CLAD, Lens Studio and the Lens Studio MCP

This file is the build record behind `design-brief.md`. Planning came first: the `plan-lens` skill from the Devpost Learn skill pack wrote and approved the brief at 02:07 CET on 7 Dec 2026, commit `6457f67`, before any Lens code existed. Everything below happened after that.

Tools:

- Lens Studio 5.25.1 with its built-in MCP server.
- Snap's CLAD plugin (`ls-clad` 1.1.0) in a coding agent.
- The project target was SPECS 27, previewed in Interactive Preview (Sunlit Room).

## 1. The build prompt

The build started from the skill pack's own hand-off prompt:

> Read devpost/design-brief.md and build it for SPECS. Follow the brief closely. Get the basic flow working first, then add detail. Write and run LEAF tests for each done criterion, and tell me which pass.

We added one paragraph of "engineering seams" so later live services could plug in without rewrites: one speech entry, one hint engine, a pure classifier, one targets store, and one object-data file.

## 2. CLAD's pipeline, step by step

`/lens-studio-router` gated the environment: version 5.25.1, MCP reachable, project match, and sign-in. It then handed off to `/specs-build-experience`, which ran each step as its own sub-agent and in parallel waves where the dependencies allowed. Every step returned a structured result, which we kept with the project. The headline of each is below.

| Step | CLAD agent | What it produced |
|---|---|---|
| init | `step-init` | Checked and fixed the SPECS project: Camera with DeviceTracking World, preview on SPECS 27 Interactive, InteractionKit / UIKit / Motion / Icons 4.0.0. |
| plan-assets | `step-plan-assets` | Tier "interactive", theme, and the asset manifest: 8 meshes, 6 sounds, 12 icons, 1 UI with 11 elements. Music deliberately left out so it can't mask the user's voice. |
| plan | `step-plan` | Spatial layout, script plan (29 files), UI interface contract, and LEAF hooks per done criterion. **Design change:** the brief's 25–30 cm petal ring would not fit SPECS' ±13.5° view at 110 cm, so the petals became two 3-petal columns hugging the object. |
| proxy → mesh | `step-proxy`, `step-mesh` (+ 8 × `step-mesh-verify`) | Placeholder boxes in seconds, then 8 real models from **SPECS text-to-3D**: counter, kettle, mug, toaster, spoon, scissors, teapot, bowl. Each was resized to real size, grounded, and verified from preview captures. |
| sfx | `step-sfx` | 6 sounds synthesized locally with `/build-sfx`: word-found chime, petal bloom, petal fill, hint cue, out-of-view chime, select tick. |
| icons | `step-icons` | 12 Material icons through the `IconSelector` MCP tool. `close` failed to import, so we used `cancel`. |
| skeleton | `step-skeleton` | Kitchen stand-in and system roots placed with one `VirtualScene` apply. Every object sits on the 90 cm counter top. |
| ui | `step-ui` (+ module authors) | 11 UI modules on UIKit 4.0 against the planned interface contract. |
| scripts | `step-scripts` (+ 13 file authors) | 20 TypeScript files plus a Node test suite for the pure logic modules: classifier, hint ladder, layout math, dwell. |
| bootstrap | `step-bootstrap-ui`, `step-bootstrap-scripts`, `step-bootstrap-refit` | 11 UI roots, 5 system components and 18 wired references, using 3 `VirtualScene` applies plus targeted `scene-graphql` writes. After a recompile, the startup log was clean. Refit measured every mesh at exactly its planned size, so no change was needed. |
| audit | `step-audit-static`, `step-audit-runtime` | A read-only audit found 1 hard and 10 soft issues. Examples: a 715-line UI file, dead inspector knobs, and a deprecated text-to-speech path that would never speak. All were fixed in the next cycle. |

## 3. Fix cycle and live services

These were made with CLAD agents and skills, as targeted fixes rather than a rebuild.

- **`step-ui` (fix mode):** split the dot UI (715 → 218 + 420 + 193 lines), moved the shared UI vocabulary into its own module, and removed the dead knobs.
- **`step-scripts` (fix mode):** made the following changes; Node tests 21/21 pass.
  - Added a new attempt kind, `unrelated`. The offline evaluation found 56 real-word misses that had been labelled "no response".
  - Added a calm feedback line on the name card ("Close in meaning." / "Sounds close.").
  - "Hear the word" now plays recorded clips instead of the deprecated text-to-speech.
  - The button tray now moves so it never covers the objects on the counter.
  - Other objects' dots hide while a word is being practised.
- **Live services, using the CLAD skills `/specs-websocket`, `/specs-internet`, `/specs-ai-remote-service` and `/lens-api`:**
  - A Supabase Realtime (Phoenix) WebSocket client for the therapist's room and the preview voice bridge.
  - A REST attempt log.
  - A Gemini layer through Snap's **Remote Service Gateway**. RSG tokens were generated with CLAD's token action.
  - The AI prompts are the same files we evaluated offline, in `eval/prompts`.

## 4. How we checked the work in the preview, through the MCP

- `RecompileTypeScriptTool` after every change.
- `RunAndCollectLogsTool` for startup logs. Example: `joined realtime:home:demo-home`, `AI layer ready: gemini-2.5-flash-lite`.
- `QueryRuntimeSceneTool` to read live state, for example the six `Petal_*` interactables after a dwell on the kettle.
- `MovePreviewCamera` and `PreviewInteractTool` to look and pinch.
- `CapturePanelScreenshotTool` for visual checks.
- LEAF scenarios for every done criterion (see `leaf-results.md`).

## 5. Things that went wrong, and what we learned

- **Preview tools need LEAF.** Our first preview interaction auto-installed a helper package that depends on LEAF before LEAF was trusted, and that broke the TypeScript compile. Lesson: install LEAF first and click "Trust and Load".
- **Plugin dialogs block the editor.** Installing the Remote Service Gateway package opened a plugin permission dialog behind other windows. Lens Studio's asset sync waited on it for about 25 minutes until it was accepted.
- **The default model wasn't available on our key.** The `gemini-2.5-*` models we planned for weren't available to our own Gemini API key, so the offline evaluation used `gemini-3.5-flash-lite`. The Lens uses `gemini-2.5-flash-lite` through RSG, which accepts it. Both are recorded in `eval/RESULTS.md`.
