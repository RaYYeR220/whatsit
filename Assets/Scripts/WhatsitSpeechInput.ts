/**
 * WhatsitSpeechInput — the ONE speech entry point for Whatsit.
 *
 * Owns:
 *   - The listening flag and the fan-out of transcripts to consumers (onTranscript / onListeningChanged).
 *   - The registry of pluggable SpeechSources (on-device ASR now; a Supabase Realtime
 *     WebSocket transcript source later, plugged in via addSource()).
 *   - injectTranscript(): the LEAF + network entry, which always forwards.
 *
 * @inputs:
 *   - useAsrOnDevice: boolean — register the platform AsrModule source on device.
 *   - asrInEditor:    boolean — also register it inside the Lens Studio editor/preview.
 *   - silenceMs:      number  — silence before a phrase is final (slow aphasic speech).
 *
 * Must not:
 *   - Touch anything outside this component in onAwake (ASR registration happens in OnStartEvent).
 *   - Decide practice flow / scoring — it starts NOT listening; WhatsitPracticeController toggles it.
 *   - Throw out of any source callback.
 */
import Event, { PublicApi } from "InteractionKit.lspkg/Utils/Event";

export type TranscriptEvent = { text: string; isFinal: boolean };

export interface SpeechSource {
  name: string;
  start(sink: (text: string, isFinal: boolean) => void): void;
  stop(): void;
}

/** Wraps the platform AsrModule as a continuous transcription source. */
export class AsrSpeechSource implements SpeechSource {
  readonly name = "asr";

  private readonly silenceMs: number;
  private asr: AsrModule | null = null;
  private active = false;
  private sessionId = 0;

  constructor(silenceMs: number) {
    this.silenceMs = Math.max(0, Math.round(silenceMs));
  }

  start(sink: (text: string, isFinal: boolean) => void): void {
    if (this.active) {
      return;
    }
    try {
      if (!this.asr) {
        this.asr = require("LensStudio:AsrModule") as AsrModule;
      }
      if (!this.asr) {
        print("[WhatsitSpeechInput] AsrModule unavailable; ASR source stays idle");
        return;
      }

      const session = ++this.sessionId;
      const options = AsrModule.AsrTranscriptionOptions.create();
      options.silenceUntilTerminationMs = this.silenceMs;
      options.mode = AsrModule.AsrMode.HighAccuracy;

      options.onTranscriptionUpdateEvent.add((e) => {
        try {
          if (!this.active || session !== this.sessionId) {
            return;
          }
          sink(e.text, e.isFinal);
        } catch (err) {
          print("[WhatsitSpeechInput] ASR update handler error: " + err);
        }
      });

      options.onTranscriptionErrorEvent.add((code) => {
        try {
          print("[WhatsitSpeechInput] ASR error code: " + code);
        } catch (err) {
          // never throw out of a source callback
        }
      });

      this.active = true;
      this.asr.startTranscribing(options);
      print("[WhatsitSpeechInput] ASR started (silenceMs=" + this.silenceMs + ")");
    } catch (err) {
      this.active = false;
      print("[WhatsitSpeechInput] ASR start failed, source stays idle: " + err);
    }
  }

  stop(): void {
    if (!this.active) {
      return;
    }
    this.active = false;
    this.sessionId++;
    if (!this.asr) {
      return;
    }
    try {
      const p = this.asr.stopTranscribing();
      if (p && typeof (p as Promise<void>).catch === "function") {
        (p as Promise<void>).catch((err) => {
          print("[WhatsitSpeechInput] ASR stop rejected: " + err);
        });
      }
      print("[WhatsitSpeechInput] ASR stopped");
    } catch (err) {
      print("[WhatsitSpeechInput] ASR stop failed: " + err);
    }
  }
}

@component
export class WhatsitSpeechInput extends BaseScriptComponent {
  @input
  @hint("Use the platform AsrModule on device")
  useAsrOnDevice: boolean = true;

  @input
  @hint("Also run AsrModule inside the Lens Studio editor/preview")
  asrInEditor: boolean = false;

  @input
  @widget(new SliderWidget(500, 4000, 100))
  @hint("Silence before a phrase is final (slow aphasic speech)")
  silenceMs: number = 1800;

  private transcriptEvent = new Event<TranscriptEvent>();
  readonly onTranscript: PublicApi<TranscriptEvent> = this.transcriptEvent.publicApi();

  private listeningChangedEvent = new Event<boolean>();
  readonly onListeningChanged: PublicApi<boolean> = this.listeningChangedEvent.publicApi();

  private sources: SpeechSource[] = [];
  private listening = false;

  /** Single delivery path for every registered source. Drops while not listening or on empty text. */
  private readonly sink = (text: string, isFinal: boolean): void => {
    try {
      if (!this.listening) {
        return;
      }
      const t = text === undefined || text === null ? "" : String(text);
      if (t.trim().length === 0) {
        return;
      }
      this.transcriptEvent.invoke({ text: t, isFinal: !!isFinal });
    } catch (err) {
      print("[WhatsitSpeechInput] sink error: " + err);
    }
  };

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.onStart());
    this.createEvent("OnDestroyEvent").bind(() => this.onDestroy());
  }

  private onStart(): void {
    let isEditor = false;
    try {
      isEditor = global.deviceInfoSystem.isEditor();
    } catch (err) {
      print("[WhatsitSpeechInput] isEditor check failed: " + err);
    }

    if (this.useAsrOnDevice && (!isEditor || this.asrInEditor)) {
      this.addSource(new AsrSpeechSource(this.silenceMs));
    } else {
      print("[WhatsitSpeechInput] ASR not registered; in the editor voice arrives only via injectTranscript");
    }
  }

  private onDestroy(): void {
    for (const source of this.sources) {
      try {
        source.stop();
      } catch (err) {
        print("[WhatsitSpeechInput] stop on destroy failed (" + source.name + "): " + err);
      }
    }
    this.listening = false;
  }

  /** LEAF + network entry. Always forwards, even when not listening. */
  injectTranscript(text: string, isFinal: boolean): void {
    const t = text === undefined || text === null ? "" : String(text);
    const shown = t.length > 60 ? t.substring(0, 57) + "..." : t;
    print("[WhatsitSpeechInput] inject " + (isFinal ? "final" : "partial") + ': "' + shown + '"');
    this.transcriptEvent.invoke({ text: t, isFinal: !!isFinal });
  }

  setListening(on: boolean): void {
    const next = !!on;
    if (next === this.listening) {
      return;
    }
    this.listening = next;
    for (const source of this.sources) {
      try {
        if (next) {
          source.start(this.sink);
        } else {
          source.stop();
        }
      } catch (err) {
        print("[WhatsitSpeechInput] " + (next ? "start" : "stop") + " failed (" + source.name + "): " + err);
      }
    }
    print("[WhatsitSpeechInput] listening=" + next);
    this.listeningChangedEvent.invoke(next);
  }

  isListening(): boolean {
    return this.listening;
  }

  addSource(source: SpeechSource): void {
    if (!source) {
      return;
    }
    if (this.sources.indexOf(source) >= 0) {
      return;
    }
    this.sources.push(source);
    print("[WhatsitSpeechInput] source added: " + source.name);
    if (this.listening) {
      try {
        source.start(this.sink);
      } catch (err) {
        print("[WhatsitSpeechInput] start failed (" + source.name + "): " + err);
      }
    }
  }

  getSourceNames(): string[] {
    return this.sources.map((s) => s.name);
  }
}
