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
/** Mean brightness difference (0-255) that encoding alone stays under at this size. */
const NOISE = 2;
/** A frame this far from its drawn picture is broken, whatever it is closer to. */
const BROKEN = 24;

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

function distance(a: Uint8Array, i: number, b: Uint8Array, j: number): number {
  let sum = 0;
  for (let k = 0; k < PRINT_BYTES; k++)
    sum += Math.abs((a[i * PRINT_BYTES + k] ?? 0) - (b[j * PRINT_BYTES + k] ?? 0));
  return sum / PRINT_BYTES;
}

/**
 * The frames of `decoded` that don't show their picture of `drawn` (both `total` prints): far from
 * it, or clearly closer to the frame drawn before or after it (a missing or doubled frame).
 * Changes too small to see in a print are not told apart.
 */
export function unlikeFrames(drawn: Uint8Array, decoded: Uint8Array, total: number): number[] {
  if (drawn.length !== total * PRINT_BYTES || decoded.length !== total * PRINT_BYTES)
    throw new Error("Prints of another length");
  const unlike: number[] = [];
  for (let i = 0; i < total; i++) {
    const own = distance(decoded, i, drawn, i);
    const neighbour = [i - 1, i + 1].some(
      (j) => j >= 0 && j < total && 2 * distance(decoded, i, drawn, j) + NOISE < own,
    );
    if (own > BROKEN || neighbour) unlike.push(i);
  }
  return unlike;
}
