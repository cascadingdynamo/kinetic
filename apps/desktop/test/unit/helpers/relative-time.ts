/**
 * A latency budget measured against the machine's speed right now (issue #160). A test that
 * says "this takes under 50 ms" fails whenever the machine is busy; a test that says "this costs
 * under N calibration loops" does not, because the loop runs in the same process, under the same
 * load, alternating with the work. Only for a real latency budget (a drag's frame): a complexity
 * claim counts operations instead (a counter, a spy), which needs no clock at all.
 *
 * Each round runs `setup` (not timed), then `work`, then the calibration loop. The result is the
 * work's best time over the calibration's best time: the best of several rounds drops the runs
 * that a busy machine interrupted, and the first, cold one.
 */

export interface RelativeCostOptions {
  /** Rounds of work and calibration (default 7). */
  rounds?: number;
  /** The clock (default `performance.now`); tests pass a scripted one. */
  now?: () => number;
  /** The reference work (default {@link calibrationLoop}). */
  calibrate?: () => unknown;
}

/** Keeps the calibration's result alive, so the engine can't drop the loop as dead code. */
let sink: unknown;

/**
 * A fixed amount of the kind of work UI logic does: small objects, a Map, an array sort. About
 * 15 ms on a Steam Deck; only the ratio to it matters, never its own time.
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
    rounds = 7,
    now = () => performance.now(),
    calibrate = calibrationLoop,
  }: RelativeCostOptions = {},
): number {
  let bestWork = Number.POSITIVE_INFINITY;
  let bestCal = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rounds; i++) {
    const prepared = setup();
    const w0 = now();
    sink = work(prepared);
    bestWork = Math.min(bestWork, now() - w0);
    const c0 = now();
    sink = calibrate();
    bestCal = Math.min(bestCal, now() - c0);
  }
  void sink;
  return bestWork / bestCal;
}
