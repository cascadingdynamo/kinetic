import { expect, it } from "vitest";
import {
  PRINT_BYTES,
  PRINT_CANVAS,
  printInto,
  unlikeFrames,
} from "../../src/shared/frame-prints.js";

/** `total` prints of a bar moving by its width each frame, over a grey ground. */
function moving(total: number, at = (i: number) => i) {
  const prints = new Uint8Array(total * PRINT_BYTES).fill(100);
  for (let i = 0; i < total; i++)
    for (let row = 0; row < 16; row++)
      prints.fill(
        250,
        i * PRINT_BYTES + row * 16 + (at(i) % 16),
        i * PRINT_BYTES + row * 16 + (at(i) % 16) + 1,
      );
  return prints;
}
/** Encoding noise: every value off by up to 1. */
const noisy = (p: Uint8Array) => p.map((v, k) => v + ((k * 7) % 3) - 1);

it("averages each block of the print canvas into one brightness", () => {
  const rgba = new Uint8ClampedArray(PRINT_CANVAS * PRINT_CANVAS * 4);
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 4; x++) rgba.set([255, 255, 255, 255], (y * PRINT_CANVAS + x) * 4);
  const out = new Uint8Array(PRINT_BYTES + 3);
  printInto(rgba, out, 3);
  expect(out[3]).toBe(255);
  expect(out[4]).toBe(0);
  expect(() => printInto(new Uint8ClampedArray(4), out, 0)).toThrow();
});

it("finds no frame unlike its own in a faithful, slightly noisy video", () => {
  const drawn = moving(12);
  expect(unlikeFrames(drawn, noisy(drawn), 12)).toEqual([]);
});

it("names a doubled frame and the frames a missing one shifts", () => {
  const drawn = moving(12);
  // frame 4 shows frame 3 again
  expect(unlikeFrames(drawn, noisy(moving(12, (i) => (i === 4 ? 3 : i))), 12)).toEqual([4]);
  // frame 6 was lost: from there each shows the next one, the last again
  const shifted = moving(12, (i) => (i < 6 ? i : Math.min(i + 1, 11)));
  expect(unlikeFrames(drawn, noisy(shifted), 12)).toEqual([6, 7, 8, 9, 10]);
});

it("doesn't count repeats of a still picture, and names a broken frame", () => {
  const still = moving(6, () => 2);
  expect(unlikeFrames(still, noisy(still), 6)).toEqual([]);
  const broken = noisy(still);
  broken.fill(0, 3 * PRINT_BYTES, 4 * PRINT_BYTES);
  expect(unlikeFrames(still, broken, 6)).toEqual([3]);
  expect(() => unlikeFrames(still, broken, 5)).toThrow();
});
