/**
 * Which part of a drawn frame differs from the frame before, for agents asking what moves where no
 * key says so: motion written in a component's code. Drawing is deterministic, so any difference
 * counts, however small: no threshold, and no hash that could miss one. The render worker compares;
 * look reads the boxes.
 * Not frame-prints.ts: its prints are blurred on purpose, to match a video's decoded frames.
 */

export interface ChangedBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The smallest part of the frame with every pixel that differs between two frames; null: none does.
    Both are `width` by `height` pixels, as getImageData gives them. */
export function changedBox(
  before: Uint8ClampedArray,
  now: Uint8ClampedArray,
  width: number,
  height: number,
): ChangedBox | null {
  // a pixel's four channels at once
  const pixels = (d: Uint8ClampedArray) => new Uint32Array(d.buffer, d.byteOffset, width * height);
  const [a, b] = [pixels(before), pixels(now)];
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i++) {
      if (a[i] === b[i]) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}
