import { type Kernel, kernelFor } from "./resample.js";
import { frameAtSample, SOUND_RATE } from "./resolve.js";

/** Whole frames of the project, from `start` up to `end`, the first frame after them. */
export interface FrameStretch {
  start: number;
  end: number;
}

/** What a meter found. Plain data; every number is finite. */
export interface SoundReading {
  /**
   * Integrated loudness in LUFS (ITU-R BS.1770, with both gates). `null` when nothing counts: less
   * than 0.4 seconds of sound, or all of it at or below -70 LUFS.
   */
  loudness: number | null;
  /** The highest level, also between the samples, in dBTP, and its frame. `null` for digital silence. */
  truePeak: { level: number; frame: number } | null;
  /** The frames in which both sides are silent throughout, in stretches of half a second or more. */
  silent: FrameStretch[];
  /** The frames in which a sample is over full level, so the mix cuts it off. */
  clipped: FrameStretch[];
}

/** -60 dBFS, the level under which an export calls its saved sound silent too. */
const SILENT_LEVEL = 0.001;
/** Half a second, in samples: longer than most pauses inside a spoken sentence. */
const SHORTEST_SILENCE = SOUND_RATE / 2;

/** Anything above it is a broken sample. Its square and the sum of an hour of them stay numbers. */
const LARGEST = 1e100;

/** 0.1 seconds. Loudness is taken over 0.4 seconds, a new one every step. */
const STEP = SOUND_RATE / 10;
/** BS.1770's level of -70 LUFS, below which nothing counts, as mean energy. */
const QUIETEST = 10 ** ((-70 + 0.691) / 10);

// True peak is read at every sample and at three points up to the next one (BS.1770, annex 2, asks
// for four a sample), with the weights the mix uses for a sound of a quarter of its rate.
const { taps, width, lead } = kernelFor(SOUND_RATE / 4) as Kernel;
const AFTER = width - 1 - lead;
/** Before a step: the samples that its first points reach back to. */
const BEFORE = width - 1;
const HALF = width / 2;
const weight = (row: number, i: number) => taps[row * width + i] as number;
// The third point's weights are the first one's backwards, and the middle one's are the same both
// ways. So both ends of the samples are taken together: a third of the multiplications.
const MIDDLE = Float64Array.from({ length: HALF }, (_, i) => weight(2, i));
const EVEN = MIDDLE.map((_, i) => (weight(1, i) + weight(1, width - 1 - i)) / 2);
const ODD = MIDDLE.map((_, i) => (weight(1, i) - weight(1, width - 1 - i)) / 2);
/** The most a point can lie above the highest sample it is worked out from. */
const RISE = Math.max(
  ...[1, 2].map((row) =>
    taps.subarray(row * width, (row + 1) * width).reduce((sum, tap) => sum + Math.abs(tap), 0),
  ),
);
/** How many samples are looked at together, to leave out those that can't hold the peak. */
const GROUP = 32;

/** One side: the samples of the step, and the K-weighting filter's memory. */
class Side {
  readonly samples = new Float64Array(BEFORE + STEP + AFTER);
  private readonly memory = new Float64Array(4);

  /** The energy of the full step after K-weighting (BS.1770's two filters for 48,000 a second). */
  energy(): number {
    let [a, b, c, d] = this.memory as unknown as [number, number, number, number];
    let sum = 0;
    for (let i = BEFORE; i < BEFORE + STEP; i++) {
      const x = this.samples[i] as number;
      const y = 1.53512485958697 * x + a;
      a = -2.69169618940638 * x + 1.69065929318241 * y + b;
      b = 1.19839281085285 * x - 0.73248077421585 * y;
      const z = y + c;
      c = -2 * y + 1.99004745483398 * z + d;
      d = y - 0.99007225036621 * z;
      sum += z * z;
    }
    // in silence the memory fades to numbers so small that some processors slow down
    [a, b, c, d].forEach((m, i) => {
      this.memory[i] = Math.abs(m) < 1e-30 ? 0 : m;
    });
    return sum;
  }
}

/**
 * Measures the sound of a project: `add` every block of the mix from its first sample to its last,
 * before the cut at full level (`MixedSound.uncut`), then `finish`. The reading is the same to the
 * last digit whatever the blocks, because it is worked out in steps counted from the first sample.
 */
export class SoundMeter {
  private readonly left = new Side();
  private readonly right = new Side();
  /** Samples in the step so far, and before it. */
  private filled = 0;
  private start = 0;
  private finished = false;
  private readonly energies: number[] = [];
  private peak = 0;
  private peakAt = 0;
  /** The first sample of the silence that lasts until now. */
  private quietFrom = 0;
  private readonly silent: FrameStretch[] = [];
  private readonly clipped: FrameStretch[] = [];

  constructor(private readonly fps: number) {}

  /** The next samples, of any number. One that isn't a number is silence, as in the mix. */
  add(left: Float32Array | Float64Array, right: Float32Array | Float64Array): void {
    if (this.finished) throw new Error("The meter has finished");
    if (left.length !== right.length)
      throw new RangeError(
        `Both sides need as many samples, not ${left.length} and ${right.length}`,
      );
    for (let at = 0; at < left.length; ) {
      const n = Math.min(STEP - this.filled, left.length - at);
      const to = BEFORE + this.filled;
      this.left.samples.set(left.subarray(at, at + n), to);
      this.right.samples.set(right.subarray(at, at + n), to);
      this.filled += n;
      at += n;
      if (this.filled === STEP) this.step();
    }
  }

