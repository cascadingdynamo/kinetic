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

it("names a dropped frame inside a fade, not the last one shown twice to catch up", () => {
  const values = fade(30, 4);
  // frame 12 was lost: from there each shows the next one, the last again
  const shown = values.map((_, i) => (values[i < 12 ? i : Math.min(i + 1, 29)] ?? 0) - 3);
  expect(unlikeFrames(levels(values), noisy(levels(shown)), 30)).toEqual([12]);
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

/** Seeded noise, the same on every run. */
function gaussian(seed = 1) {
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  return () => Math.sqrt(-2 * Math.log(next() || 1e-9)) * Math.cos(2 * Math.PI * next());
}
/** `drawn` as decoded: frame i shows drawn frame `from(i)` (or black), with noise of `sigma`
    levels that stays put while the drawn picture does (unless `fresh`). */
function decode(
  drawn: Uint8Array,
  total: number,
  sigma: number,
  from = (i: number): number | null => i,
  fresh = false,
) {
  const noise = gaussian();
  const out = new Uint8Array(total * PRINT_BYTES);
  let held: number[] = [];
  for (let i = 0; i < total; i++) {
    const still =
      i > 0 &&
      drawn
        .subarray(i * PRINT_BYTES, (i + 1) * PRINT_BYTES)
        .every((v, k) => v === drawn[(i - 1) * PRINT_BYTES + k]);
    if (!still || fresh) held = range(PRINT_BYTES, () => noise() * sigma);
    const f = from(i);
    for (let k = 0; k < PRINT_BYTES; k++)
      out[i * PRINT_BYTES + k] = Math.max(
        0,
        Math.min(
          255,
          Math.round((f === null ? 0 : (drawn[f * PRINT_BYTES + k] ?? 0)) + (held[k] ?? 0)),
        ),
      );
  }
  return out;
}
/** A texture under a flat value, so that frames of one brightness still differ inside. */
const texture = range(PRINT_BYTES, (k) => ((k * 37) % 61) * 0.3);
const textured = (values: number[]) => {
  const prints = new Uint8Array(values.length * PRINT_BYTES);
  values.forEach((v, i) => {
    for (let k = 0; k < PRINT_BYTES; k++)
      prints[i * PRINT_BYTES + k] = Math.round(v + (texture[k] ?? 0));
  });
  return prints;
};

it.each([5, 30, 50])("names a frame dropped at %i in moving pictures", (at) => {
  const drawn = moving(60);
  const shown = decode(drawn, 60, 0.9, (i) => (i < at ? i : Math.min(i + 1, 59)));
  expect(unlikeFrames(drawn, shown, 60)).toEqual([at]);
});

it.each([1, 2])("accepts a fade of %i levels a frame after 500 held frames", (step) => {
  const values = range(600, (i) => 30 + step * Math.min(Math.max(i - 500, 0), 60 / step));
  const drawn = textured(values);
  expect(unlikeFrames(drawn, decode(drawn, 600, 0.9), 600)).toEqual([]);
  expect(unlikeFrames(drawn, decode(drawn, 600, 1.2), 600)).toEqual([]);
});

it("names a held frame doubled, dropped or broken inside a fade after 500 held frames", () => {
  const values = range(600, (i) => 30 + 2 * Math.min(Math.max(i - 500, 0), 40));
  const drawn = textured(values);
  const faults = [
    (i: number) => (i === 520 ? 519 : i),
    (i: number) => (i < 520 ? i : Math.min(i + 1, 599)),
    (i: number) => (i === 520 ? null : i),
  ];
  for (const fault of faults)
    expect(unlikeFrames(drawn, decode(drawn, 600, 0.3, fault), 600)).toEqual([520]);
});

it.each(["doubled", "dropped", "broken"])("names a flash %s", (fault) => {
  const drawn = textured(range(30, (i) => (i === 15 ? 220 : 40)));
  const from = (i: number) =>
    i !== 15 ? i : fault === "doubled" ? 14 : fault === "dropped" ? 16 : null;
  expect(unlikeFrames(drawn, decode(drawn, 30, 0.9, from), 30)).toEqual([15]);
});

it("finds nothing in 1200 faithful frames of moving pictures", () => {
  const drawn = moving(1200);
  expect(unlikeFrames(drawn, decode(drawn, 1200, 0.9), 1200)).toEqual([]);
});

it("accepts keyframe pulsing: a frame 1.5 levels lighter all over every 30 frames, in holds and a cut", () => {
  const drawn = textured(range(60, (i) => (i < 30 ? 60 : 140)));
  const clean = decode(drawn, 60, 0.3, undefined, true);
  const pulsing = clean.map((v, k) => {
    const i = Math.floor(k / PRINT_BYTES);
    return i % 30 === 15 ? Math.min(255, v + ((k % 2) + 1)) : v;
  });
  expect(unlikeFrames(drawn, pulsing, 60)).toEqual([]);
});

it("accepts an encoder settling by a level a frame after a fade", () => {
  // one seeded stream for the texture, then the noise, as in the review that found it
  let seed = 1;
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const noise = () => Math.sqrt(-2 * Math.log(next() || 1e-9)) * Math.cos(2 * Math.PI * next());
  const grains = range(PRINT_BYTES, () => next() * 18);
  const level = (i: number) => (i < 10 ? 20 : i >= 40 ? 110 : 20 + 3 * (i - 10));
  // 4 levels dark through the fade, then a level lighter each frame until right
  const lag = (i: number) => (i < 10 ? 0 : i < 40 ? 4 : Math.max(0, 43 - i));
  const drawn = new Uint8Array(60 * PRINT_BYTES);
  const shown = new Uint8Array(60 * PRINT_BYTES);
  for (let i = 0; i < 60; i++)
    for (let k = 0; k < PRINT_BYTES; k++) {
      const v = Math.round(level(i) + (grains[k] ?? 0));
      drawn[i * PRINT_BYTES + k] = v;
      shown[i * PRINT_BYTES + k] = Math.max(0, Math.round(v - lag(i) + 0.3 * noise()));
    }
  expect(unlikeFrames(drawn, shown, 60)).toEqual([]);
});
