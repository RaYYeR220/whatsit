# Design changes after the brief

The brief (`design-brief.md`) was approved before building. These are the places where building it in Lens Studio's preview taught us something. Each entry has the reason for the change.

## 1. From a petal ring to two columns
- **Brief:** six petals in a ring about 25–30 cm around the object.
- **Built:** two columns of three petals, hugging the object: group, use and action on one side; looks, place and "goes with" on the other.
- **Why:** SPECS shows about ±13.5° horizontally. At arm's length, a 30 cm ring of 12 cm petals is about 65 cm wide and would spill out of view. The columns keep all six petals in view with the gaze on the kettle: ±12.3°, which is done criterion 1.

## 2. Looking is the main way to choose
- **Brief:** look at an object for about a second; pinch also works.
- **Built:** a one-second dwell on head gaze for dots, petals, "Help me" choices and the main buttons. Pinch still works everywhere.
- **Why:** most stroke survivors have weakness on one side. In a HoloLens co-design study with people with aphasia, a participant said "I have one hand!", and pinching small targets was a barrier.

## 3. The buttons moved off the counter
- **First build:** "Help me / I said it / Skip" sat in a tray in front of the object, and from the user's eye it covered the mug and the scissors in the front row.
- **Built:** the tray stays at arm's reach, about 75 cm, and drops until it no longer covers any object or petal. For back-row objects, the user nods slightly to bring it into view.
- **Trade-off we kept:** a short nod is better than buttons sitting on top of the very objects the person is trying to name.

## 4. Other dots get out of the way
While one word is being practised, the dots on the other objects hide. "Show only what's needed right now."

## 5. Hearing the word
- **Brief:** the third hint plays the word.
- **First build:** used Lens Studio's text-to-speech module. It is deprecated and stayed silent.
- **Built:** a calm, recorded clip for each tagged word. It works offline, and we transcribed each clip back to check it says exactly its word.

## 6. Telling misses apart
- **First build:** an everyday word that wasn't related to the target ("sofa" for kettle) was logged as "no response".
- **Built:** a separate `unrelated` kind. "No response" now means only silence, fillers ("um") or "I don't know".
- **Why:** an offline evaluation on 11,999 real naming errors from people with aphasia (MAPPD-12K) found 56 such cases in our test set. The therapist sees the real error type.

## 7. Feedback without judgement
When a name is wrong, the name card says what was heard, then one short, calm line: "Close in meaning." for a related word, "Sounds close." for a near-miss in sound. It says nothing for other misses. The hint ladder itself is unchanged from the brief: hint from your own words, then the first sound, then the word.

## 8. Voice in the preview
SPECS' speech recognition runs only on the device. In the preview, the voice comes from a small "voice bridge" page on the laptop. It uses the browser's speech recognition and sends final transcripts to the Lens over the same live channel the therapist uses. The bridge is used only in the editor; on the glasses, the on-device recognition is the only source.

## 9. AI with fallbacks everywhere
The Gemini layer is reached through Snap's Remote Service Gateway. It does three things:
- classifies a naming attempt;
- checks whether a spoken feature fits a petal;
- words the first hint from the user's own petals.

Each call races a 3-second timeout. On failure, the local classifier, an accept-by-default feature check, and the template and pre-written hints take over. The demo never depends on the network.
