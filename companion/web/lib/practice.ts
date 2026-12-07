// What a naming attempt is, how to describe it to a therapist, and how a
// session adds up per word. Mirrors the `attempt` event the Lens broadcasts.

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
  word: string;
  said: string | null;
  kind: AttemptKind;
  hint_level: number;
  hint_source: "ai" | "template" | "prewritten" | null;
  petals_filled: number;
  created_at: string;
}

export interface Targets {
  day: string;
  words: string[];
  by: string | null;
}

export const KIND_LABEL: Record<AttemptKind, string> = {
  correct: "Named",
  confirmed: "Confirmed",
  semantic: "Semantic",
  phonological: "Phonological",
  neologism: "Neologism",
  unrelated: "Other word",
  none: "No response",
  skipped: "Skipped",
};

export const KIND_HINT: Record<AttemptKind, string> = {
  correct: "Said the word",
  confirmed: "Said it; confirmed with the “I said it” button",
  semantic: "A related word",
  phonological: "A similar-sounding word",
  neologism: "A non-word",
  unrelated: "A real word that isn’t related",
  none: "No answer given",
  skipped: "Moved on to the next object",
};

/** Hint ladder: 0 none, 1 hint from their own words, 2 first sound, 3 heard the word. */
export const HELP_LABEL = ["Unaided", "Own-words hint", "First sound", "Heard the word"];

const SESSION_LABEL = [
  "unaided",
  "needed own-words hint",
  "needed first sound",
  "needed to hear it",
];

export function isNamed(attempt: Pick<Attempt, "kind">): boolean {
  return attempt.kind === "correct" || attempt.kind === "confirmed";
}

export interface WordSession {
  word: string;
  tries: number;
  /** Least help needed to name it, or null if not named yet. */
  bestHint: number | null;
  label: string;
  lastSaid: string | null;
}

export function wordSession(word: string, attempts: Attempt[]): WordSession {
  const mine = attempts.filter((a) => a.word === word);
  const named = mine.filter(isNamed);
  const bestHint = named.length ? Math.min(...named.map((a) => a.hint_level)) : null;
  const latest = mine.reduce<Attempt | null>(
    (acc, a) => (acc === null || a.created_at > acc.created_at ? a : acc),
    null,
  );

  let label: string;
  if (mine.length === 0) label = "not tried yet";
  else if (bestHint !== null) label = SESSION_LABEL[bestHint] ?? `hint level ${bestHint}`;
  else if (mine.every((a) => a.kind === "skipped")) label = "skipped";
  else label = "not named yet";

  return { word, tries: mine.length, bestHint, label, lastSaid: latest?.said ?? null };
}

/** Stable identity for de-duplicating attempts arriving from the table and the room. */
export function attemptKey(a: Attempt): string {
  return [a.created_at, a.word, a.said ?? "", a.kind, a.hint_level].join("|");
}

/** YYYY-MM-DD in the viewer's own time zone. */
export function localDay(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDays(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return localDay(new Date(y, m - 1, d + days));
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

export function formatLongDate(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

export function joinWords(words: string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}
