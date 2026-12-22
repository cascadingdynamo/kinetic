import { SOUND_RATE } from "./resolve.js";

/**
 * The sample rates (whole numbers) of a sound file the mix takes: the size of a table follows the
 * rate. Refuse a file outside them when it is read, with a clear error; here it is only silent.
 */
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

// Zero crossings on each side, the window's shape, and where the filter closes, as a part of the
// highest pitch both rates can hold. Noise and false tones are at -95 dB or lower up to about 82%
// of the highest pitch the file can hold (18 kHz at 44.1 kHz) and grow quickly above it.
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

/** Weights kept over all tables: 64 MB. The largest table has 9.3 million, a common one 15,000. */
const MAX_KEPT_WEIGHTS = 16_000_000;
/** The tables made so far, the one used last at the end. */
const kernels = new Map<number, Kernel>();

/** The kernel for a sound of `rate` samples a second, or undefined for a rate the mix can't take. */
export function kernelFor(rate: number): Kernel | undefined {
  if (!Number.isInteger(rate) || rate < MIN_SOURCE_RATE || rate > MAX_SOURCE_RATE) return undefined;
  const kernel = kernels.get(rate) ?? makeKernel(rate);
  kernels.delete(rate);
  kernels.set(rate, kernel);
  let kept = 0;
  for (const { taps } of kernels.values()) kept += taps.length;
  for (const [oldest, { taps }] of kernels) {
    if (kept <= MAX_KEPT_WEIGHTS) break;
    kernels.delete(oldest);
    kept -= taps.length;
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
