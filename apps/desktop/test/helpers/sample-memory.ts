import { setTimeout as pause } from "node:timers/promises";

/** The highest page memory seen while the sound is measured, including the initial reading. */
export async function peakMemory(
  measuring: Promise<unknown>,
  initial: number,
  page: () => Promise<number>,
): Promise<number> {
  let peak = initial;
  let over = false;
  const stop = () => {
    over = true;
  };
  void measuring.then(stop, stop);
  while (!over) {
    peak = Math.max(peak, await page());
    // On Windows and Linux the reading itself never yields to the job's messages.
    if (!over) await pause(50);
  }
  return peak;
}
