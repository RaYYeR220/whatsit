// LeafIndex.ts — registers the Whatsit done-criteria scenarios with LEAF.
// Attached to the scene-root SceneObject "LeafIndex". One scenario file per done criterion;
// a file with two input paths (pinch/gaze, voice/choice, ...) is registered once per path.

import {scenariosIndex} from "Leaf.lspkg/Scenarios/decorator/ScenarioIndexDecorator"
import {ScenarioMetadata} from "Leaf.lspkg/Scenarios/scenario/ScenarioMetadata"
import {WhatsitDC1PetalsOpen} from "./WhatsitDC1PetalsOpen"
import {WhatsitDC2UsePetal} from "./WhatsitDC2UsePetal"
import {WhatsitDC3HintLadder} from "./WhatsitDC3HintLadder"
import {WhatsitDC4WordFound} from "./WhatsitDC4WordFound"
import {WhatsitDC5TomorrowList} from "./WhatsitDC5TomorrowList"
import {WhatsitDC6OneHandReach} from "./WhatsitDC6OneHandReach"

@component
export class LeafIndex extends BaseScriptComponent {
  @scenariosIndex
  static scenariosIndex: ScenarioMetadata[] = [
    {
      id: "dc1-pinch-opens-petals",
      typename: WhatsitDC1PetalsOpen.getTypeName() as any,
      parameters: {path: {type: "enum", default: "pinch", options: ["pinch", "gaze"]}},
    },
    {
      id: "dc1-gaze-opens-petals",
      typename: WhatsitDC1PetalsOpen.getTypeName() as any,
      parameters: {path: {type: "enum", default: "gaze", options: ["pinch", "gaze"]}},
    },
    {
      id: "dc2-voice-fills-use-petal",
      typename: WhatsitDC2UsePetal.getTypeName() as any,
      parameters: {path: {type: "enum", default: "voice", options: ["voice", "choice"]}},
    },
    {
      id: "dc2-choice-fills-use-petal",
      typename: WhatsitDC2UsePetal.getTypeName() as any,
      parameters: {path: {type: "enum", default: "choice", options: ["voice", "choice"]}},
    },
    {
      id: "dc3-hint-ladder",
      typename: WhatsitDC3HintLadder.getTypeName() as any,
    },
    {
      id: "dc4-voice-settles-word",
      typename: WhatsitDC4WordFound.getTypeName() as any,
      parameters: {path: {type: "enum", default: "voice", options: ["voice", "button"]}},
    },
    {
      id: "dc4-isaidit-settles-word",
      typename: WhatsitDC4WordFound.getTypeName() as any,
      parameters: {path: {type: "enum", default: "button", options: ["voice", "button"]}},
    },
    {
      id: "dc5-load-tomorrow-moves-dots",
      typename: WhatsitDC5TomorrowList.getTypeName() as any,
      parameters: {path: {type: "enum", default: "button", options: ["button", "api"]}},
    },
    {
      id: "dc5-settargets-moves-dots",
      typename: WhatsitDC5TomorrowList.getTypeName() as any,
      parameters: {path: {type: "enum", default: "api", options: ["button", "api"]}},
    },
    {
      id: "dc6-ik-one-hand-reach",
      typename: WhatsitDC6OneHandReach.getTypeName() as any,
      parameters: {mode: {type: "enum", default: "ik", options: ["ik", "fallback"]}},
    },
    {
      // Same flow with simulated presses + a <= 65 cm shoulder-reach check: the verdict used while
      // LEAF's IK direct pinch registers no hover in the Lens Studio preview (see devpost/leaf-results.md).
      id: "dc6-reach-distance-fallback",
      typename: WhatsitDC6OneHandReach.getTypeName() as any,
      parameters: {mode: {type: "enum", default: "fallback", options: ["ik", "fallback"]}},
    },
  ]
}
