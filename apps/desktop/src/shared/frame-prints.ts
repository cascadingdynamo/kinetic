/**
 * Small prints of whole frames, to tell whether each frame of a saved video shows the picture drawn
 * for it. The render host page makes them the same way from the drawn frame and from the decoded
 * one (`printer` in host/export-comparison.ts); main compares them (`unlikeFrames`).
 */

/** A print is PRINT_SIDE² brightness values, each the mean of a GRAIN² block of the print canvas. */
const PRINT_SIDE = 16;
const GRAIN = 4;
/** The side of the square a frame is drawn into, squeezed, before it is printed. */
export const PRINT_CANVAS = PRINT_SIDE * GRAIN;
export const PRINT_BYTES = PRINT_SIDE * PRINT_SIDE;
/** Writes the print of `rgba`, PRINT_CANVAS² pixels, into `out` at `at`. */
export function printInto(rgba: Uint8ClampedArray, out: Uint8Array, at: number): void {
  if (rgba.length !== PRINT_CANVAS * PRINT_CANVAS * 4) throw new Error("Invalid print canvas");
  const sums = new Uint32Array(PRINT_BYTES);
  for (let i = 0; i < PRINT_CANVAS * PRINT_CANVAS; i++) {
    const x = i % PRINT_CANVAS;
    const y = (i - x) / PRINT_CANVAS;
    const luma =
      (77 * (rgba[4 * i] ?? 0) + 150 * (rgba[4 * i + 1] ?? 0) + 29 * (rgba[4 * i + 2] ?? 0)) >> 8;
    const k = Math.floor(y / GRAIN) * PRINT_SIDE + Math.floor(x / GRAIN);
    sums[k] = (sums[k] ?? 0) + luma;
  }
  for (let k = 0; k < PRINT_BYTES; k++) out[at + k] = Math.round((sums[k] ?? 0) / (GRAIN * GRAIN));
}

/** How much lighter the decoded frames are than the drawn ones, on average (for the log). */
export function meanDrift(drawn: Uint8Array, decoded: Uint8Array): number {
  let sum = 0;
  for (let k = 0; k < drawn.length; k++) sum += (decoded[k] ?? 0) - (drawn[k] ?? 0);
  return drawn.length ? sum / drawn.length : 0;
}

/** Mean size of `a` minus `b` and minus `c` (each a start in the prints given with it). */
function change(...parts: [Uint8Array, number, 1 | -1][]): number {
  let sum = 0;
  for (let k = 0; k < PRINT_BYTES; k++) {
    let v = 0;
    for (const [prints, at, sign] of parts) v += sign * (prints[at * PRINT_BYTES + k] ?? 0);
    sum += Math.abs(v);
  }
  return sum / PRINT_BYTES;
}

/**
 * The frames of `decoded` that don't show their picture of `drawn` (both `total` prints): a
 * missing, doubled or broken frame. Only changes from frame to frame are compared, the decoded ones
 * with the drawn ones, so an encoder that is steadily off (lighter, darker, a frame late in a fade)
 * passes. A step from one frame to the next is wrong when its decoded change differs from the drawn
 * one by at least half the drawn change, and by more than the video's own noise (three times its
 * median error, at least one level). A frame is unlike its drawn one when every step it is part of
 * is wrong (a doubled or broken frame), or when its step in is wrong and matches two drawn steps,
 * so that the video skips a frame (unless it catches up after an unlike frame). Changes too small to see in a print are not told apart.
 */
export function unlikeFrames(drawn: Uint8Array, decoded: Uint8Array, total: number): number[] {
  if (drawn.length !== total * PRINT_BYTES || decoded.length !== total * PRINT_BYTES)
    throw new Error("Prints of another length");
  // step j: from frame j - 1 to frame j
  const error = [0];
  const drawnStep = [0];
  for (let j = 1; j < total; j++) {
    error.push(change([decoded, j, 1], [decoded, j - 1, -1], [drawn, j, -1], [drawn, j - 1, 1]));
    drawnStep.push(change([drawn, j, 1], [drawn, j - 1, -1]));
  }
  const errors = error.slice(1).sort((a, b) => a - b);
  const noise = Math.max(1, 3 * (errors[Math.floor(errors.length / 2)] ?? 0));
  const wrong = (j: number) =>
    (error[j] ?? 0) > noise && (error[j] ?? 0) >= (drawnStep[j] ?? 0) / 2;
  const skips = (j: number) =>
    j + 1 < total &&
    2 * change([decoded, j, 1], [decoded, j - 1, -1], [drawn, j + 1, -1], [drawn, j - 1, 1]) <
      (error[j] ?? 0);
  const unlike: number[] = [];
  for (let i = 0; i < total; i++) {
    const steps = [i, i + 1].filter((j) => j >= 1 && j < total);
    if (steps.length === 0) continue;
    // a skip right after an unlike frame is the video catching up
    const skipped = wrong(i) && skips(i) && unlike.at(-1) !== i - 1;
    if (steps.every(wrong) || (i >= 1 && skipped)) unlike.push(i);
  }
  return unlike;
}
