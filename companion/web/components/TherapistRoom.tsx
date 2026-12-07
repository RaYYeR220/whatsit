"use client";

import { useEffect, useState } from "react";

import { HOME_ID } from "@/lib/config";
import {
  addDays,
  attemptKey,
  formatLongDate,
  formatTime,
  HELP_LABEL,
  isNamed,
  KIND_HINT,
  KIND_LABEL,
  localDay,
  wordSession,
  type Attempt,
  type Targets,
} from "@/lib/practice";
import { supabase } from "@/lib/supabase";
import { useRoom } from "@/lib/useRoom";

import { LiveStatus } from "./LiveStatus";
import styles from "./TherapistRoom.module.css";
import { WordsEditor } from "./WordsEditor";

/** An attempt in the list; `fresh` marks ones that arrived live, so they can glow in. */
type Listed = Attempt & { fresh?: boolean };

interface RoomState {
  today: string;
  current: Targets | null;
  tomorrow: Targets | null;
  attempts: Listed[];
}

const ATTEMPT_COLUMNS = "word, said, kind, hint_level, hint_source, petals_filled, created_at";
const MAX_LISTED = 60;

export function TherapistRoom() {
  const [room, setRoom] = useState<RoomState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // First paint: the words in use today and the latest attempts, newest first.
  useEffect(() => {
    let cancelled = false;

    async function load() {
      const today = localDay();
      const tomorrow = addDays(today, 1);
      const db = supabase();
      const [targets, attempts] = await Promise.all([
        db
          .from("targets")
          .select("day, words, updated_by")
          .eq("home_id", HOME_ID)
          .lte("day", tomorrow)
          .order("day", { ascending: false })
          .limit(3),
        db
          .from("attempts")
          .select(ATTEMPT_COLUMNS)
          .eq("home_id", HOME_ID)
          .order("created_at", { ascending: false })
          .limit(MAX_LISTED),
      ]);
      if (cancelled) return;

      if (targets.error || attempts.error) {
        setLoadError("The room could not be reached. Live updates will still appear here.");
      }
      const rows = (targets.data ?? []).map((t) => ({ day: t.day, words: t.words, by: t.updated_by }));
      setRoom({
        today,
        // Words carry over from the last list set, until the therapist changes them.
        current: rows.find((t) => t.day <= today) ?? null,
        tomorrow: rows.find((t) => t.day === tomorrow) ?? null,
        attempts: (attempts.data ?? []) as Attempt[],
      });
    }

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const { status } = useRoom({
    attempt: (attempt) => {
      const key = attemptKey(attempt);
      setRoom((prev) => {
        if (!prev || prev.attempts.some((a) => attemptKey(a) === key)) return prev;
        return { ...prev, attempts: [{ ...attempt, fresh: true }, ...prev.attempts].slice(0, MAX_LISTED) };
      });
    },
    // The broadcast is only a nudge: anyone holding the public key can send one, so the
    // words shown always come from the targets table, which only the server can write.
    targets: (signal) => {
      const day = typeof signal?.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(signal.day) ? signal.day : null;
      if (!day) return;
      void supabase()
        .from("targets")
        .select("day, words, updated_by")
        .eq("home_id", HOME_ID)
        .eq("day", day)
        .maybeSingle()
        .then(({ data }) => {
          if (!data) return;
          const saved = { day: data.day, words: data.words, by: data.updated_by };
          setRoom((prev) => (prev ? withTargets(prev, saved) : prev));
        });
    },
  });

  const session = room ? sessionOf(room) : null;

  return (
    <div className="page">
      <section className={styles.hero} aria-labelledby="today-heading">
        <div className={styles.heroTop}>
          <p className="eyebrow">{room ? formatLongDate(room.today) : "Today"}</p>
          <LiveStatus status={status} />
        </div>
        <h1 id="today-heading" className={styles.title}>
          Today&rsquo;s words
        </h1>
        <p className={styles.lede}>
          {!room
            ? "Loading the room…"
            : session && session.planned > 0
              ? `${session.found} of ${session.planned} found so far. Each try shows up below the moment it happens.`
              : "No words are set for this home yet. Choose some below and they appear on the glasses straight away."}
        </p>
        {loadError && <p className={styles.notice}>{loadError}</p>}

        <ol className={styles.words}>
          {session
            ? session.words.map((w) => (
                <li key={w.word} className={styles.word} data-found={w.bestHint !== null}>
                  <span className={styles.wordName}>{w.word}</span>
                  <span className={styles.wordResult}>
                    {w.bestHint !== null && <span className={styles.foundDot} aria-hidden />}
                    {w.label}
                  </span>
                  <span className={styles.wordMeta}>
                    {w.tries > 0
                      ? `${w.tries} ${w.tries === 1 ? "try" : "tries"}${w.lastSaid ? ` · last said “${w.lastSaid}”` : ""}`
                      : " "}
                  </span>
                </li>
              ))
            : Array.from({ length: 5 }, (_, i) => <li key={i} className={styles.word} data-placeholder aria-hidden />)}
        </ol>
      </section>

      <div className={styles.columns}>
        <section className={styles.attempts} aria-labelledby="attempts-heading">
          <header className={styles.sectionHead}>
            <h2 id="attempts-heading">Attempts</h2>
            <p className={styles.sectionNote}>Newest first, live from the glasses</p>
          </header>

          {room && room.attempts.length === 0 ? (
            <p className={styles.empty}>
              Nothing yet. When practice starts, every name the person tries appears here, with how much help it took.
            </p>
          ) : (
            <ol className={styles.attemptList}>
              {(room?.attempts ?? []).map((a) => (
                <AttemptRow key={attemptKey(a)} attempt={a} />
              ))}
            </ol>
          )}

          {room && room.attempts.length > 0 && (
            <dl className={styles.legend}>
              {HELP_LABEL.map((label, level) => (
                <div key={label}>
                  <dt>
                    <HelpMeter level={level} />
                  </dt>
                  <dd>{label}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        <WordsEditor
          today={room?.today ?? null}
          tomorrowWords={room?.tomorrow?.words ?? null}
          onSaved={(targets) => setRoom((prev) => (prev ? withTargets(prev, targets) : prev))}
        />
      </div>
    </div>
  );
}

/** How today is going, word by word: the planned words first, then any others tried today. */
function sessionOf(room: RoomState) {
  const todays = room.attempts.filter((a) => localDay(new Date(a.created_at)) === room.today);
  const planned = room.current?.words ?? [];
  const extra = [...new Set(todays.map((a) => a.word))].filter((w) => !planned.includes(w));
  const words = [...planned, ...extra].map((w) => wordSession(w, todays));
  return { words, found: words.filter((w) => w.bestHint !== null).length, planned: planned.length };
}

function withTargets(room: RoomState, targets: Targets): RoomState {
  if (targets.day === room.today) return { ...room, current: targets };
  if (targets.day === addDays(room.today, 1)) return { ...room, tomorrow: targets };
  return room;
}

function AttemptRow({ attempt }: { attempt: Listed }) {
  const named = isNamed(attempt);
  return (
    <li className={styles.attempt} data-fresh={attempt.fresh === true}>
      <time className={styles.attemptTime} dateTime={attempt.created_at}>
        {formatTime(attempt.created_at)}
      </time>
      <span className={styles.attemptWord}>{attempt.word}</span>
      <span className={styles.attemptSaid}>
        {attempt.said ? <q>{attempt.said}</q> : <span className={styles.quiet}>no answer</span>}
      </span>
      <span className={styles.kind} data-named={named} title={KIND_HINT[attempt.kind]}>
        {KIND_LABEL[attempt.kind] ?? attempt.kind}
      </span>
      <span className={styles.help}>
        <HelpMeter level={attempt.hint_level} />
        {HELP_LABEL[attempt.hint_level] ?? `Level ${attempt.hint_level}`}
      </span>
    </li>
  );
}

/** Three short bars: how far down the hint ladder the person went. */
function HelpMeter({ level }: { level: number }) {
  return (
    <span className={styles.meter} aria-hidden>
      {[1, 2, 3].map((step) => (
        <span key={step} data-on={step <= level} />
      ))}
    </span>
  );
}
