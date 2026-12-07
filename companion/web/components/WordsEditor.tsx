"use client";

import { useState, type FormEvent } from "react";

import { HOME_ID, MAX_WORDS, TAGGED_OBJECTS } from "@/lib/config";
import { addDays, formatTime, joinWords, type Targets } from "@/lib/practice";

import styles from "./WordsEditor.module.css";

const WORD = /^[a-z]+(?:[ -][a-z]+)*$/;

/** Kept for this browser tab only, when the deployment asks for a clinic passcode. */
const PASSCODE_KEY = "whatsit.passcode";

type When = "now" | "tomorrow";
type Outcome = { tone: "ok" | "error"; text: string } | null;

interface Props {
  today: string | null;
  tomorrowWords: string[] | null;
  onSaved: (targets: Targets) => void;
}

export function WordsEditor({ today, tomorrowWords, onSaved }: Props) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [typed, setTyped] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [when, setWhen] = useState<When>("now");
  const [sending, setSending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [askPasscode, setAskPasscode] = useState(false);
  const [passcode, setPasscode] = useState("");

  const full = chosen.length >= MAX_WORDS;
  const options = [...TAGGED_OBJECTS, ...typed];

  function toggle(word: string) {
    setOutcome(null);
    setChosen((prev) =>
      prev.includes(word) ? prev.filter((w) => w !== word) : prev.length < MAX_WORDS ? [...prev, word] : prev,
    );
  }

  function addTyped(event: FormEvent) {
    event.preventDefault();
    const word = draft.trim().toLowerCase().replace(/\s+/g, " ");
    if (!word) return;
    if (word.length > 24 || !WORD.test(word)) {
      setOutcome({ tone: "error", text: "Use letters, spaces or hyphens, up to 24 characters." });
      return;
    }
    if (!options.includes(word)) setTyped((prev) => [...prev, word]);
    if (!chosen.includes(word) && !full) setChosen((prev) => [...prev, word]);
    setDraft("");
    setOutcome(null);
  }

  async function send() {
    if (!today || chosen.length === 0) return;
    const day = when === "now" ? today : addDays(today, 1);
    setSending(true);
    setOutcome(null);
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      const storedPasscode = sessionStorage.getItem(PASSCODE_KEY);
      if (storedPasscode) headers["x-therapist-passcode"] = storedPasscode;

      const response = await fetch("/api/targets", {
        method: "POST",
        headers,
        body: JSON.stringify({ home_id: HOME_ID, words: chosen, day }),
      });
      const result = await response.json();
      if (response.status === 401 && result.code === "passcode") {
        sessionStorage.removeItem(PASSCODE_KEY);
        setAskPasscode(true);
      }
      if (!response.ok) throw new Error(result.error ?? "The words were not saved.");

      const saved: Targets = { day: result.target.day, words: result.target.words, by: result.target.updated_by };
      onSaved(saved);
      setOutcome({
        tone: "ok",
        text:
          when === "now"
            ? `Sent at ${formatTime(result.target.updated_at)}. The glasses now show ${joinWords(saved.words)}.`
            : `Saved for tomorrow: ${joinWords(saved.words)}.`,
      });
    } catch (err) {
      setOutcome({ tone: "error", text: err instanceof Error ? err.message : "The words were not saved." });
    } finally {
      setSending(false);
    }
  }

  function unlock(event: FormEvent) {
    event.preventDefault();
    if (!passcode) return;
    sessionStorage.setItem(PASSCODE_KEY, passcode);
    setPasscode("");
    setAskPasscode(false);
    send();
  }

  return (
    <section className={styles.editor} aria-labelledby="editor-heading">
      <h2 id="editor-heading">Choose the words</h2>
      <p className={styles.intro}>
        Pick up to {MAX_WORDS} of the objects tagged in this kitchen, or type another. The dots on the glasses move to
        them without restarting the Lens.
      </p>

      <fieldset className={styles.group}>
        <legend className="eyebrow">Tagged objects</legend>
        <div className={styles.chips}>
          {options.map((word) => {
            const position = chosen.indexOf(word);
            const selected = position >= 0;
            return (
              <button
                key={word}
                type="button"
                className={styles.chip}
                aria-pressed={selected}
                disabled={!selected && full}
                onClick={() => toggle(word)}
              >
                {selected && <span className={styles.order}>{position + 1}</span>}
                {word}
              </button>
            );
          })}
        </div>
      </fieldset>

      <form className={styles.addRow} onSubmit={addTyped}>
        <label htmlFor="typed-word" className="visually-hidden">
          Type another object
        </label>
        <input
          id="typed-word"
          className={styles.input}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Type another object"
          maxLength={24}
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit" className={styles.textButton} disabled={!draft.trim() || full}>
          Add
        </button>
      </form>

      <fieldset className={styles.group}>
        <legend className="eyebrow">When</legend>
        <div className={styles.segments} role="radiogroup">
          {(
            [
              ["now", "Right now"],
              ["tomorrow", "From tomorrow"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={when === value}
              className={styles.segment}
              onClick={() => setWhen(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </fieldset>

      <p className={styles.preview} aria-live="polite">
        {chosen.length ? joinWords(chosen) : <span className={styles.quiet}>No words chosen yet</span>}
      </p>

      <button
        type="button"
        className={styles.send}
        onClick={send}
        disabled={sending || chosen.length === 0 || !today}
      >
        {sending ? "Sending…" : "Send to the room"}
      </button>

      {askPasscode && (
        <form className={styles.addRow} onSubmit={unlock}>
          <label htmlFor="clinic-passcode" className="visually-hidden">
            Clinic passcode
          </label>
          <input
            id="clinic-passcode"
            className={styles.input}
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            placeholder="Clinic passcode"
            autoComplete="current-password"
            autoFocus
          />
          <button type="submit" className={styles.textButton} disabled={!passcode}>
            Unlock and send
          </button>
        </form>
      )}

      <p className={styles.outcome} data-tone={outcome?.tone} role="status">
        {outcome?.text ?? (tomorrowWords?.length ? `Already set for tomorrow: ${joinWords(tomorrowWords)}.` : " ")}
      </p>
    </section>
  );
}
