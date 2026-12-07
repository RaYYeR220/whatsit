// Sends a room event the way the preview voice bridge or the therapist page would, so the
// running Lens can be rehearsed from a terminal.
//
//   node scripts/send-transcript.mjs "you boil water in it"   final transcript (default)
//   node scripts/send-transcript.mjs --partial "you boil"     partial transcript
//   node scripts/send-transcript.mjs --targets                targets refresh signal; the Lens
//                                                             re-reads today's row over REST
//   node scripts/send-transcript.mjs --listen 30              print `attempt` events from the
//                                                             glasses for 30 s (what the page sees)
//
// Uses the publishable key (public by design) and @supabase/supabase-js from companion/web.

import { createRequire } from "node:module";

const require = createRequire(new URL("../web/package.json", import.meta.url));
const { createClient } = require("@supabase/supabase-js");

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://sgxyzknsmtxfpbdzctha.supabase.co";
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "sb_publishable_wF_LMq8N7seNFTMXRRx1FA_7ZBkq7iw";
const HOME_ID = process.env.NEXT_PUBLIC_HOME_ID || "demo-home";
const TOPIC = `home:${HOME_ID}`;

const args = process.argv.slice(2);
const mode = args[0] === "--targets" ? "targets" : args[0] === "--listen" ? "listen" : "transcript";
const partial = args[0] === "--partial";
const text = (partial ? args.slice(1) : args).join(" ").trim();

if (mode === "transcript" && !text) {
  console.error('usage: node scripts/send-transcript.mjs "you boil water in it"');
  process.exit(1);
}

const client = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });
const channel = client.channel(TOPIC, { config: { broadcast: { self: false, ack: true } } });

function joined() {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out joining " + TOPIC)), 10000);
    channel.subscribe((state, err) => {
      if (state === "SUBSCRIBED") {
        clearTimeout(timer);
        resolve();
      } else if (state === "CHANNEL_ERROR" || state === "TIMED_OUT") {
        clearTimeout(timer);
        reject(err || new Error(state));
      }
    });
  });
}

async function todayRow() {
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const { data, error } = await client
    .from("targets")
    .select("day, words, updated_by")
    .eq("home_id", HOME_ID)
    .lte("day", day)
    .order("day", { ascending: false })
    .limit(1);
  if (error) throw error;
  return data && data[0];
}

try {
  if (mode === "listen") {
    const seconds = Number(args[1]) > 0 ? Number(args[1]) : 30;
    channel.on("broadcast", { event: "attempt" }, ({ payload }) => {
      console.log(new Date().toISOString(), "attempt", JSON.stringify(payload));
    });
    await joined();
    console.log(`listening on ${TOPIC} for ${seconds} s`);
    await new Promise((r) => setTimeout(r, seconds * 1000));
  } else {
    await joined();
    let event;
    let payload;
    if (mode === "targets") {
      const row = await todayRow();
      event = "targets";
      // A refresh signal only: the Lens ignores these words and re-reads the row itself.
      payload = { day: row ? row.day : null, words: row ? row.words : [], by: "rehearsal" };
    } else {
      event = "transcript";
      payload = { text, final: !partial, source: "preview-bridge" };
    }
    const result = await channel.send({ type: "broadcast", event, payload });
    console.log(`${event} -> ${TOPIC}: ${JSON.stringify(payload)} (${result})`);
  }
} catch (e) {
  console.error("failed:", e && e.message ? e.message : e);
  process.exitCode = 1;
} finally {
  await client.removeChannel(channel);
  client.realtime.disconnect();
  // Let the socket finish closing (exiting mid-close trips a libuv assert on Windows);
  // the unref'd timer only fires if something still holds the event loop open.
  setTimeout(() => process.exit(process.exitCode ?? 0), 500).unref();
}
