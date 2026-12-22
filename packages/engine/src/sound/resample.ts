import { SOUND_RATE } from "./resolve.js";

/** The sample rates of a sound file the mix takes. */
export const MIN_SOURCE_RATE = 8_000;
export const MAX_SOURCE_RATE = 192_000;

/**
 * How to read a sound of one sample rate at the mix's rate: output sample `n` lies `n * down / up`
 * samples into the sound, and is the `width` samples around it, weighted by one row of `taps`.
 */
export interface Kernel {
  up: number;
  down: number;
  /** Samples of the sound that one output sample reads, the first `lead` before its place. */
  width: number;
  lead: number;
  /** `up` rows of `width` weights, one row per possible place between two samples. */
  taps: Float32Array;
}

// Zero crossings on each side, the window's shape, and where the filter starts to close, as a part
// of the highest pitch both rates can hold: noise at -100 dB up to 18 kHz.
const ZEROS = 24;
const BETA = 9;
const CUTOFF = 0.95;

/** The greatest common divisor. */
function gcd(a: number, b: number): number {
  let [x, y] = [a, b];
  while (y !== 0) [x, y] = [y, x % y];
  return x;
}

/** The modified Bessel function of order 0, for the Kaiser window. */
function bessel0(x: number): number {
  let sum = 1;
  let term = 1;
  for (let k = 1; term > sum * 1e-17; k++) {
    term *= (x / (2 * k)) ** 2;
    sum += term;
  }
  return sum;
}

function makeKernel(rate: number): Kernel {
  if (rate === SOUND_RATE) return { up: 1, down: 1, width: 1, lead: 0, taps: Float32Array.of(1) };
  const common = gcd(SOUND_RATE, rate);
  const up = SOUND_RATE / common;
  const shrink = Math.min(1, SOUND_RATE / rate);
  const half = Math.ceil(ZEROS / shrink);
  const width = half * 2;
  const taps = new Float32Array(up * width);
  const row = new Float64Array(width);
  for (let phase = 0; phase < up; phase++) {
    let sum = 0;
    for (let i = 0; i < width; i++) {
      const x = i - half + 1 - phase / up;
      const angle = Math.PI * x * shrink * CUTOFF;
      const sinc = angle === 0 ? 1 : Math.sin(angle) / angle;
      const weight = sinc * bessel0(BETA * Math.sqrt(Math.max(0, 1 - (x / half) ** 2)));
      row[i] = weight;
      sum += weight;
    }
    for (let i = 0; i < width; i++) taps[phase * width + i] = (row[i] as number) / sum;
  }
  return { up, down: rate / common, width, lead: half - 1, taps };
}

// shortcut: tables are kept for good, and an odd rate (47,999 Hz) needs a big one (see ADR 0020);
// keep only the last few if projects with many odd rates turn up
const kernels = new Map<number, Kernel>();

/** The kernel for a sound of `rate` samples a second. Throws a RangeError for one it can't take. */
export function kernelFor(rate: number): Kernel {
  let kernel = kernels.get(rate);
  if (kernel === undefined) {
    if (!Number.isInteger(rate) || rate < MIN_SOURCE_RATE || rate > MAX_SOURCE_RATE)
      throw new RangeError(
        `A sound's sample rate must be a whole number from ${MIN_SOURCE_RATE} to ${MAX_SOURCE_RATE}, not ${rate}`,
      );
    kernel = makeKernel(rate);
    kernels.set(rate, kernel);
  }
  return kernel;
}

/**
 * `length` samples at the mix's rate, the first one `offset` output samples into the sound.
 * `source` holds the sound from its sample `sourceStart` on, with everything the kernel reads.
 */
export function resample(
  kernel: Kernel,
  source: Float64Array,
  sourceStart: number,
  offset: number,
  length: number,
): Float64Array {
  const { up, down, width, lead, taps } = kernel;
  // a sound at the mix's own rate passes through untouched
  if (width === 1) return source.slice(offset - sourceStart, offset - sourceStart + length);
  const out = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    // whole numbers only, so a sample comes out the same whichever block it is in
    const place = (offset + i) * down;
    const whole = Math.floor(place / up);
    const first = whole - lead - sourceStart;
    const row = (place - whole * up) * width;
    // two sums at once: nearly twice as fast as one (the width is always even)
    let even = 0;
    let odd = 0;
    for (let k = 0; k < width; k += 2) {
      even += (source[first + k] as number) * (taps[row + k] as number);
      odd += (source[first + k + 1] as number) * (taps[row + k + 1] as number);
    }
    out[i] = even + odd;
  }
  return out;
}
