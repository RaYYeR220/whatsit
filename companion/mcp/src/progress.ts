import type { Attempt, AttemptKind, Target } from "./backend.js";

/** How much help the person needed before the word came, by hint level 0..3. */
export const HELP_LEVELS = [
  "unaided",
  "after the hint built from their own words",
  "after the first sound",
  "after hearing the word",
] as const;

const SHORT_HELP = ["unaided", "after the own-words hint", "after the first sound", "after hearing it"];

export const KIND_LABELS: Record<AttemptKind, string> = {
  correct: "named it",
  confirmed: "named it (confirmed with the \"I said it\" button)",
  semantic: "semantic error (a related word)",
  phonological: "phonological error (a similar-sounding word)",
  neologism: "neologism (a non-word)",
  unrelated: "unrelated real word",
  none: "no response",
  skipped: "skipped",
};

const NAMED_KINDS: ReadonlySet<AttemptKind> = new Set(["correct", "confirmed"]);
const MISS_KINDS: AttemptKind[] = ["semantic", "phonological", "neologism", "unrelated", "none"];

export function isNamed(attempt: Attempt): boolean {
  return NAMED_KINDS.has(attempt.kind);
}

export function helpLabel(level: number): string {
  return HELP_LEVELS[level] ?? `hint level ${level}`;
}

/** Calendar day (YYYY-MM-DD) of an instant in the given time zone. */
export function dayKey(instant: Date | string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(instant));
}

export interface WordProgress {
  word: string;
  attempts: number;
  named_unaided: number;
  /** Lowest hint level at which the word was named that day; null if it was not named. */
  best_hint_level: number | null;
  result: string;
  last_said: string | null;
  last_kind: AttemptKind | null;
}

export interface DayProgress {
  day: string;
  planned_words: string[];
  attempts: number;
  words: WordProgress[];
}

function wordProgress(word: string, attempts: Attempt[]): WordProgress {
  const named = attempts.filter(isNamed);
  const best = named.length ? Math.min(...named.map((a) => a.hint_level)) : null;
  const last = attempts.at(-1) ?? null;

  let result: string;
  if (attempts.length === 0) result = "not tried";
  else if (best !== null) result = `named ${helpLabel(best)}`;
  else if (attempts.every((a) => a.kind === "skipped")) result = "skipped";
  else result = "not named yet";

  return {
    word,
    attempts: attempts.length,
    named_unaided: named.filter((a) => a.hint_level === 0).length,
    best_hint_level: best,
    result,
    last_said: last?.said ?? null,
    last_kind: last?.kind ?? null,
  };
}

/** Groups attempts by day and word, keeping the planned words of each day in order. */
export function progressByDay(attempts: Attempt[], targets: Target[], timeZone: string): DayProgress[] {
  const planned = new Map(targets.map((t) => [t.day, t.words]));
  const byDay = new Map<string, Attempt[]>();
  for (const attempt of attempts) {
    const day = dayKey(attempt.created_at, timeZone);
    byDay.set(day, [...(byDay.get(day) ?? []), attempt]);
  }

  const days = [...new Set([...planned.keys(), ...byDay.keys()])].sort();
  return days.map((day) => {
    const dayAttempts = byDay.get(day) ?? [];
    const plannedWords = planned.get(day) ?? [];
    const words = [...new Set([...plannedWords, ...dayAttempts.map((a) => a.word)])];
    return {
      day,
      planned_words: plannedWords,
      attempts: dayAttempts.length,
      words: words.map((word) => wordProgress(word, dayAttempts.filter((a) => a.word === word))),
    };
  });
}

function list(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** A short plain-English paragraph a therapist can read in ten seconds. */
export function summarise(
  homeId: string,
  windowDays: number,
  days: DayProgress[],
  attempts: Attempt[],
  today: string,
): string {
  const plannedToday = days.find((d) => d.day === today)?.planned_words ?? [];
  const planNote = plannedToday.length
    ? `Words set for today: ${list(plannedToday)}.`
    : "No words are set for today yet.";

  const practiceDays = days.filter((d) => d.attempts > 0);
  if (practiceDays.length === 0) {
    return `No naming practice was recorded for ${homeId} in the last ${plural(windowDays, "day")}. ${planNote}`;
  }

  const sentences: string[] = [];
  const practisedWords = new Set(attempts.map((a) => a.word));
  sentences.push(
    `In the last ${plural(windowDays, "day")} ${homeId} practised on ${plural(practiceDays.length, "day")}, ` +
      `with ${plural(attempts.length, "attempt")} across ${plural(practisedWords.size, "word")}.`,
  );

  // Latest result per word, and how it moved since the first day it was practised.
  const history = new Map<string, WordProgress[]>();
  for (const day of practiceDays) {
    for (const word of day.words) {
      if (word.attempts > 0) history.set(word.word, [...(history.get(word.word) ?? []), word]);
    }
  }

  const groups = new Map<string, string[]>();
  const easier: string[] = [];
  const harder: string[] = [];
  for (const [word, entries] of history) {
    const latest = entries.at(-1)!;
    const key = latest.best_hint_level === null ? "not named yet" : SHORT_HELP[latest.best_hint_level];
    if (latest.result !== "skipped") groups.set(key, [...(groups.get(key) ?? []), word]);

    const first = entries[0];
    if (entries.length > 1 && first.best_hint_level !== latest.best_hint_level) {
      const before = first.best_hint_level ?? 4;
      const after = latest.best_hint_level ?? 4;
      (after < before ? easier : harder).push(word);
    }
  }

  const order = [...SHORT_HELP, "not named yet"];
  const latestParts = order
    .filter((key) => groups.has(key))
    .map((key) => (key === "not named yet" ? `not named yet: ${list(groups.get(key)!)}` : `named ${key}: ${list(groups.get(key)!)}`));
  if (latestParts.length) sentences.push(`Latest result per word: ${latestParts.join("; ")}.`);
  if (easier.length) sentences.push(`Needing less help than at first: ${list(easier)}.`);
  if (harder.length) sentences.push(`Needing more help than at first: ${list(harder)}.`);

  // What the misses looked like.
  const misses = attempts.filter((a) => MISS_KINDS.includes(a.kind));
  if (misses.length) {
    const counts = MISS_KINDS.map((kind) => ({ kind, n: misses.filter((a) => a.kind === kind).length }))
      .filter((c) => c.n > 0)
      .sort((a, b) => b.n - a.n);
    const top = counts[0];
    const example = misses.find((a) => a.kind === top.kind && a.said);
    const exampleNote = example ? ` (for example "${example.said}" for ${example.word})` : "";
    const rest = counts.slice(1).map((c) => `${c.n} ${c.kind === "none" ? "no response" : c.kind}`);
    sentences.push(
      `Of ${plural(misses.length, "miss", "misses")}, ${top.n} ${top.kind === "none" ? "had no response" : `${top.n === 1 ? "was" : "were"} ${top.kind}`}${exampleNote}` +
        (rest.length ? `, then ${list(rest)}.` : "."),
    );
  }

  sentences.push(planNote);
  return sentences.join(" ");
}
