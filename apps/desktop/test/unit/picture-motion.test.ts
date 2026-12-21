/** Which part of a drawn frame changed since the frame before: exact, as drawing is deterministic. */
import { expect, it } from "vitest";
import { cellsOf, changedBox, MOTION_GRID } from "../../src/shared/picture-motion.js";

/** A `width` by `height` frame, black, with these pixels white. */
function frame(width: number, height: number, white: [number, number][] = []) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  for (const [x, y] of white) rgba.fill(255, 4 * (y * width + x), 4 * (y * width + x) + 3);
  return rgba;
}

it("finds one changed pixel, and gives the part of the frame around it", () => {
  const [w, h] = [640, 320];
  const before = cellsOf(frame(w, h), w, h);
  expect(changedBox(before, cellsOf(frame(w, h), w, h), w, h)).toBeNull();
  // cells are 20 by 10 pixels here
  expect(changedBox(before, cellsOf(frame(w, h, [[45, 12]]), w, h), w, h)).toEqual({
    x: 40,
    y: 10,
    width: 20,
    height: 10,
  });
  expect(
    changedBox(
      before,
      cellsOf(
        frame(w, h, [
          [0, 0],
          [639, 319],
        ]),
        w,
        h,
      ),
      w,
      h,
    ),
  ).toEqual({
    x: 0,
    y: 0,
    width: w,
    height: h,
  });
});

it("tells pixels that only swapped places apart", () => {
  const [w, h] = [64, 64];
  const a = cellsOf(frame(w, h, [[0, 0]]), w, h);
  const b = cellsOf(frame(w, h, [[1, 0]]), w, h);
  expect(changedBox(a, b, w, h)).toEqual({ x: 0, y: 0, width: 2, height: 2 });
});

it("covers frames of any size, smaller than the grid too", () => {
  for (const [w, h] of [
    [1, 1],
    [5, 3],
    [1081, 1921],
  ] as const) {
    const cells = cellsOf(frame(w, h), w, h);
    expect(cells.length).toBe(Math.min(MOTION_GRID, w) * Math.min(MOTION_GRID, h));
    const box = changedBox(cells, cellsOf(frame(w, h, [[w - 1, h - 1]]), w, h), w, h);
    expect(box && box.x + box.width).toBe(w);
    expect(box && box.y + box.height).toBe(h);
  }
});
