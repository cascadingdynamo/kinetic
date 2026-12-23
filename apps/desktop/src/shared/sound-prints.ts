/**
 * A small print of a video's sound, to tell whether the finished file holds what was mixed. The
 * render host page prints the mix as it is made and the file's sound as it is decoded, both here,
 * and compares them: 2 bytes for each millisecond (7 MB for an hour), never the sound itself.
 */

/** Samples in one value of a print: a millisecond. */
const GRAIN = 48;
/** Values in a moment, the least that is judged: 0.1 s. */
const MOMENT = 100;
/** How often neighbouring samples are averaged first. It takes away what lies above 15 kHz (60 dB at
    16 kHz, 12 at 8 kHz): encoders cut or change that, and hardly anyone hears it. */
const SOFTENED = 10;
/** Half a decibel for each step of a byte, from -120 dB (nothing) to +7. */
const byteOf = (power: number) =>
  Math.max(0, Math.min(255, Math.round(20 * Math.log10(power + 1e-30) + 240)));
const LEVELS = Float32Array.from({ length: 256 }, (_, b) => (b ? 10 ** ((b - 240) / 40) : 0));
/** -60 dB: nothing quieter counts as heard. */
const QUIET = 0.001;

/** Prints `samples` of stereo sound that come in pieces, in order. */
export class SoundPrinter {
  /** Left and right by turns. */
  readonly bytes: Uint8Array;
  /** The loudest sample. */
  peak = 0;
  /** Nothing in it can be heard. Not from `bytes`: they miss what is short or high. */
  get silent(): boolean {
    return this.peak <= QUIET;
  }
  private at = 0;
  private readonly held = [new Float64Array(SOFTENED), new Float64Array(SOFTENED)];
  private readonly sums = [0, 0];

  constructor(samples: number) {
    this.bytes = new Uint8Array(2 * Math.floor(samples / GRAIN));
  }

  add(left: Float32Array, right: Float32Array): void {
    for (const [c, side] of [left, right].entries()) {
      const held = this.held[c] as Float64Array;
      let sum = this.sums[c] as number;
      for (let i = 0; i < side.length; i++) {
        let x = side[i] as number;
        this.peak = Math.max(this.peak, Math.abs(x));
        for (let k = 0; k < SOFTENED; k++) {
          const mean = (x + (held[k] as number)) / 2;
          held[k] = x;
          x = mean;
        }
        sum += x * x;
        if ((this.at + i + 1) % GRAIN > 0) continue;
        // past the end this writes nothing
        this.bytes[2 * ((this.at + i + 1) / GRAIN - 1) + c] = byteOf(sum / GRAIN);
        sum = 0;
      }
      this.sums[c] = sum;
    }
    this.at += left.length;
  }
}

/*
 * The limits come from 103 sounds of every kind through FFmpeg's and Apple's encoders at the
 * export's 192 kbit/s (docs/guide/rendering.md, "The sound is read back").
 */
/** The most a moment may differ, as a part of its own level. Those encoders stay under 0.24. */
const DIFFERS = 0.45;
/** What an encoder may spill of a sound into the moments beside it and into the other side. */
const SPILLS = 0.03;
/** Moments that are looked at together for a shift, how far it is looked for (in ms), what they must
    differ by at least, and how much better they must fit elsewhere: nothing did that was right. */
const TOGETHER = 5;
const REACH = 60;
const SHIFTED = 0.03;
const BETTER = 0.6;

/** The moments (0.1 s each, from 0) where the print of the file isn't the mix's: those of half a
    second at a time, so that who asks can do other work in between. */
export function* unlikeMoments(mix: Uint8Array, file: Uint8Array): Generator<number[]> {
  const values = mix.length / 2;
  // what is left at the end belongs to the last one: too little of it says nothing
  const count = Math.max(1, Math.floor(values / MOMENT));
  const endOf = (m: number) => (m + 1 >= count ? values : (m + 1) * MOMENT);
  /** The sum of the mix's levels on each side of a moment. */
  const sums = Array.from({ length: count }, (_, m) => {
    const sum = [0, 0];
    for (let i = 2 * m * MOMENT; i < 2 * endOf(m); i++)
      sum[i % 2] = (sum[i % 2] as number) + (LEVELS[mix[i] as number] as number);
    return sum;
  });
  /** What a side of a moment is measured against. */
  const levels = sums.map((sum, m) => {
    const length = endOf(m) - m * MOMENT;
    const near = Math.max(...[m - 1, m, m + 1].flatMap((i) => sums[i] ?? 0));
    return sum.map((level) => level + length * QUIET + SPILLS * near);
  });
  /** The sum of what the file, `lag` ms later, is off by in the bytes [from, to), by turns `step`. */
  const off = (from: number, to: number, step: 1 | 2, lag = 0) => {
    let sum = 0;
    for (let i = from; i < to; i += step)
      sum += Math.abs(
        (LEVELS[file[i + 2 * lag] ?? 0] as number) - (LEVELS[mix[i] as number] as number),
      );
    return sum;
  };
  for (let first = 0; first < count; first += TOGETHER) {
    const last = Math.min(count, first + TOGETHER) - 1;
    const all = levels.slice(first, last + 1).reduce((sum, [l = 0, r = 0]) => sum + l + r, 0);
    const [from, to] = [2 * first * MOMENT, 2 * endOf(last)];
    const here = off(from, to, 1);
    let shifted = false;
    for (let lag = 2; here > SHIFTED * all && lag <= REACH && !shifted; lag++)
      shifted = [lag, -lag].some((by) => off(from, to, 1, by) < BETTER * here);
    const unlike: number[] = [];
    for (let m = first; m <= last; m++)
      if (
        shifted ||
        [0, 1].some(
          (c) => off(2 * m * MOMENT + c, 2 * endOf(m), 2) > DIFFERS * (levels[m]?.[c] ?? 0),
        )
      )
        unlike.push(m);
    yield unlike;
  }
}
