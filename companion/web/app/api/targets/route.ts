import { createHash, timingSafeEqual } from "node:crypto";

import { MAX_WORDS, SUPABASE_URL } from "@/lib/config";

// Sends the therapist's word list to the set-targets edge function.
//
// The therapist token never leaves the server. Before using it, this route
// checks, in order:
//   1. the request comes from this site's own pages (Origin equals SITE_ORIGIN),
//   2. the caller is under the rate limit (10 requests a minute per address),
//   3. the clinic passcode matches, when THERAPIST_PASSCODE is set,
//   4. the home is the demo home, the only one this deployment manages.

const DEMO_HOME = "demo-home";
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const RATE_LIMIT = 10;
const RATE_WINDOW_MS = 60_000;

type Problem = { status: number; error: string; code?: string };

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function fail({ status, error, code }: Problem) {
  return reply(code ? { error, code } : { error }, status);
}

/**
 * Origins allowed to call this route: SITE_ORIGIN (comma-separated). Without it,
 * the project's production domain as Vercel reports it, or localhost while developing.
 */
function allowedOrigins(): Set<string> {
  const configured = (process.env.SITE_ORIGIN ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (configured.length === 0 && process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    configured.push(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);
  }
  if (configured.length === 0 && process.env.NODE_ENV !== "production") {
    configured.push("http://localhost:3000");
  }
  const origins = new Set<string>();
  for (const value of configured) {
    try {
      origins.add(new URL(value).origin);
    } catch {
      console.error(`SITE_ORIGIN has an entry that is not a URL: ${value}`);
    }
  }
  return origins;
}

function checkOrigin(request: Request): Problem | null {
  const origin = request.headers.get("origin");
  const allowed = allowedOrigins();
  if (allowed.size === 0) {
    return { status: 500, error: "This site is not set up to change words yet (SITE_ORIGIN is missing)." };
  }
  if (!origin || !allowed.has(origin)) {
    return { status: 403, error: "Words can only be changed from this site." };
  }
  return null;
}

// In-memory and per server instance: enough to stop a runaway script on a demo.
const recentRequests = new Map<string, number[]>();

function checkRateLimit(request: Request): Problem | null {
  const address = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const now = Date.now();
  const recent = (recentRequests.get(address) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_LIMIT) {
    return { status: 429, error: "Too many changes in a minute. Wait a moment and send again." };
  }
  recent.push(now);
  recentRequests.set(address, recent);

  if (recentRequests.size > 5_000) {
    for (const [key, times] of recentRequests) {
      if (times.every((t) => now - t >= RATE_WINDOW_MS)) recentRequests.delete(key);
    }
  }
  return null;
}

function sameSecret(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function checkPasscode(request: Request): Problem | null {
  const expected = process.env.THERAPIST_PASSCODE;
  if (!expected) return null; // open demo
  const given = request.headers.get("x-therapist-passcode") ?? "";
  if (!given || !sameSecret(given, expected)) {
    return { status: 401, error: "Enter the clinic passcode to send words.", code: "passcode" };
  }
  return null;
}

export async function POST(request: Request) {
  const token = process.env.THERAPIST_TOKEN;
  if (!token) {
    return fail({ status: 500, error: "This site is not set up to change words yet (THERAPIST_TOKEN is missing)." });
  }

  const problem = checkOrigin(request) ?? checkRateLimit(request) ?? checkPasscode(request);
  if (problem) return fail(problem);

  let body: { home_id?: unknown; words?: unknown; day?: unknown };
  try {
    body = await request.json();
  } catch {
    return fail({ status: 400, error: "Send the words as JSON." });
  }

  const { home_id = DEMO_HOME, words, day } = body;
  if (home_id !== DEMO_HOME) {
    return fail({ status: 403, error: "This site only manages the demo home." });
  }
  if (!Array.isArray(words) || words.length === 0 || words.length > MAX_WORDS || !words.every((w) => typeof w === "string")) {
    return fail({ status: 400, error: `Choose between 1 and ${MAX_WORDS} words.` });
  }
  if (day !== undefined && (typeof day !== "string" || !DAY.test(day))) {
    return fail({ status: 400, error: "The day must look like YYYY-MM-DD." });
  }

  try {
    const response = await fetch(`${SUPABASE_URL}/functions/v1/set-targets`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-therapist-token": token },
      body: JSON.stringify({ home_id: DEMO_HOME, words, day, by: "therapist" }),
      cache: "no-store",
    });
    const result = await response.json().catch(() => ({ error: "The room sent back something unexpected." }));
    return reply(result, response.status);
  } catch {
    return fail({ status: 502, error: "Could not reach the room. Check the connection and try again." });
  }
}
