/**
 * Which part of a drawn frame differs from the frame before, for agents asking what moves where no
 * key says so: motion written in a component's code. Drawing is deterministic, so any difference
 * counts, however small: no threshold. The render worker makes the cells; look reads the boxes.
 * Not frame-prints.ts: its prints are blurred on purpose, to match a video's decoded frames.
 */

/** A frame is compared as at most MOTION_GRID² cells: the box it gives is that coarse. */
export const MOTION_GRID = 32;

export interface ChangedBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

const sides = (width: number, height: number) => [
  Math.min(MOTION_GRID, width),
  Math.min(MOTION_GRID, height),
];

/** A hash of each cell's pixels, row by row: equal cells were drawn alike. `rgba` is `width` by
    `height` pixels, as getImageData gives them. */
export function cellsOf(rgba: Uint8ClampedArray, width: number, height: number): Uint32Array {
  const [cols, rows] = sides(width, height) as [number, number];
  const pixels = new Uint32Array(rgba.buffer, rgba.byteOffset, width * height);
  const column = Uint32Array.from({ length: width }, (_, x) => Math.floor((x * cols) / width));
  const cells = new Uint32Array(cols * rows).fill(0x811c9dc5);
  for (let y = 0; y < height; y++) {
    const row = Math.floor((y * rows) / height) * cols;
    for (let x = 0, i = y * width; x < width; x++, i++) {
      const c = row + (column[x] as number);
      // FNV-1a over each cell's pixels in order: a pixel that moves within its cell changes it too
      cells[c] = Math.imul((cells[c] as number) ^ (pixels[i] as number), 0x01000193);
    }
  }
  return cells;
}

/** The part of the frame, in its pixels, whose cells differ between two frames; null: none does. */
export function changedBox(
  before: Uint32Array,
  now: Uint32Array,
  width: number,
  height: number,
): ChangedBox | null {
  const [cols, rows] = sides(width, height) as [number, number];
  let [left, top, right, bottom] = [cols, rows, -1, -1];
  for (let c = 0; c < now.length; c++) {
    if (before[c] === now[c]) continue;
    const [x, y] = [c % cols, Math.floor(c / cols)];
    [left, top] = [Math.min(left, x), Math.min(top, y)];
    [right, bottom] = [Math.max(right, x), Math.max(bottom, y)];
  }
  if (right < 0) return null;
  const at = (cell: number, cells: number, size: number) => Math.floor((cell * size) / cells);
  const [x, y] = [at(left, cols, width), at(top, rows, height)];
  return {
    x,
    y,
    width: at(right + 1, cols, width) - x,
    height: at(bottom + 1, rows, height) - y,
  };
}
