// WhatsitAudio.ts — the quiet sound layer for Whatsit.
//
// Owns: one runtime child SceneObject "Sfx_<Name>" + AudioComponent per generated
// SFX (so cues can overlap), one "Sfx_Word" AudioComponent for hint level 3 ("hear
// the word"), the per-sound gain table, and the word -> bundled recording map
// (Assets/WordAudio/Word_<word>.wav, verified clips; unknown word -> log, silent).
// @inputs: sfxVolume (0..1), wordVolume (0..1).
// Must not: call into any sibling component, subscribe to sibling events, or
// throw — every public method fails soft with a print().

import { SFX_NAMES, SfxName } from "./WhatsitSceneContracts";

const SFX_TRACKS: Record<SfxName, AudioTrackAsset> = {
    WordFoundChime: requireAsset("../GeneratedSFX/WordFoundChime.wav") as AudioTrackAsset,
    PetalBloom: requireAsset("../GeneratedSFX/PetalBloom.wav") as AudioTrackAsset,
    PetalFill: requireAsset("../GeneratedSFX/PetalFill.wav") as AudioTrackAsset,
    HintCue: requireAsset("../GeneratedSFX/HintCue.wav") as AudioTrackAsset,
    OutOfViewChime: requireAsset("../GeneratedSFX/OutOfViewChime.wav") as AudioTrackAsset,
    SelectTick: requireAsset("../GeneratedSFX/SelectTick.wav") as AudioTrackAsset,
};

/** volume = clamp01(sfxVolume * GAIN). */
const SFX_GAIN: Record<SfxName, number> = {
    WordFoundChime: 1.2,
    PetalBloom: 0.9,
    PetalFill: 0.9,
    HintCue: 1.0,
    OutOfViewChime: 1.0,
    SelectTick: 0.6,
};

/** Input-reactive cues need low latency; the out-of-view chime is ambient. */
const SFX_MODE: Record<SfxName, Audio.PlaybackMode> = {
    WordFoundChime: Audio.PlaybackMode.LowLatency,
    PetalBloom: Audio.PlaybackMode.LowLatency,
    PetalFill: Audio.PlaybackMode.LowLatency,
    HintCue: Audio.PlaybackMode.LowLatency,
    OutOfViewChime: Audio.PlaybackMode.LowPower,
    SelectTick: Audio.PlaybackMode.LowLatency,
};

/** Bundled, verified recordings for "hear the word" (hint level 3). requireAsset needs literals. */
const WORD_CLIPS: Record<string, AudioTrackAsset> = {
    kettle: requireAsset("../WordAudio/Word_kettle.wav") as AudioTrackAsset,
    mug: requireAsset("../WordAudio/Word_mug.wav") as AudioTrackAsset,
    toaster: requireAsset("../WordAudio/Word_toaster.wav") as AudioTrackAsset,
    spoon: requireAsset("../WordAudio/Word_spoon.wav") as AudioTrackAsset,
    scissors: requireAsset("../WordAudio/Word_scissors.wav") as AudioTrackAsset,
    teapot: requireAsset("../WordAudio/Word_teapot.wav") as AudioTrackAsset,
    bowl: requireAsset("../WordAudio/Word_bowl.wav") as AudioTrackAsset,
    chair: requireAsset("../WordAudio/Word_chair.wav") as AudioTrackAsset,
    lamp: requireAsset("../WordAudio/Word_lamp.wav") as AudioTrackAsset,
};

/** Spoken word sits a touch under full scale: volume = clamp01(wordVolume * WORD_GAIN) = 0.9 at default. */
const WORD_GAIN = 0.9;

const WORD_OBJECT_NAME = "Sfx_Word";

function clamp01(v: number): number {
    if (typeof v !== "number" || isNaN(v)) {
        return 0;
    }
    return v < 0 ? 0 : v > 1 ? 1 : v;
}

function isSfxName(name: string): name is SfxName {
    return (SFX_NAMES as readonly string[]).indexOf(name) >= 0;
}

@component
export class WhatsitAudio extends BaseScriptComponent {
    @input
    @widget(new SliderWidget(0, 1, 0.05))
    sfxVolume: number = 0.5;

    @input
    @widget(new SliderWidget(0, 1, 0.05))
    wordVolume: number = 1.0;

