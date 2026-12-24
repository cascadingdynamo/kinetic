/**
 * Whether this machine can encode a video, found by encoding a few frames of it with the export's
 * own encoder and settings, into memory, and reading them back (#442). Only an encoder that says no
 * is a no: a slow start, a canvas or a decoder that fails leave the answer open, and then the
 * export goes on and its own checks decide.
 */
import { SOUND_RATE } from "@kinetic/engine";
import {
  ALL_FORMATS,
  AudioSampleSink,
  BufferSource,
  BufferTarget,
  Input,
  Mp4OutputFormat,
  Output,
} from "mediabunny";
import { AAC_PACKET } from "../shared/export-sound.js";
import type { EncoderAnswer, VideoSpec } from "../worker/protocol.js";
import { soundSource, WebCodecsMp4Encoder } from "./encoder.js";
import { exportSamples } from "./export-comparison.js";

const FRAMES = 3;
/** The longest one try takes. */
const TRY_MS = 10_000;

type Try = { is: "works" } | { is: "failed" | "unclear"; error: string };

/** What rejects as soon as `signal` stops it or `ms` have passed. */
function limited(signal: AbortSignal, ms: number) {
  const stop = AbortSignal.any([signal, AbortSignal.timeout(ms)]);
  const stopped = new Promise<never>((_, reject) => {
    stop.addEventListener("abort", () => reject(stop.reason), { once: true });
  });
  return { stop, stopped };
}

function testPicture({ width, height }: VideoSpec): ImageBitmap {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("OffscreenCanvas 2D context unavailable");
  ctx.fillStyle = "#4080c0";
  ctx.fillRect(0, 0, width / 2, height);
  return canvas.transferToImageBitmap();
}

async function tryEncoder(
  video: VideoSpec,
  software: boolean,
  signal: AbortSignal,
  ms: number,
): Promise<Try> {
  const spec = { ...video, total: FRAMES };
  let file = new Uint8Array(0);
  const encoder = new WebCodecsMp4Encoder(async (position, bytes) => {
    const end = position + bytes.length;
    if (end > file.length) {
      const longer = new Uint8Array(end);
      longer.set(file);
      file = longer;
    }
    file.set(bytes, position);
  });
  const { stop, stopped } = limited(signal, ms);
  let encoding = false;
  let picture: ImageBitmap | undefined;
  const run = async () => {
    picture = testPicture(video);
    encoding = true;
    await encoder.start(spec, { software });
    for (let i = 0; i < FRAMES; i++) await encoder.addFrame(picture, i);
    await encoder.finish();
    encoding = false;
    await exportSamples(
      {
        video: spec,
        frames: Array.from({ length: FRAMES }, (_, i) => i),
        size: file.length,
        read: async (position, length) => file.slice(position, position + length),
        signal: stop,
      },
      () => {},
    );
  };
  try {
    await Promise.race([run(), stopped]);
    return { is: "works" };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    return { is: encoding && !stop.aborted ? "failed" : "unclear", error };
  } finally {
    if (encoding) void encoder.cancel().catch(() => {});
    picture?.close();
  }
}

/** A short click, and the sample it starts at on the left and on the right in a sound of `length`.
    The first is where the sound begins: an encoder that puts no silence first loses it. */
const CLICK = Float32Array.from({ length: 24 }, (_, i) => 0.8 * Math.sin((Math.PI * i) / 24));
const clicksIn = (length: number) => [0, Math.min(5000, length - CLICK.length)] as const;
const POWER = CLICK.reduce((sum, x) => sum + x * x, 0);

/** The moment of sound that is tried: as long as the export's `samples` where they are few, as
    Windows' encoder can't end fewer than 1,024. Of more, a moment that ends as far into a packet as
    they do: encoders differ in how they end the last one. */
export function testSound(samples: number): [left: Float32Array, right: Float32Array] {
  const most = 8 * AAC_PACKET;
  const length = samples < most ? samples : most + (samples % AAC_PACKET);
  return clicksIn(length).map((at) => {
    const side = new Float32Array(length);
    side.set(CLICK, at);
    return side;
  }) as [Float32Array, Float32Array];
}

/** Throws unless each side of a sound of `length` samples has its click where it was, within a
    sample, about as loud. */
