/**
 * A frame ceiling that a slow Timeline fails and a busy machine doesn't (#413). The ceiling itself is
 * one rule: no task over 50 ms. A shared runner stalls now and then, in whatever it runs; the app's
 * own work comes back each time. So what is too slow is measured again from the start, in a fresh
 * app (a cost of the first run only comes back too), and only a ceiling missed every time fails.
 * What this lets by: work over 50 ms that a whole try now and then doesn't have.
 */

/** Frames over a measured stretch, in ms. */
export interface Frames {
  /** The tasks over 50 ms. */
  long: number[];
  p50: number;
  p95: number;
  max: number;
  clips: number;
}

export const TRIES = 3;

/** Measures until a try has no long task, at most `TRIES` times, and gives each try's long tasks:
    the ceiling holds when the last is empty. `measure` starts an app of its own and ends it. */
export async function longTasks(
  name: string,
  measure: (attempt: number) => Promise<Frames>,
): Promise<number[][]> {
  const tries: number[][] = [];
  while (tries.length < TRIES && tries.at(-1)?.length !== 0) {
    const f = await measure(tries.length);
    const ms = (v: number) => `${v.toFixed(1)} ms`;
    console.log(
      [
        `timeline ${name}: frame p50 ${ms(f.p50)}, p95 ${ms(f.p95)}, max ${ms(f.max)}, ${f.clips} clips drawn`,
        ...(f.long.length > 0 ? [`  tasks over 50 ms: ${f.long.join(", ")}`] : []),
      ].join("\n"),
    );
    tries.push(f.long);
  }
  return tries;
}
