import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Pick up companion/.env when it exists, so a local checkout works without
// repeating the token in the assistant's config. Variables already set in the
// environment win over the file.
const companionEnv = resolve(dirname(fileURLToPath(import.meta.url)), "../../.env");
if (existsSync(companionEnv)) process.loadEnvFile(companionEnv);

/**
 * The public demo backend. The publishable key is meant to ship in clients:
 * row level security lets it read words and log attempts, nothing more.
 * Point the server elsewhere with SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.
 */
const DEMO_BACKEND = {
  url: "https://sgxyzknsmtxfpbdzctha.supabase.co",
  publishableKey: "sb_publishable_wF_LMq8N7seNFTMXRRx1FA_7ZBkq7iw",
};

export const config = {
  supabaseUrl: (process.env.SUPABASE_URL || DEMO_BACKEND.url).replace(/\/+$/, ""),
  publishableKey: process.env.SUPABASE_PUBLISHABLE_KEY || DEMO_BACKEND.publishableKey,
  therapistToken: process.env.THERAPIST_TOKEN || undefined,
  defaultHomeId: process.env.WHATSIT_HOME_ID || "demo-home",
  /** Days are counted in this time zone. Defaults to the machine's own. */
  timeZone: process.env.WHATSIT_TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone,
};
