/**
 * Small prints of whole frames, to tell whether each frame of a saved video shows the picture drawn
 * for it. The render host page makes them the same way from the drawn frame and from the decoded
 * one (`printer` in host/export-comparison.ts); main compares them (`unlikeFrames`).
 * Not picture-motion.ts: that compares drawn frames with each other exactly, and says where.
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

/** The least error, in levels, of a broken frame's steps: encoders pulse or settle by a level or
    two, a frame from elsewhere differs by far more. */
const BROKEN_LEVELS = 8;
/** The farthest drawn frame, in frames either way, that a decoded frame is matched to. */
const REACH = 3;

/** Mean size, over a print, of decoded step `i - 1` → `i` minus drawn step `from` → `to`. */
function stepError(
  drawn: Uint8Array,
  decoded: Uint8Array,
  i: number,
  from: number,
  to: number,
): number {
  let sum = 0;
  const [e, f, d, g] = [
    i * PRINT_BYTES,
    (i - 1) * PRINT_BYTES,
    to * PRINT_BYTES,
    from * PRINT_BYTES,
  ];
  for (let k = 0; k < PRINT_BYTES; k++)
    sum += Math.abs(
      (decoded[e + k] ?? 0) - (decoded[f + k] ?? 0) - (drawn[d + k] ?? 0) + (drawn[g + k] ?? 0),
    );
  return sum / PRINT_BYTES;
}

/** Whether two drawn frames differ at all. */
function differ(drawn: Uint8Array, a: number, b: number): boolean {
  for (let k = 0; k < PRINT_BYTES; k++)
    if (drawn[a * PRINT_BYTES + k] !== drawn[b * PRINT_BYTES + k]) return true;
  return false;
}

/**
 * Which drawn frame each decoded frame shows: the path of offsets (-REACH..REACH) whose steps
 * from frame to frame best match the drawn steps, each change of offset costing `jump`. Steps,
 * not frames, are compared, so an encoder that is steadily lighter or darker costs nothing.
 */
function align(drawn: Uint8Array, decoded: Uint8Array, total: number, jump: number) {
  const width = 2 * REACH + 1;
  const at = (i: number, o: number) => i + o - REACH;
  const valid = (i: number, o: number) => at(i, o) >= 0 && at(i, o) < total;
  let cost = Array.from({ length: width }, (_, o) =>
    !valid(0, o) ? Infinity : o === REACH ? 0 : jump,
  );
  const back: Uint8Array[] = [];
  const steps: Float64Array[] = [];
  for (let i = 1; i < total; i++) {
    const next = new Array<number>(width).fill(Infinity);
    const from = new Uint8Array(width);
    const step = new Float64Array(width);
    for (let o = 0; o < width; o++) {
      if (!valid(i, o)) continue;
      for (let p = 0; p < width; p++) {
        if (cost[p] === Infinity) continue;
        const e = stepError(drawn, decoded, i, at(i - 1, p), at(i, o));
        const c = (cost[p] ?? 0) + e + (p === o ? 0 : jump);
        if (c < (next[o] ?? 0)) [next[o], from[o], step[o]] = [c, p, e];
      }
    }
    cost = next;
    back.push(from);
    steps.push(step);
  }
  let o = cost.indexOf(Math.min(...cost));
  const offsets = [o];
  const errors = [0];
  for (let i = total - 1; i >= 1; i--) {
    errors[i] = steps[i - 1]?.[o] ?? 0;
    o = back[i - 1]?.[o] ?? REACH;
    offsets.unshift(o);
  }
  return { shown: offsets.map((v, i) => at(i, v)), errors };
}

/**
 * The frames of `decoded` that don't show their picture of `drawn` (both `total` prints): a
 * missing, doubled or broken frame. Each decoded frame is first matched to the drawn frame it
 * shows, up to REACH frames away (`align`). A frame is listed when no decoded frame near it shows
 * its drawn picture (missing), or when it shows the picture of the frame before though the drawn
 * one changes there (doubled). A change of match inside a hold shows the same pictures and passes.
 * The frames a missing one shifts, and one shown twice to catch up, aren't listed. A frame is also
 * listed when every step it is part of still differs from the drawn step it matches by more than
 * the video's own noise and BROKEN_LEVELS, and by at least half that drawn step (a broken frame). The noise is three
 * times the median error of the matched steps where the picture changes (of all steps in a still
 * video), at least one level; it is also what a jump costs.
 */
export function unlikeFrames(drawn: Uint8Array, decoded: Uint8Array, total: number): number[] {
  if (drawn.length !== total * PRINT_BYTES || decoded.length !== total * PRINT_BYTES)
    throw new Error("Prints of another length");
  if (total < 2) return [];
  const noiseOf = ({ shown, errors }: ReturnType<typeof align>) => {
    const moving = errors.filter(
      (_, i) => i > 0 && differ(drawn, shown[i] ?? 0, shown[i - 1] ?? 0),
    );
    const pool = (moving.length ? moving : errors.slice(1)).sort((a, b) => a - b);
    return Math.max(1, 3 * (pool[Math.floor(pool.length / 2)] ?? 0));
  };
  // a first match at the least cost of a jump, only to learn the noise
  const noise = noiseOf(align(drawn, decoded, total, 1));
  const { shown, errors } = align(drawn, decoded, total, noise);
  const wrong = (i: number) => {
    const error = errors[i] ?? 0;
    const step =
      shown[i - 1] === undefined ? 0 : meanDistance(drawn, shown[i - 1] ?? 0, shown[i] ?? 0);
    return error > Math.max(noise, BROKEN_LEVELS) && error >= step / 2;
  };
  const unlike: number[] = [];
  for (let i = 0; i < total; i++) {
    // no decoded frame near shows drawn frame i's picture
    let missing = true;
    for (let j = Math.max(0, i - REACH); j <= Math.min(total - 1, i + REACH); j++)
      if (!differ(drawn, shown[j] ?? 0, i)) missing = false;
    // the right picture of the frame before, again, where the drawn one changes
    const doubled =
      i > 0 &&
      !differ(drawn, shown[i - 1] ?? 0, i - 1) &&
      !differ(drawn, shown[i] ?? 0, i - 1) &&
      differ(drawn, i, i - 1);
    const steps = [i, i + 1].filter((j) => j >= 1 && j < total);
    if (missing || doubled || steps.every(wrong)) unlike.push(i);
  }
  return unlike;
}

/** Mean difference between two drawn frames. */
function meanDistance(drawn: Uint8Array, a: number, b: number): number {
  let sum = 0;
  for (let k = 0; k < PRINT_BYTES; k++)
    sum += Math.abs((drawn[a * PRINT_BYTES + k] ?? 0) - (drawn[b * PRINT_BYTES + k] ?? 0));
  return sum / PRINT_BYTES;
}
