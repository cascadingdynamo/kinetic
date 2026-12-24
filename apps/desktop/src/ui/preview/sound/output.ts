/**
 * The way to the loudspeaker, and the only file that knows Web Audio. What the sound harness found
 * out (design "What was tested") counts here: blocks started at whole samples join without a seam,
 * and `getOutputTimestamp` tells what is heard. Where either fails on a system, an audio worklet
 * behind the same `SoundOutput` takes its place, and nothing else changes.
 */
import { SOUND_RATE } from "@kinetic/engine";
import type { Heard } from "./play-clock.js";

export interface SoundOutput {
  /** The first sample of the output that isn't rendered yet. */
  time(): number;
  /** Null while the output doesn't run. */
  heard(): Heard | null;
  play(at: number, left: Float32Array<ArrayBuffer>, right: Float32Array<ArrayBuffer>): void;
  /** Nothing given before sounds from sample `at` on. */
  cut(at: number): void;
  /** Silent (or heard again) from sample `at` on, whatever plays: done within 25 ms, without a
      click. Time goes on as before. */
  mute(on: boolean, at: number): void;
  /** Gives the device back until `wake`. */
  rest(): void;
  wake(): void;
  close(): void;
  /** Whether there is anything to hear it on. */
  device(): Promise<boolean>;
}

/** Plays blocks through `context`; an offline one in tests. */
export function blocksTo(context: BaseAudioContext) {
  // After the mix and its clock: the one place to silence what is heard (the speaker button).
  const speaker = context.createGain();
  speaker.connect(context.destination);
  const playing = new Map<AudioBufferSourceNode, { at: number; end: number }>();
  return {
    play(at: number, left: Float32Array<ArrayBuffer>, right: Float32Array<ArrayBuffer>): void {
      const buffer = context.createBuffer(2, left.length, SOUND_RATE);
      buffer.copyToChannel(left, 0);
      buffer.copyToChannel(right, 1);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(speaker);
      source.onended = () => {
        playing.delete(source);
        source.disconnect();
      };
      source.start(at / SOUND_RATE);
      playing.set(source, { at, end: at + left.length });
    },
    cut(at: number): void {
      // a stop is rounded up to a sample: a quarter less, so no division makes it one too late
      for (const [source, block] of playing) {
        if (block.end <= at) continue;
        // the last stop counts: without its new end, a later cut would bring the block back
        block.end = Math.max(block.at, at);
        source.stop((block.end - 0.25) / SOUND_RATE);
      }
    },
    mute(on: boolean, at: number): void {
      const { gain } = speaker;
      const when = at / SOUND_RATE;
      gain.cancelScheduledValues(when);
      // this curve starts from whatever the gain is then, so a second press doesn't click either;
      // it never quite arrives, so the end is set once it is too close to hear
      gain.setTargetAtTime(on ? 0 : 1, when, 0.0025);
      gain.setValueAtTime(on ? 0 : 1, when + 0.025);
    },
  };
}

/** The computer's current output. `silent`: processed the same way, for nobody to hear (tests).
    `changed` is called when a device comes or goes. */
export function openSoundOutput(silent: boolean, changed: () => void): SoundOutput {
  const options: AudioContextOptions & { sinkId?: { type: "none" } } = {
    sampleRate: SOUND_RATE,
    latencyHint: "playback",
    ...(silent ? { sinkId: { type: "none" } } : {}),
  };
  const context = new AudioContext(options);
  navigator.mediaDevices.addEventListener("devicechange", changed);
  return {
    ...blocksTo(context),
    // it renders a whole buffer at once, `baseLatency` long
    time: () => Math.ceil((context.currentTime + context.baseLatency) * SOUND_RATE),
    heard() {
      if (context.state !== "running") return null;
      const { contextTime = 0, performanceTime = 0 } = context.getOutputTimestamp();
      return { at: contextTime * 1000, when: performanceTime };
    },
    // a refusal shows as an output that stands still
    rest: () => void context.suspend().catch(() => {}),
    wake: () => void context.resume().catch(() => {}),
    close() {
      navigator.mediaDevices.removeEventListener("devicechange", changed);
      void context.close().catch(() => {});
    },
    async device() {
      // without one the browser may go on as if it were heard, so the clock doesn't tell
      if (silent) return true;
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        return devices.some((d) => d.kind === "audiooutput");
      } catch {
        return true;
      }
    },
  };
}
