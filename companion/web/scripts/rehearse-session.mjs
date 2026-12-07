// Plays a short practice session into the room as `attempt` broadcasts, the
// same events the Lens sends, so the therapist page can be checked without
// glasses. Broadcast only: nothing is written to the database, and a reload
// of the page clears it.
//
//   node scripts/rehearse-session.mjs [home_id]

import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://sgxyzknsmtxfpbdzctha.supabase.co";
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "sb_publishable_wF_LMq8N7seNFTMXRRx1FA_7ZBkq7iw";
const home = process.argv[2] || process.env.NEXT_PUBLIC_HOME_ID || "demo-home";

const session = [
  { word: "kettle", said: "jug", kind: "semantic", hint_level: 0, petals_filled: 3 },
  { word: "kettle", said: "kennel", kind: "phonological", hint_level: 1, hint_source: "ai", petals_filled: 3 },
  { word: "kettle", said: "kettle", kind: "correct", hint_level: 2, hint_source: "ai", petals_filled: 3 },
  { word: "mug", said: "mug", kind: "correct", hint_level: 0, petals_filled: 2 },
  { word: "toaster", said: "bread thing", kind: "semantic", hint_level: 0, petals_filled: 4 },
  { word: "toaster", said: "toaster", kind: "confirmed", hint_level: 1, hint_source: "template", petals_filled: 4 },
  { word: "spoon", said: null, kind: "none", hint_level: 0, petals_filled: 1 },
];

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const channel = createClient(url, key).channel(`home:${home}`);

await new Promise((resolve, reject) =>
  channel.subscribe((status) => {
    if (status === "SUBSCRIBED") resolve();
    else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") reject(new Error(status));
  }),
);

for (const step of session) {
  const payload = { hint_source: null, ...step, created_at: new Date().toISOString() };
  await channel.send({ type: "broadcast", event: "attempt", payload });
  console.log(`${step.word.padEnd(8)} said ${JSON.stringify(step.said)} -> ${step.kind}, hint ${step.hint_level}`);
  await wait(Number(process.env.STEP_MS || 1500));
}

process.exit(0);
