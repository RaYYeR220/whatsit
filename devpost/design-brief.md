---
status: approved
---

# Design brief: Whatsit

<!-- Filled in by plan-lens from the learner's interview. Use the learner's words. Mark any value they didn't choose as (default). -->

## The one spatial moment
I'm standing at my kitchen counter and look at my kettle. A small dot on it grows. Six short labels bloom around the kettle like petals: what group is it, what do you use it for, what does it do, what does it look like, where is it, what goes with it. I say "you boil water in it" and that petal fills with my own words. When a few petals are filled, it asks "What's it called?". I say "jug…", it gently gives me a hint built from my own words, then the first sound "k…", and I say "kettle". The word settles on the kettle with a soft chime and stays there. Over the week my kitchen fills up with words I found again.

Who it's for: people with aphasia after a stroke. They know exactly what the thing in front of them is (their kettle, their mug), but the word won't come. Whatsit is word-finding practice on the real objects in their own home, using semantic feature analysis (SFA): the standard speech-therapy technique where you describe a thing's features until the name comes back. The name is the word you say when the real word won't come.

## Why it belongs on glasses
- Uses: shares your view (the object you're looking at is the practice target), draws in the world (the petals bloom around the real kettle, and found words stay on the objects), leaves your body free (hands-free and one-handed; most stroke survivors have weakness on one side).
- Why it's better than the phone or laptop version: flashcards and tablet apps practise on pictures, and practice on pictures doesn't carry over well to real life; untrained items improve less. Here the practice happens on the very object you'll need the word for, in the place you use it, with your eyes on the object instead of a tablet and no device to hold.

## Product or overlay
- Type: overlay. It responds to real objects in the user's home.
- What the real version would sense: which object you're looking at.
- Stand-in for the preview: a family member or therapist tags the objects once. They look at the object, pinch, and pick its word. In the preview, the "kitchen" is a virtual counter at real height with a few generated objects (kettle, mug, toaster, spoon, scissors), plus any real furniture in the preview room (a chair, a lamp) tagged the same way. The tagging step is visible in the scene.

## Where things live
- Where the user is looking during the main task: slightly down at the counter, like when making tea.
- Kitchen counter (stand-in): about 90 cm high, 120 cm wide, 60 cm deep (default), 60 to 120 cm in front of the user, a little below eye level.
- Objects: on the counter, at real size (kettle about 25 cm tall, mug about 10 cm) (default sizes), spaced so each object's petals don't overlap a neighbour's (default).
- Petals: six labels around the object, about 25 to 30 cm from its centre, facing me, never covering the object. Each petal about 12 x 6 cm with text at least 2 cm tall (default sizes).
- "What's it called?" card: just above the object, about 15 cm up.
- Day progress (for example "2 of 5"): a small number next to the counter, not stuck to my face.
- Buttons ("Help me", "I said it", "Skip"): beside the wheel, below the object's petals, each at least 8 cm wide (default size).
- Text is big: readable from a metre away.

## Hands and input
- Choose an object, a petal or a choice: look at it for about a second (dwell). Pinch with one hand also works. Many people after a stroke have only one good hand, and a research study with people with aphasia found pinching hard ("I have one hand!"), so dwell is the main way and pinch is the backup.
- Speak the features and the name.
- "Help me" (button): shows three big choices for the current petal; look at or pinch the right one. This is the button that does the same job as speaking a feature.
- "I said it" (button): confirms the name if speech recognition misses it. This is the button that does the same job as speaking the name.
- "Skip" (button): moves on to the next object.
- Caregiver/therapist setup panel (tagging objects, "Load tomorrow's list"): kept off to the side of the counter, not in the patient's main view.
- Targets are big and highlight when aimed at.
- Voice (if any) and the button that does the same job: speaking a feature = "Help me" choices; speaking the name = "I said it".

## AI, voice and data
- The hint is a three-step ladder: (1) a hint built from my own petals ("You said: you boil water in it. It lives by the sink. It's a…"), then (2) the first sound "k…", then (3) hear the word.
- AI (through Snap's Remote Service Gateway) checks whether a spoken feature fits the object and petal, tells what kind of miss a wrong name is (a related word like "jug", a sound-alike like "kennel", or a made-up word), and words the hint from my petals.
- If the AI doesn't answer within 3 seconds, the Lens builds the hint itself from a template using the petals I already filled, so the hint stays personal with no network.
- If no petals are filled, it uses a pre-written hint for that object.
- The Lens logs which of the three hint sources it used.
- The therapist's side: the therapist's page, and their AI assistant connected through a backend (Snap Cloud), sets tomorrow's words. The Lens listens for changes and moves the dots while it's running. With no network, "Load tomorrow's list" in the setup panel loads a sample list built into the Lens.
- Practice logs go to the user's own therapist only. Audio isn't stored, only the words.

## When things show
- Today's 5 objects: only these have a small dot; nothing else is shown. A dot grows when I look at it.
- Petals: appear only while I'm practising that object, and fold away once the word is found.
- A found word: shows big for a few seconds, then shrinks to a small label that appears only when I look at that object again.
- End of the session: a short "4 of 5 words today" card, then it goes away.
- If something needs attention out of view: if today's next object is behind me, a soft chime and a small arrow at the edge of my view.

## Done criteria
Each one can be checked in Lens Studio's preview.
1. Looking at the kettle for about a second (or pinching its dot) opens the six petals around the kettle, all inside my view.
2. Saying or choosing "you boil water in it" fills the "use" petal with those words.
3. A wrong name ("jug") gives a hint built from my own petals; a second miss gives the first sound "k…"; a third plays the word.
4. Saying "kettle" (or pressing "I said it") settles the word on the kettle with a chime, and the day's count goes up by one.
5. When tomorrow's words change (from the therapist's side, or from the bundled sample list when offline), the dots move to the new objects without restarting the Lens.
6. Every button can be reached and pressed with one hand by someone standing at the counter.

## Out of scope
- Real object recognition (objects are tagged once by a caregiver or therapist).
- Conversation help, or listening to or captioning other people.
- Any medical claim: it's a practice aid built on a published technique, not a treatment.
- More than one user in the Lens.

## Risks and open questions
- The glasses' speech recognition only runs on the device, so in the preview the voice comes through the laptop microphone.
- Recognising speech from people with aphasia is harder than for typical speech, which is why every voice step has a button.
- The AI hint and feature check may not answer in the preview; the template hint and pre-written hints cover it.
- The live therapist update depends on the network and Snap Cloud; the bundled sample list covers it offline.
- "Over the week my kitchen fills up with words" spans sessions; the preview shows one session.
- Dwell timing and comfort are unproven without real glasses (feel unproven).

## Build notes for CLAD
- Build for SPECS so it runs and can be demonstrated in Lens Studio's preview. No SPECS device is available.
- Use Spectacles Interaction Kit (SIK) and UI Kit for all interactions, so they work with the mouse in Interactive Preview and with LEAF.
- Build any stand-in exactly as described above, and keep it obvious in the scene.
- Use real-world scale in centimeters. Keep content inside the user's view during the main task.
- The display is additive: black renders as transparent. Don't rely on black or very dark content to be seen; keep text light and readable from where the user stands.
- Get the basic flow working first, then add detail.
- Write LEAF scenarios for each done criterion, run them in preview, and report which pass. Say which criteria have no test.
- Don't record, identify, or follow people.

## After the build: judge it
This part is for you, after CLAD finishes.

1. **Does it work?** Ask your agent which LEAF tests passed and which done criteria have no test.
2. **Walk around it.** Open the preview in Interactive Preview. Use WASD to move, Q and E to go down and up, and right-drag (or hold Shift) to look around. Clicking acts as a pinch. Stand where a user would and look at the task.
3. **Ask the three questions.**
   - Does it use what I'm looking at?
   - Does it put something in my space, where it belongs?
   - Does it free my hands or let me keep my eyes up?
   - Would it be just as good on a phone? If so, what would make it need the glasses?
4. **Check comfort.**
   - Everything I need is in view while I do the task. Nothing sits at the edges, behind me, or stuck to my face.
   - Every control is within reach of someone standing there.
   - Text reads easily from where I stand. No dark UI disappearing.
   - Things show when needed and get out of the way.
5. **Label what you know.** Write "logic proven" next to anything the tests and preview show working, and "feel unproven" next to anything only real glasses could tell you (comfort over time, real hand tracking, real recognition).
6. **Fix with design notes, not code.** Tell your agent what to change in design terms, for example: "Move the step card 15 cm lower and next to the pan. Make the Next button twice as big. Re-run the tests." If a fix takes under a minute, like nudging a panel, do it yourself in the scene.
7. **Submit.** Record a video under 3 minutes of your Lens in the preview, public on YouTube. Make your repo public with your Lens Studio project and this `devpost/` folder. Details are on the hackathon site: https://learn-specs.devpost.com/resources
