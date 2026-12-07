"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";

import { ROOM_TOPIC } from "@/lib/config";
import { formatTime } from "@/lib/practice";
import { useRoom } from "@/lib/useRoom";

import { LiveStatus } from "./LiveStatus";
import styles from "./VoiceBridge.module.css";

// The Web Speech API is not in TypeScript's DOM types, so describe the part we use.
interface RecognitionAlternative {
  transcript: string;
}
interface RecognitionResult {
  readonly isFinal: boolean;
  readonly [index: number]: RecognitionAlternative;
}
interface RecognitionEvent {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionConstructor = new () => Recognition;

function recognitionConstructor(): RecognitionConstructor | null {
  const w = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const subscribeNever = () => () => {};

interface Sent {
  id: string;
  text: string;
  at: string;
  via: "voice" | "typed";
  state: "sending" | "sent" | "failed";
}

const ERROR_TEXT: Record<string, string> = {
  "not-allowed": "Microphone access is blocked. Allow it from the address bar, or type below.",
  "service-not-allowed": "This browser will not run speech recognition here. Try Chrome, or type below.",
  network: "The browser's speech service could not be reached. Check the connection, or type below.",
  "audio-capture": "No microphone was found. Plug one in, or type below.",
};

export function VoiceBridge() {
  const { status, send } = useRoom();
  const supported = useSyncExternalStore(subscribeNever, () => recognitionConstructor() !== null, () => null);

  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [sent, setSent] = useState<Sent[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const recognitionRef = useRef<Recognition | null>(null);
  const wantListening = useRef(false);

  const deliver = useCallback(
    async (raw: string, via: Sent["via"]) => {
      const text = raw.trim();
      if (!text) return;
      const id = crypto.randomUUID();
      setSent((prev) => [{ id, text, at: new Date().toISOString(), via, state: "sending" as const }, ...prev].slice(0, 30));
      const ok = await send("transcript", { text, final: true, source: "preview-bridge" });
      setSent((prev) => prev.map((s) => (s.id === id ? { ...s, state: ok ? "sent" : "failed" } : s)));
    },
    [send],
  );

  const stop = useCallback(() => {
    wantListening.current = false;
    recognitionRef.current?.stop();
    setListening(false);
  }, []);

  const start = useCallback(() => {
    const Recognition = recognitionConstructor();
    if (!Recognition) return;

    const recognition = new Recognition();
    recognition.lang = "en-US";
    recognition.continuous = true;
    recognition.interimResults = true;

    recognition.onresult = (event) => {
      let pending = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) deliver(result[0].transcript, "voice");
        else pending += result[0].transcript;
      }
      setInterim(pending);
    };

    recognition.onerror = ({ error }) => {
      if (error === "no-speech" || error === "aborted") return; // a pause, not a problem
      wantListening.current = false;
      setProblem(ERROR_TEXT[error] ?? `Speech recognition stopped (${error}).`);
    };

    // Browsers end a session after a silence; keep going until the person presses Stop.
    recognition.onend = () => {
      setInterim("");
      if (wantListening.current) {
        try {
          recognition.start();
          return;
        } catch {
          wantListening.current = false;
        }
      }
      setListening(false);
    };

    recognitionRef.current = recognition;
    wantListening.current = true;
    setProblem(null);
    setListening(true);
    recognition.start();
  }, [deliver]);

  useEffect(
    () => () => {
      wantListening.current = false;
      recognitionRef.current?.abort();
    },
    [],
  );

  function sendTyped(event: FormEvent) {
    event.preventDefault();
    deliver(draft, "typed");
    setDraft("");
  }

  return (
    <div className="page">
      <section className={styles.head} aria-labelledby="bridge-heading">
        <div className={styles.headTop}>
          <p className="eyebrow">Preview voice bridge</p>
          <LiveStatus status={status} label={{ live: `Connected to ${ROOM_TOPIC}` }} />
        </div>
        <h1 id="bridge-heading" className={styles.title}>
          Speak for the glasses.
        </h1>
        <p className={styles.lede}>
          Talk here while the Lens runs in Lens Studio&rsquo;s preview. Each finished phrase reaches the Lens as if it
          had been said aloud on SPECS.
        </p>
      </section>

      <div className={styles.columns}>
        <section className={styles.stage} aria-label="Listening">
          <button
            type="button"
            className={styles.listen}
            data-listening={listening}
            onClick={listening ? stop : start}
            disabled={supported !== true}
          >
            <span className={styles.ring} aria-hidden />
            {listening ? "Stop listening" : "Start listening"}
          </button>

          {supported === false && (
            <p className={styles.problem}>
              This browser has no speech recognition. Open the page in Chrome or Edge, or type instead.
            </p>
          )}
          {problem && <p className={styles.problem}>{problem}</p>}

          <div className={styles.live} aria-live="polite">
            <p className={styles.interim} data-empty={!interim}>
              {interim || (listening ? "Listening…" : "What you say appears here.")}
            </p>
          </div>

          <ol className={styles.log} aria-label="Sent to the room">
            {sent.map((s) => (
              <li key={s.id} className={styles.entry}>
                <time className={styles.entryTime} dateTime={s.at}>
                  {formatTime(s.at)}
                </time>
                <span className={styles.entryText}>{s.text}</span>
                <span className={styles.entryState} data-state={s.state}>
                  {s.state === "sending" ? "Sending" : s.state === "sent" ? "Sent" : "Not sent"}
                  {s.via === "typed" ? " · typed" : ""}
                </span>
              </li>
            ))}
          </ol>
        </section>

        <aside className={styles.side}>
          <form className={styles.typeForm} onSubmit={sendTyped}>
            <label htmlFor="typed-transcript" className="eyebrow">
              Type instead of speaking
            </label>
            <div className={styles.typeRow}>
              <input
                id="typed-transcript"
                className={styles.input}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="you boil water in it"
                autoComplete="off"
              />
              <button type="submit" className={styles.sendButton} disabled={!draft.trim()}>
                Send
              </button>
            </div>
            <p className={styles.small}>Handy when recording. The Lens treats typed words exactly like spoken ones.</p>
          </form>

          <div className={styles.note}>
            <h2>Why this page exists</h2>
            <p>
              On SPECS, the Lens listens with the glasses&rsquo; own on-device speech recognition. Lens Studio&rsquo;s
              preview has no microphone speech recognition, so this page stands in for it while the Lens is being built
              and filmed.
            </p>
            <p>
              Your browser&rsquo;s speech service turns speech into text, and the audio never reaches Whatsit. Only the
              finished words are sent to the room, and nothing is stored.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
