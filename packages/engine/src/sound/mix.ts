import { kernelFor, resample } from "./resample.js";
import type { SoundItem } from "./resolve.js";

/** A decoded sound file, as the caller hands it to the mix. */
export interface SoundReader {
  /**
   * Samples a second: a whole number from `MIN_SOURCE_RATE` to `MAX_SOURCE_RATE`. A sound of any
   * other rate is silent, as if it had no reader: refuse such a file when it is read.
   */
  rate: number;
  /**
   * The samples [from, to) of every channel, at the file's own rate. Shorter arrays mean the sound
   * ends there. `null` when they can't be had: the clip is silent for this mix. Called with exactly
   * the ranges `soundNeeds` names for the same stretch, so fetch those first.
   */
  read(from: number, to: number): readonly Float32Array[] | null;
}

/** The readers by asset id. A sound without one is silent. */
export type SoundReaders = ReadonlyMap<string, SoundReader>;

/** The part of a sound file, in its own samples, that one clip needs for a stretch of the mix. */
export interface SoundNeed {
  item: SoundItem;
  from: number;
  /** The first sample not needed. Can lie past the end of the sound. */
  to: number;
}

export interface MixedSound {
  left: Float32Array;
  right: Float32Array;
  /** How many samples, over both sides, were too loud and cut off at full level. */
  cut: number;
  /** The same samples before they were cut off, for `SoundMeter`. */
  uncut: { left: Float64Array; right: Float64Array };
}

/** What to fetch before mixing `length` samples from sample `start`, one entry per playing clip. */
export function soundNeeds(
  items: readonly SoundItem[],
  readers: SoundReaders,
  start: number,
  length: number,
): SoundNeed[] {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(length) || length < 0)
    throw new RangeError(`A mix needs whole samples, not ${length} from ${start}`);
  const needs: SoundNeed[] = [];
  for (const item of items) {
    const reader = readers.get(item.asset);
    const first = Math.max(start, item.start);
    const last = Math.min(start + length, item.end) - 1;
    if (reader === undefined || first > last) continue;
    const kernel = kernelFor(reader.rate);
    if (kernel === undefined) continue;
    const { up, down, width, lead } = kernel;
    const place = (sample: number) => Math.floor(((sample - item.contentStart) * down) / up) - lead;
    needs.push({ item, from: Math.max(0, place(first)), to: place(last) + width });
  }
  return needs;
}

/**
 * The one mix: what the Preview plays and an export writes. `length` samples in stereo from sample
 * `start`, the same whatever the block they are mixed in.
 */
export function mixSound(
  items: readonly SoundItem[],
  readers: SoundReaders,
  start: number,
  length: number,
): MixedSound {
  // sums in double precision, so nothing overflows before the cut
  const left = new Float64Array(length);
  const right = new Float64Array(length);
  for (const { item, from, to } of soundNeeds(items, readers, start, length)) {
    const reader = readers.get(item.asset);
    const kernel = reader && kernelFor(reader.rate);
    const channels = reader?.read(from, to);
    if (!kernel || !channels) continue;
    const first = Math.max(start, item.start);
    const n = Math.min(start + length, item.end) - first;
    const [l, r] = stereo(channels, from, to, kernel.lead).map((side) =>
      resample(kernel, side, from - kernel.lead, first - item.contentStart, n),
    ) as [Float64Array, Float64Array?];
    const at = first - start;
    // The one place volume is applied, sample by sample.
    for (let i = 0; i < n; i++) {
      (left[at + i] as number) += (l[i] as number) * item.volume;
      (right[at + i] as number) += ((r ?? l)[i] as number) * item.volume;
    }
  }
  const [cutLeft, cutRight] = [cutOff(left), cutOff(right)];
  return {
    left: cutLeft.samples,
    right: cutRight.samples,
    cut: cutLeft.cut + cutRight.cut,
    uncut: { left, right },
  };
}

const HALF_POWER = Math.SQRT1_2;
/** How much of each channel goes to the left and right, by channel count (Web Audio's down-mix). */
const DOWN_MIX: Record<number, readonly (readonly number[])[]> = {
  1: [[1]],
  // left, right, surround left, surround right
  4: [
    [0.5, 0, 0.5, 0],
    [0, 0.5, 0, 0.5],
  ],
  // left, right, center, low-frequency, surround left, surround right
  6: [
    [1, 0, HALF_POWER, 0, HALF_POWER, 0],
    [0, 1, HALF_POWER, 0, 0, HALF_POWER],
  ],
};
const FIRST_TWO = [[1], [0, 1]];

/**
 * The samples [from - lead, to) for left and right, or once for both when the sound is mono.
 * Silence before the piece and where it ends early; a sample that isn't a number is silence too.
 */
function stereo(
  channels: readonly Float32Array[],
  from: number,
  to: number,
  lead: number,
): Float64Array[] {
  return (DOWN_MIX[channels.length] ?? FIRST_TWO).map((gains) => {
    const side = new Float64Array(lead + to - from);
    gains.forEach((gain, c) => {
      const channel = channels[c];
      if (gain === 0 || channel === undefined) return;
      const n = Math.min(channel.length, to - from);
      for (let i = 0; i < n; i++) {
        const x = channel[i] as number;
        if (Number.isFinite(x)) (side[lead + i] as number) += x * gain;
      }
    });
    return side;
  });
}

/** `sum` cut off at full level, and how many samples were. */
function cutOff(sum: Float64Array): { samples: Float32Array; cut: number } {
  const samples = Float32Array.from(sum);
  let cut = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i] as number;
    if (x >= -1 && x <= 1) continue;
    samples[i] = Math.sign(x);
    cut++;
  }
  return { samples, cut };
}