export function checkSides(sides: readonly Float32Array[], length: number): void {
  for (const [c, expected] of clicksIn(length).entries()) {
    const side = sides[c] ?? new Float32Array(0);
    let [found, most] = [-1, 0];
    for (let at = 0; at + CLICK.length <= side.length; at++) {
      let sum = 0;
      for (const [i, x] of CLICK.entries()) sum += x * (side[at + i] as number);
      if (sum > most) [found, most] = [at, sum];
    }
    const level = most / POWER;
    if (Math.abs(found - expected) > 1 || level < 0.5 || level > 1.5)
      throw new Error(
        `The sound came back wrong: side ${c} at ${found} instead of ${expected}, level ${level.toFixed(2)}`,
      );
  }
}

async function trySound(
  samples: number,
  addOn: boolean,
  signal: AbortSignal,
  ms: number,
): Promise<Try> {
  const { stop, stopped } = limited(signal, ms);
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat(), target });
  // a decoder that fails says nothing about the encoder
  let decoding = false;
  const run = async () => {
    const { source, seen, add } = soundSource(addOn);
    output.addAudioTrack(source);
    await output.start();
    const given = testSound(samples);
    await add(...given);
    await output.finalize();
    const { length } = given[0];
    const heard = seen.packets * AAC_PACKET - seen.delay;
    if (heard < length || heard > length + 2 * AAC_PACKET)
      throw new Error(`The sound came back with ${heard} samples instead of ${length}`);
    const sides = given.map(() => new Float32Array(heard));
    decoding = true;
    const input = new Input({
      source: new BufferSource(target.buffer as ArrayBuffer),
      formats: ALL_FORMATS,
    });
    try {
      const track = await input.getPrimaryAudioTrack();
      if (!track) throw new Error("The sound has no track");
      for await (const sample of new AudioSampleSink(track).samples()) {
        const at = Math.round(sample.timestamp * SOUND_RATE);
        for (const [planeIndex, side] of sides.entries()) {
          const data = new Float32Array(sample.numberOfFrames);
          sample.copyTo(data, { planeIndex, format: "f32-planar" });
          for (const [n, x] of data.entries()) if (at + n >= 0) side[at + n] = x;
        }
        sample.close();
      }
    } finally {
      input.dispose();
    }
    decoding = false;
    checkSides(sides, length);
  };
  try {
    await Promise.race([run(), stopped]);
    return { is: "works" };
  } catch (e) {
    void output.cancel().catch(() => {});
    const error = `sound: ${e instanceof Error ? e.message : String(e)}`;
    return { is: stop.aborted || decoding ? "unclear" : "failed", error };
  }
}

/** Tries the encoders the export would get: the picture's, and the sound's for `samples` of it. */
export async function checkEncoder(
  video: VideoSpec,
  signal: AbortSignal,
  ms = TRY_MS,
  samples?: number,
): Promise<EncoderAnswer> {
  const answer = await checkPicture(video, signal, ms);
  if (samples === undefined || answer.failed) return answer;
  signal.throwIfAborted();
  const sound = await firstThatWorks((addOn) => trySound(samples, addOn, signal, ms), signal);
  return {
    ...answer,
    sound: sound.is,
    ...(sound.second ? { soundAddOn: true } : {}),
    errors: [...answer.errors, ...sound.errors],
  };
}

/** Tries the computer's own encoder, then once the other: the picture's without graphics hardware,
    the sound's that comes with Kinetic. `second`: the export must use that one. */
async function firstThatWorks(attempt: (second: boolean) => Promise<Try>, signal: AbortSignal) {
  const first = await attempt(false);
  if (first.is === "works") return { second: false, is: first.is, errors: [] };
  signal.throwIfAborted();
  const second = await attempt(true);
  if (second.is === "works") return { second: true, is: second.is, errors: [first.error] };
  const errors = [first.error, second.error];
  if (first.is === "failed" && second.is === "failed")
    return { second: false, is: first.is, errors };
  // the one that didn't say no
  return { second: first.is === "failed", is: "unclear" as const, errors };
}

async function checkPicture(
  video: VideoSpec,
  signal: AbortSignal,
  ms: number,
): Promise<EncoderAnswer> {
  const { second, is, errors } = await firstThatWorks(
    (software) => tryEncoder(video, software, signal, ms),
    signal,
  );
  return { software: second, ...(is === "failed" ? { failed: true } : {}), errors };
}