  /** The reading of everything added. Call it once, at the end. */
  finish(): SoundReading {
    if (this.finished) throw new Error("The meter has finished");
    this.finished = true;
    const { filled, left, right } = this;
    // silence after the end, for the last points to reach into
    for (const { samples } of [left, right]) samples.fill(0, BEFORE + filled);
    this.scan();
    this.findPeak(filled + AFTER);
    this.endSilence(this.start + filled);
    return {
      loudness: integrated(this.energies),
      truePeak:
        this.peak === 0
          ? null
          : { level: 20 * Math.log10(this.peak), frame: frameAtSample(this.peakAt, this.fps) },
      silent: this.silent,
      clipped: this.clipped,
    };
  }

  /** Measures a full step and makes room for the next. */
  private step(): void {
    this.scan();
    this.findPeak(STEP);
    this.energies.push((this.left.energy() + this.right.energy()) / STEP);
    for (const { samples } of [this.left, this.right]) samples.copyWithin(0, STEP, STEP + BEFORE);
    this.start += STEP;
    this.filled = 0;
  }

  /** Silences broken samples, and finds the silent and the clipped ones. */
  private scan(): void {
    const l = this.left.samples;
    const r = this.right.samples;
    for (let i = BEFORE; i < BEFORE + this.filled; i++) {
      let a = Math.abs(l[i] as number);
      let b = Math.abs(r[i] as number);
      if (!(a < LARGEST)) a = l[i] = 0;
      if (!(b < LARGEST)) b = r[i] = 0;
      const loudest = Math.max(a, b);
      if (loudest <= SILENT_LEVEL) continue;
      const at = this.start + i - BEFORE;
      this.endSilence(at);
      this.quietFrom = at + 1;
      // in single precision, as the mix cuts
      if (loudest > 1 && Math.fround(loudest) > 1) this.clip(frameAtSample(at, this.fps));
    }
  }

  private clip(frame: number): void {
    const last = this.clipped.at(-1);
    if (last !== undefined && frame <= last.end) last.end = Math.max(last.end, frame + 1);
    else this.clipped.push({ start: frame, end: frame + 1 });
  }

  /** Notes the silence before sample `end`, if it is long enough and fills a frame. */
  private endSilence(end: number): void {
    if (end - this.quietFrom < SHORTEST_SILENCE) return;
    // the frame after the one that holds the last sample before the silence
    const start = this.quietFrom === 0 ? 0 : frameAtSample(this.quietFrom - 1, this.fps) + 1;
    const stretch = { start, end: frameAtSample(end, this.fps) };
    if (stretch.start < stretch.end) this.silent.push(stretch);
  }

  /** Looks for a higher peak at the `count` samples (and between them) whose surroundings are here. */
  private findPeak(count: number): void {
    const sides = [this.left.samples, this.right.samples];
    // the first of them is AFTER samples before the step; before the project there is nothing
    for (let i = this.start === 0 ? AFTER : 0; i < count; i += GROUP) {
      const n = Math.min(GROUP, count - i);
      let highest = 0;
      for (const samples of sides)
        for (let k = i; k < i + n + BEFORE; k++) {
          const x = Math.abs(samples[k] as number);
          if (x > highest) highest = x;
        }
      if (highest * RISE <= this.peak) continue;
      for (const samples of sides)
        for (let k = i; k < i + n; k++) {
          const at = this.start + k - AFTER;
          let middle = 0;
          let even = 0;
          let odd = 0;
          for (let j = 0; j < HALF; j++) {
            const x = samples[k + j] as number;
            const y = samples[k + BEFORE - j] as number;
            middle += (x + y) * (MIDDLE[j] as number);
            even += (x + y) * (EVEN[j] as number);
            odd += (x - y) * (ODD[j] as number);
          }
          this.higher(samples[k + lead] as number, at);
          this.higher(even + odd, at);
          this.higher(middle, at);
          this.higher(even - odd, at);
        }
    }
  }

  /** Takes `x` as the peak if it is higher, or as high and earlier. */
  private higher(x: number, at: number): void {
    const level = Math.abs(x);
    if (level < this.peak || (level === this.peak && at >= this.peakAt)) return;
    this.peak = level;
    this.peakAt = at;
  }
}

/** BS.1770's integrated loudness from the mean energy of every 0.1 seconds. */
function integrated(energies: readonly number[]): number | null {
  const blocks: number[] = [];
  for (let i = 3; i < energies.length; i++) {
    const [a, b, c, d] = energies.slice(i - 3, i + 1) as [number, number, number, number];
    const block = (a + b + c + d) / 4;
    if (block > QUIETEST) blocks.push(block);
  }
  if (blocks.length === 0) return null;
  const mean = (all: readonly number[]) => all.reduce((sum, e) => sum + e, 0) / all.length;
  // the second gate: 10 LU below the loudness of what is left
  const gate = mean(blocks) / 10;
  return -0.691 + 10 * Math.log10(mean(blocks.filter((e) => e > gate)));
}
