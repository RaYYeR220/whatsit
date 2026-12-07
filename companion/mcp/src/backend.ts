import { config } from "./config.js";

export type AttemptKind =
  | "correct"
  | "semantic"
  | "phonological"
  | "neologism"
  | "unrelated"
  | "none"
  | "confirmed"
  | "skipped";

export interface Attempt {
  id: string | number;
  home_id: string;
  word: string;
  said: string | null;
  kind: AttemptKind;
  hint_level: number;
  hint_source: "ai" | "template" | "prewritten" | null;
  petals_filled: number;
  created_at: string;
}

export interface Target {
  home_id: string;
  day: string;
  words: string[];
  updated_by: string | null;
  updated_at: string;
}

async function readError(response: Response): Promise<string> {
  const text = await response.text();
  try {
    const body = JSON.parse(text) as { message?: string; error?: string };
    return body.error ?? body.message ?? text;
  } catch {
    return text || response.statusText;
  }
}

/** Reads rows through the REST API with the publishable key (read-only by RLS). */
async function select<T>(table: string, params: Record<string, string>): Promise<T[]> {
  const url = new URL(`${config.supabaseUrl}/rest/v1/${table}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.append(key, value);

  const response = await fetch(url, {
    headers: { apikey: config.publishableKey, Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`Could not read ${table} (HTTP ${response.status}): ${await readError(response)}`);
  }
  return (await response.json()) as T[];
}

export function fetchAttemptsSince(homeId: string, since: Date): Promise<Attempt[]> {
  return select<Attempt>("attempts", {
    select: "*",
    home_id: `eq.${homeId}`,
    created_at: `gte.${since.toISOString()}`,
    order: "created_at.asc",
    limit: "5000",
  });
}

export function fetchRecentAttempts(homeId: string, limit: number): Promise<Attempt[]> {
  return select<Attempt>("attempts", {
    select: "*",
    home_id: `eq.${homeId}`,
    order: "created_at.desc",
    limit: String(limit),
  });
}

export function fetchTargetsSince(homeId: string, firstDay: string): Promise<Target[]> {
  return select<Target>("targets", {
    select: "home_id,day,words,updated_by,updated_at",
    home_id: `eq.${homeId}`,
    day: `gte.${firstDay}`,
    order: "day.asc",
  });
}

/**
 * Saves the words for a day through the set-targets edge function, which also
 * tells the glasses in that home to switch words straight away.
 */
export async function saveTargets(input: {
  homeId: string;
  words: string[];
  day?: string;
}): Promise<{ target: Target; broadcast: boolean }> {
  if (!config.therapistToken) {
    throw new Error(
      "THERAPIST_TOKEN is not set. Add it to the server's environment to let the assistant change words.",
    );
  }

  const response = await fetch(`${config.supabaseUrl}/functions/v1/set-targets`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-therapist-token": config.therapistToken,
    },
    body: JSON.stringify({
      home_id: input.homeId,
      words: input.words,
      day: input.day,
      by: "assistant",
    }),
  });
  if (!response.ok) {
    throw new Error(`The words were not saved (HTTP ${response.status}): ${await readError(response)}`);
  }
  return (await response.json()) as { target: Target; broadcast: boolean };
}