    private sfx: Partial<Record<SfxName, AudioComponent>> = {};
    private wordAudio: AudioComponent | null = null;
    private built: boolean = false;
    private lastPlayed: string = "";
    private lastSpoken: string = "";

    onAwake(): void {
        this.ensureBuilt();
    }

    /** Play one of the generated SFX by name. Unknown names print a warning; never throws. */
    play(name: string): void {
        try {
            if (!isSfxName(name)) {
                print('[WhatsitAudio] play: unknown sound "' + name + '" — ignored');
                return;
            }
            this.ensureBuilt();
            this.lastPlayed = name;
            const comp = this.sfx[name];
            if (!comp) {
                print('[WhatsitAudio] play: no AudioComponent for "' + name + '" — skipped');
                return;
            }
            comp.volume = clamp01(this.sfxVolume * SFX_GAIN[name]);
            if (comp.isPlaying()) {
                comp.stop(false);
            }
            comp.play(1);
        } catch (e) {
            print('[WhatsitAudio] play("' + name + '") failed: ' + e);
        }
    }

    /** Play the bundled recording of a target word (hint level 3). Unknown word -> log, stay silent. */
    speakWord(word: string): void {
        const text = word === undefined || word === null ? "" : String(word);
        this.lastPlayed = "word:" + text;
        this.lastSpoken = text;
        try {
            const key = text.trim().toLowerCase();
            if (key.length === 0) {
                print("[WhatsitAudio] speakWord: empty word — skipped");
                return;
            }
            const clip = Object.prototype.hasOwnProperty.call(WORD_CLIPS, key) ? WORD_CLIPS[key] : null;
            if (!clip) {
                print('[WhatsitAudio] speakWord: no recording for "' + key + '" — silent');
                return;
            }
            this.ensureBuilt();
            const wordAudio = this.wordAudio;
            if (!wordAudio) {
                print('[WhatsitAudio] speakWord: no word AudioComponent — skipped "' + key + '"');
                return;
            }
            if (wordAudio.isPlaying()) {
                wordAudio.stop(false);
            }
            wordAudio.audioTrack = clip;
            wordAudio.volume = clamp01(this.wordVolume * WORD_GAIN);
            wordAudio.play(1);
        } catch (e) {
            print('[WhatsitAudio] speakWord("' + text + '") failed: ' + e);
        }
    }

    /** Last cue played, e.g. "WordFoundChime" or "word:kettle"; "" initially. */
    getLastPlayed(): string {
        return this.lastPlayed;
    }

    /** Last word passed to speakWord; "" initially. */
    getLastSpoken(): string {
        return this.lastSpoken;
    }

    /** Builds the child AudioComponents once — from onAwake, or lazily if called earlier. Own-component work only. */
    private ensureBuilt(): void {
        if (this.built) {
            return;
        }
        this.built = true;
        if (!this.sfx) {
            this.sfx = {};
        }
        const root = this.getSceneObject();
        let count = 0;
        for (const name of SFX_NAMES) {
            try {
                const obj = global.scene.createSceneObject("Sfx_" + name);
                obj.setParent(root);
                const comp = obj.createComponent("Component.AudioComponent") as AudioComponent;
                comp.audioTrack = SFX_TRACKS[name];
                comp.playbackMode = SFX_MODE[name];
                comp.volume = clamp01(this.sfxVolume * SFX_GAIN[name]);
                this.sfx[name] = comp;
                count++;
            } catch (e) {
                print('[WhatsitAudio] could not build player for "' + name + '": ' + e);
            }
        }
        try {
            const wordObj = global.scene.createSceneObject(WORD_OBJECT_NAME);
            wordObj.setParent(root);
            const wordComp = wordObj.createComponent("Component.AudioComponent") as AudioComponent;
            wordComp.playbackMode = Audio.PlaybackMode.LowLatency;
            wordComp.volume = clamp01(this.wordVolume * WORD_GAIN);
            this.wordAudio = wordComp;
        } catch (e) {
            print("[WhatsitAudio] could not build word player: " + e);
        }
        print("[WhatsitAudio] built " + count + "/" + SFX_NAMES.length + " sfx players" + (this.wordAudio ? " + word player" : ""));
    }
}
