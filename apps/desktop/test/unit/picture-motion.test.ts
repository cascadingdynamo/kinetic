/** Which part of a drawn frame changed since the frame before: exact, as drawing is deterministic. */
import { expect, it } from "vitest";
import { changedBox } from "../../src/shared/picture-motion.js";

/** A `width` by `height` frame, black, with these pixels white. */
function frame(width: number, height: number, white: [number, number][] = []) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  for (const [x, y] of white) rgba.fill(255, 4 * (y * width + x), 4 * (y * width + x) + 3);
  return rgba;
}

it("finds one changed pixel, and gives the part of the frame that changed", () => {
  const [w, h] = [640, 320];
  const before = frame(w, h);
  expect(changedBox(before, frame(w, h), w, h)).toBeNull();
  const box = (...white: [number, number][]) => changedBox(before, frame(w, h, white), w, h);
  expect(box([45, 12])).toEqual({ x: 45, y: 12, width: 1, height: 1 });
  expect(box([300, 5], [45, 12])).toEqual({ x: 45, y: 5, width: 256, height: 8 });
  expect(box([0, 0], [639, 319])).toEqual({ x: 0, y: 0, width: w, height: h });
});

it("finds a change in one channel alone, however large the area", () => {
  const [w, h] = [320, 320];
  const filled = (rgba: number[]) =>
    new Uint8ClampedArray(w * h * 4).map((_, i) => rgba[i % 4] as number);
  const whole = { x: 0, y: 0, width: w, height: h };
  for (const channel of [0, 1, 2, 3])
    for (const [from, to] of [
      [0x0f, 0x67],
      [0, 0x80],
      [0x7f, 0xff],
      [0, 1],
    ] as const) {
      const of = (value: number) =>
        filled([0, 0, 0, 255].map((v, c) => (c === channel ? value : v)));
      expect(changedBox(of(from), of(to), w, h), `channel ${channel}: ${from} to ${to}`).toEqual(
        whole,
      );
    }
});

it("tells pixels that only swapped places apart", () => {
  const [a, b] = [frame(64, 64, [[0, 0]]), frame(64, 64, [[1, 0]])];
  expect(changedBox(a, b, 64, 64)).toEqual({ x: 0, y: 0, width: 2, height: 1 });
});
