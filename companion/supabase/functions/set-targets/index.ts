// set-targets: the therapist (or their assistant) chooses the words a home practises.
//
//   POST /functions/v1/set-targets
//   x-therapist-token: <token>
//   { "home_id": "demo-home", "words": ["kettle", "mug"], "day"?: "YYYY-MM-DD", "by"?: "therapist" | "assistant" }
//
// 1. Checks the token against the THERAPIST_TOKEN secret, or, when that secret
//    is not set, against the SHA-256 digest stored for the home in
//    public.therapist_access.
// 2. Upserts public.targets for (home_id, day). Day defaults to today (UTC).
// 3. Broadcasts a `targets` event on the Realtime channel `home:<home_id>`, so
//    the glasses in that home switch to the new words while they are worn.

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "content-type, x-therapist-token, authorization, apikey, x-client-info",
};

const MAX_WORDS = 12;
const MAX_WORD_LENGTH = 24;
const WORD_PATTERN = /^[a-z]+(?:[ -][a-z]+)*$/;
const HOME_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const AUTHORS = ["therapist", "assistant"] as const;
type Author = (typeof AUTHORS)[number];

class BadRequest extends Error {}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
  );
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time comparison of two hex digests. */
function sameDigest(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function expectedDigest(homeId: string): Promise<string | null> {
  const secret = Deno.env.get("THERAPIST_TOKEN");
  if (secret) return sha256Hex(secret);

  const { data, error } = await admin
    .from("therapist_access")
    .select("token_sha256")
    .eq("home_id", homeId)
    .maybeSingle();
  if (error) throw error;
  return data?.token_sha256 ?? null;
}

async function isAuthorised(homeId: string, token: string | null): Promise<boolean> {
  if (!token) return false;
  const expected = await expectedDigest(homeId);
  return expected !== null && sameDigest(await sha256Hex(token), expected);
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

function parseDay(value: unknown): string {
  if (value === undefined || value === null || value === "") return todayUtc();
  if (typeof value !== "string" || !DAY_PATTERN.test(value)) {
    throw new BadRequest("day must look like YYYY-MM-DD");
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new BadRequest(`${value} is not a real date`);
  }
  return value;
}

function parseWords(value: unknown): string[] {
  if (!Array.isArray(value)) throw new BadRequest("words must be a list");

  const words: string[] = [];
  for (const raw of value) {
    if (typeof raw !== "string") throw new BadRequest("every word must be text");
    const word = raw.trim().toLowerCase().replace(/\s+/g, " ");
    if (word.length === 0 || word.length > MAX_WORD_LENGTH || !WORD_PATTERN.test(word)) {
      throw new BadRequest(
        `"${raw}" is not usable: letters, spaces and hyphens only, up to ${MAX_WORD_LENGTH} characters`,
      );
    }
    if (!words.includes(word)) words.push(word);
  }

  if (words.length < 1 || words.length > MAX_WORDS) {
    throw new BadRequest(`choose between 1 and ${MAX_WORDS} words`);
  }
  return words;
}

function parseAuthor(value: unknown): Author {
  if (value === undefined || value === null) return "therapist";
  if (AUTHORS.includes(value as Author)) return value as Author;
  throw new BadRequest(`by must be one of: ${AUTHORS.join(", ")}`);
}

async function broadcastTargets(homeId: string, payload: { day: string; words: string[]; by: Author }) {
  const response = await fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
    method: "POST",
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messages: [{ topic: `home:${homeId}`, event: "targets", payload }],
    }),
  });
  if (!response.ok) {
    console.error("broadcast failed", response.status, await response.text());
  }
  return response.ok;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  try {
    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      throw new BadRequest("send a JSON body");
    }

    const homeId = body.home_id;
    if (typeof homeId !== "string" || !HOME_PATTERN.test(homeId)) {
      throw new BadRequest("home_id is missing or malformed");
    }

    if (!(await isAuthorised(homeId, req.headers.get("x-therapist-token")))) {
      return json({ error: "This token cannot change words for this home" }, 401);
    }

    const words = parseWords(body.words);
    const day = parseDay(body.day);
    const by = parseAuthor(body.by);

    const { data: target, error } = await admin
      .from("targets")
      .upsert(
        { home_id: homeId, day, words, updated_by: by, updated_at: new Date().toISOString() },
        { onConflict: "home_id,day" },
      )
      .select("home_id, day, words, updated_by, updated_at")
      .single();
    if (error) throw error;

    const broadcast = await broadcastTargets(homeId, { day, words, by });
    return json({ target, broadcast });
  } catch (err) {
    if (err instanceof BadRequest) return json({ error: err.message }, 400);
    console.error(err);
    return json({ error: "Could not save the words, please try again" }, 500);
  }
});
