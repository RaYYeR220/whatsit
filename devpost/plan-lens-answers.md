# plan-lens session record

The `plan-lens` skill from the Devpost Learn skill pack (`npx skills add challengepost/learn-specs --all -y`) was run on 7 Dec 2026 from this project folder, before any Lens code was written. Lens Studio 5.25.1 was open with the `lens-studio` MCP server connected, and the CLAD plugin (`ls-clad`) was installed.

We had already worked through the concept in an earlier design conversation, so the answers to the interview topics were written down before the session. At the start of the session I gave those notes as my answers. The skill skipped the topics they already covered and asked follow-ups only where an answer went past what Lens Studio's preview can show. The brief it wrote is `devpost/design-brief.md`.

## My answers, by interview topic

**1. The idea.**
A word-finding practice Lens for people with aphasia after a stroke. They know exactly what the thing in front of them is (their kettle, their mug) but the word won't come. Instead of flashcards on a tablet, they practise on the real objects in their own home, using semantic feature analysis (SFA), the standard speech-therapy technique where you describe a thing's features until the name comes back. It's called Whatsit, after the word you say when the real word won't come.

**2. The spatial moment.**
I'm standing at my kitchen counter and look at my kettle. A small dot on it grows. Six short labels bloom around the kettle like petals: what group is it, what do you use it for, what does it do, what does it look like, where is it, what goes with it. I say "you boil water in it" and that petal fills with my own words. When a few petals are filled, it asks "What's it called?". I say "jug…", it gently gives me a hint built from my own words, then the first sound "k…", and I say "kettle". The word settles on the kettle with a soft chime and stays there. Over the week my kitchen fills up with words I found again.

Why glasses:
- Practising on a picture doesn't carry over well to real life, and the evidence says untrained items improve less. Here the practice happens on the very object you'll need the word for.
- Most stroke survivors have weakness on one side, so hands-free and one-handed use matters.
- Your eyes stay on the object, not on a tablet.

**3. Product or overlay.**
It's an overlay on real things. The real version would know which object you're looking at.

Stand-in: a family member or therapist tags the objects once. They look at the object, pinch, and pick its word. In the preview, the "kitchen" is a virtual counter at real height with a few generated objects (kettle, mug, toaster, spoon, scissors). Any real furniture in the preview room (a chair, a lamp) is tagged the same way.

**4. Where things live.**

| Element | Placement |
|---|---|
| Petals | Around the object, about 25 to 30 cm from its centre, facing me, never covering the object |
| "What's it called?" card | Just above the object, about 15 cm up |
| Objects | On the counter, about 60 to 120 cm away, a little below eye level, so I look slightly down as when making tea |
| Day's progress | A small number next to the counter, not stuck to my face |

Text is big enough to read from a metre away.

**5. Hands.**
Many people after a stroke have only one good hand, and a research study with people with aphasia found pinching hard ("I have one hand!"). So the main way to choose is to look at something for about a second (dwell). Pinch with one hand also works. Three big buttons sit by the wheel: "Help me", "I said it" and "Skip".

You speak the features and the name. Each has a button that does the same job:
- "Help me" shows three big choices for a petal, and you pick the right one.
- "I said it" confirms the name if speech recognition misses it.

**6. When it shows.**
- Only today's 5 objects have a small dot. Nothing else is shown.
- The petals appear only while I'm practising that object, and fold away once the word is found.
- A found word shows big for a few seconds, then shrinks to a small label that appears only when I look at that object again.
- If today's next object is behind me, a soft chime and a small arrow at the edge of my view.
- At the end of the session, a short "4 of 5 words today" card, then it goes away.

**7. Done criteria.**
1. Looking at the kettle for about a second (or pinching its dot) opens the six petals around the kettle, all inside my view.
2. Saying or choosing "you boil water in it" fills the "use" petal with those words.
3. A wrong name ("jug") gives a hint built from my own petals; a second miss gives the first sound "k…"; a third plays the word.
4. Saying "kettle" (or pressing "I said it") settles the word on the kettle with a chime, and the day's count goes up by one.
5. When the therapist changes tomorrow's words from their side, the dots move to the new objects while the Lens is running.
6. Every button can be reached and pressed with one hand by someone standing at the counter.

**People and consent.**
Only the user's own home and their own voice. It never listens to or captions other people. Practice logs go to their own therapist only. Audio isn't stored, only the words.

**Out of scope.**
- Real object recognition
- Conversation help
- Any medical claim (it's a practice aid built on a published technique, not a treatment)
- More than one user in the Lens

**Risks.**
- The glasses' speech recognition only runs on the device, so in the preview the voice comes through the laptop microphone.
- Recognising speech from people with aphasia is harder than for typical speech, which is why every voice step has a button.
- Dwell timing and comfort are unproven without real glasses.

## Follow-ups the skill asked, and my decisions

**AI hints in the preview.** AI answers may not work in the preview, so the hint can't depend on them.

Decision: a three-layer hint.
1. AI, through Snap's Remote Service Gateway, checks features, tells what kind of miss a wrong name is, and words the hint from my petals.
2. If the AI doesn't answer within 3 seconds, the Lens builds the hint from a template using the petals I already filled ("You said: you boil water in it. It lives by the sink. It's a…"). The hint stays personal with no network.
3. If no petals are filled, it uses a pre-written hint for that object.

The Lens logs which source it used.

**The therapist's side in the preview.** Done criterion 5 depends on outside data, which the preview can't count on.

Decision: the therapist's page, and their AI assistant connected through a backend (Snap Cloud), set tomorrow's words, and the Lens listens for changes live. With no network, a "Load tomorrow's list" button in the caregiver setup panel (out of the patient's main view) loads a sample list built into the Lens.

Done criterion 5 now reads: "When tomorrow's words change (from the therapist's side, or from the bundled sample list when offline), the dots move to the new objects without restarting the Lens."
