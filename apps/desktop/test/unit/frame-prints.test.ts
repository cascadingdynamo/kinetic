import { expect, it } from "vitest";
import {
  meanDrift,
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
/** Prints of even frames, one brightness each. */
function levels(values: number[]) {
  const prints = new Uint8Array(values.length * PRINT_BYTES);
  values.forEach((v, i) => {
    prints.fill(Math.max(0, Math.min(255, Math.round(v))), i * PRINT_BYTES, (i + 1) * PRINT_BYTES);
  });
  return prints;
}
/** Rounding noise: a third of the values one level lighter, others on every frame. */
const noisy = (p: Uint8Array) =>
  p.map((v, k) =>
    Math.min(255, v + ((k * 7 + Math.floor(k / PRINT_BYTES) * 13) % 3 === 0 ? 1 : 0)),
  );
const range = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => f(i));
/** A fade from black in `step` levels a frame. */
const fade = (n: number, step: number, from = 10) => range(n, (i) => from + step * i);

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

it.each([1, 3, 6].flatMap((step) => [0, 3, 6, -4, 2 * step].map((lag) => ({ step, lag }))))(
  "accepts a fade of $step levels a frame whose decoded frames are $lag levels off",
  ({ step, lag }) => {
    const values = fade(40, step);
    const decoded = noisy(levels(values.map((v) => v - lag)));
    expect(unlikeFrames(levels(values), decoded, 40)).toEqual([]);
  },
);

it("accepts holds, cuts, still frames and a black intro", () => {
  const fadeHoldFade = [...fade(15, 6), ...range(10, () => 94), ...fade(15, -6, 94)];
  const drawn = levels(fadeHoldFade);
  expect(unlikeFrames(drawn, noisy(levels(fadeHoldFade.map((v) => v - 3))), 40)).toEqual([]);
  const cut = new Uint8Array([...moving(10, () => 2), ...moving(10, () => 11)]);
  expect(unlikeFrames(cut, noisy(cut.map((v) => v - 2)), 20)).toEqual([]);
  const still = moving(6, () => 2);
  expect(unlikeFrames(still, noisy(still), 6)).toEqual([]);
  const intro = [...range(12, () => 0), ...fade(20, 4)];
  expect(unlikeFrames(levels(intro), noisy(levels(intro.map((v) => v + 2))), 32)).toEqual([]);
});

it.each([3, 6])("names a doubled frame inside a fade of %i levels a frame", (step) => {
  const values = fade(30, step);
  const shown = values.map((v, i) => (i === 12 ? (values[11] ?? 0) : v) - 3);
  expect(unlikeFrames(levels(values), noisy(levels(shown)), 30)).toEqual([12]);
});

it("names a dropped frame inside a fade, and the last one it doubles", () => {
  const values = fade(30, 4);
  // frame 12 was lost: from there each shows the next one, the last again
  const shown = values.map((_, i) => (values[i < 12 ? i : Math.min(i + 1, 29)] ?? 0) - 3);
  expect(unlikeFrames(levels(values), noisy(levels(shown)), 30)).toEqual([12, 29]);
});

it("names a doubled frame in moving pictures", () => {
  const drawn = moving(12);
  expect(unlikeFrames(drawn, noisy(moving(12, (i) => (i === 4 ? 3 : i))), 12)).toEqual([4]);
});

it("tells how much lighter the decoded frames are on average", () => {
  expect(meanDrift(levels([10, 20]), levels([7, 17]))).toBe(-3);
});

it("names a broken frame, also the first and the last", () => {
  const still = moving(6, () => 2);
  for (const at of [0, 3, 5]) {
    const broken = noisy(still);
    broken.fill(0, at * PRINT_BYTES, (at + 1) * PRINT_BYTES);
    expect(unlikeFrames(still, broken, 6)).toEqual([at]);
  }
  expect(() => unlikeFrames(still, still, 5)).toThrow();
});
