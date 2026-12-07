/**
 * A latency budget measured against the machine's speed right now (issue #160). A test that
 * says "this takes under 50 ms" fails whenever the machine is busy; a test that says "this costs
 * under N calibration loops" does not, because the loop runs in the same process, under the same
 * load, alternating with the work. Only for a real latency budget (a drag's frame): a complexity
 * claim counts operations instead (a counter, a spy), which needs no clock at all.
 *
 * Each round runs `setup` (not timed), then `work`, then the calibration loop right after it,
 * and takes the ratio of the two: a busy moment slows both halves of a round alike, so the
 * ratio holds where either time alone would not. The result is the median of the rounds'
 * ratios, which drops the rounds a busy machine interrupted in one half only. The first
 * `warmUp` rounds are not counted: until the engine has compiled both, a round measures the
 * compiler. (On a Steam Deck under load, the best time of each over 11 rounds without a
 * warm-up gave a drag 1.2 to 1.8 loops and a 3 times slower one 2.3 to 4.3; paired medians after
 * 10 warm-up rounds give a 3 times slower drag 2.4 to 3.7 times the cost of one.)
 */

/**
 * The timeout for a test that measures with `relativeCost`: a hang bound, never a speed claim.
 * Each call runs about 21 rounds of the work and a 15 ms calibration loop; under another suite's
 * load the ratio holds but the wall time grows several times, past vitest's 5 s default (nine
 * edit-budget tests and a seam-planner test timed out at a load average of 15 to 36).
 */
export const RELATIVE_COST_HANG_MS = 120_000;

export interface RelativeCostOptions {
  /** Rounds of work and calibration whose ratios are counted (default 11). */
  rounds?: number;
  /** Rounds run first and not counted, while the engine compiles both (default 10). */
  warmUp?: number;
  /** The clock (default `performance.now`); tests pass a scripted one. */
  now?: () => number;
  /** The reference work (default {@link calibrationLoop}). */
  calibrate?: () => unknown;
}

/** Keeps the calibration's result alive, so the engine can't drop the loop as dead code. */
let sink: unknown;

/**
 * What the calibration loop takes on a Steam Deck (the spec's budgets are a Deck's), in ms: the
 * one number that turns a millisecond budget into loops. Measured on a Steam Deck OLED under
 * Node 26 (the median of 270 loops after 30 warm-up ones: 5.8 to 7.0 ms; the 15 ms recorded
 * before was an older engine's, and made every budget about 2.5 times stricter than the spec).
 * An engine of another major runs the loop at another speed: re-measure it then, on a Deck, and
 * change both constants (relative-time.test.ts fails until CALIBRATION_NODE_MAJOR matches).
 */
export const CALIBRATION_DECK_MS = 6;
/** The Node major CALIBRATION_DECK_MS was measured under. */
export const CALIBRATION_NODE_MAJOR = 26;

/**
 * A fixed amount of the kind of work UI logic does: small objects, a Map, an array sort. About
 * CALIBRATION_DECK_MS on a Steam Deck; only the ratio to it matters, never its own time.
 */
export function calibrationLoop(): number {
  const m = new Map<number, { a: number; b: string }>();
  for (let i = 0; i < 20_000; i++) m.set(i, { a: (i * 7919) % 10_007, b: `k${i % 97}` });
  let s = 0;
  for (const [k, v] of m) s += (k ^ v.a) + v.b.length;
  const sorted = [...m.values()].sort((x, y) => x.a - y.a);
  return s + (sorted[0]?.a ?? 0) + sorted.length;
}

export function relativeCost<T>(
  setup: () => T,
  work: (prepared: T) => unknown,
  {
    rounds = 11,
    warmUp = 10,
    now = () => performance.now(),
    calibrate = calibrationLoop,
  }: RelativeCostOptions = {},
): number {
  const ratios: number[] = [];
  for (let i = 0; i < warmUp + rounds; i++) {
    const prepared = setup();
    const w0 = now();
    sink = work(prepared);
    const w = now() - w0;
    const c0 = now();
    sink = calibrate();
    const c = now() - c0;
    if (i >= warmUp) ratios.push(w / c);
  }
  void sink;
  ratios.sort((a, b) => a - b);
  return ratios[ratios.length >> 1] as number;
}
