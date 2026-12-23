/**
 * What the check of a finished video's sound finds and lets pass. `coded` stands in for an encoder:
 * worse in each way than FFmpeg's and Apple's were with real files (docs/guide/rendering.md, "The
 * sound is read back"). Real encoders: integration/export-sound.test.ts.
 */
import { expect, it } from "vitest";
import { SoundPrinter, unlikeMoments } from "../../src/shared/sound-prints.js";

type Sides = [Float32Array, Float32Array];
const RATE = 48_000;
const LENGTH = 4 * RATE - 317;

const random = (seed = 1) => {
  let x = seed;
  return () => {
    x = (x * 48271) % 2147483647;
    return (2 * x) / 2147483647 - 1;
  };
};
const of = (f: (i: number) => number, length = LENGTH) =>
  Float32Array.from({ length }, (_, i) => f(i));
const both = (f: (i: number) => number): Sides => [of(f), of(f)];
const noise = (level: number, seed: number) => {
  const next = random(seed);
  return of(() => level * next());
};
/** Words, more or less: tones of changing height with pauses between them. */
const talk = (level: number, seed: number) => {
  const next = random(seed);
  const words = Array.from({ length: 40 }, () => [Math.max(0, next()), 100 + 60 * next()]);
  return of((i) => {
    const [loud, pitch] = words[Math.floor(i / 5000)] as [number, number];
    const edge = Math.min(1, (i % 5000) / 300, (5000 - (i % 5000)) / 300);
    return level * loud * edge * Math.sin((2 * Math.PI * pitch * i) / RATE);
  });
};
const click = (i: number) => (i < 24 ? 0.8 * Math.sin((Math.PI * i) / 24) : 0);

const SOUNDS: Record<string, Sides> = {
  clicks: [of((i) => click(i % 24_000)), of((i) => click((i + 9000) % 24_000))],
  "single samples": both((i) => (i % 7919 === 500 ? 0.9 : 0)),
  noise: [noise(0.5, 1), noise(0.5, 2)],
  "very quiet noise": [noise(0.0005, 1), noise(0.0005, 2)],
  "one side only": [talk(0.6, 3), of(() => 0)],
  "a loud side and a quiet one": [talk(0.01, 3), noise(0.9, 4)],
  "cut samples": both((i) => Math.max(-1, Math.min(1, 4 * Math.sin(i / 38)))),
  "noise that stops and starts": both(
    (
      (n) => (i: number) =>
        Math.floor(i / 4800) % 2 ? (n[i] as number) : 0
    )(noise(0.7, 5)),
  ),
  silence: both(() => 0),
};

/** With noise 26 dB under it, some of it for 30 ms after what is loud, and less above 10 kHz. */
function coded(sides: Sides, seed = 9): Sides {
  const next = random(seed);
  return sides.map((side) => {
    let [near, after] = [0, 0];
    const out = side.map((x) => {
      near = Math.max(Math.abs(x), near * 0.95);
      after = Math.max(Math.abs(x), after * 0.9985);
      return x + (0.05 * near + 0.003 * after) * next();
    });
    return out.map((x, i) => 0.9 * x + 0.05 * ((out[i - 1] ?? 0) + (out[i + 1] ?? 0)));
  }) as Sides;
}
const printed = ([left, right]: Sides, block = 1024) => {
  const print = new SoundPrinter(LENGTH);
  for (let at = 0; at < left.length; at += block)
    print.add(left.subarray(at, at + block), right.subarray(at, at + block));
  return print;
};
const compared = (mix: Uint8Array, file: Uint8Array) => [...unlikeMoments(mix, file)].flat();
const found = (mix: Sides, file: Sides) => compared(printed(mix).bytes, printed(file).bytes);
const later = (side: Float32Array, by: number) => of((i) => side[i - by] ?? 0);

it("is the same print whatever the blocks, 2 bytes for each millisecond", () => {
  const sides = SOUNDS["one side only"] as Sides;
  const { bytes, peak } = printed(sides);
  expect(bytes).toHaveLength(2 * Math.floor(LENGTH / 48));
  expect(printed(sides, 777).bytes).toEqual(bytes);
  expect([0.0009, 0.0011].map((x) => printed(both(() => x)).silent)).toEqual([true, false]);
  expect(peak).toBe(sides[0].reduce((most, x) => Math.max(most, Math.abs(x)), 0));
});

it.each(Object.keys(SOUNDS))("lets an encoder's losses pass: %s", (name) => {
  const mix = SOUNDS[name] as Sides;
  expect(found(mix, mix)).toEqual([]);
  expect(found(mix, coded(mix))).toEqual([]);
});

it("lets a tone go that is too high to hear: encoders cut it", () => {
  const high = both((i) => 0.5 * Math.sin((2 * Math.PI * 21_000 * i) / RATE));
  expect(found(high, SOUNDS.silence as Sides)).toEqual([]);
});

const HEARD = ["clicks", "noise", "one side only", "cut samples", "noise that stops and starts"];
it.each(HEARD)("finds a frame's shift, also at 60 fps: %s", (name) => {
  const mix = SOUNDS[name] as Sides;
  for (const by of [800, -800, 1600, -1600, RATE]) {
    const file = coded(mix).map((side) => later(side, by)) as Sides;
    expect(found(mix, file), `${by} samples`).not.toEqual([]);
  }
});

it("finds a packet's worth that is left out, from there on", () => {
  const mix: Sides = [talk(0.6, 3), noise(0.3, 4)];
  const file = coded(mix).map((side) => of((i) => side[i < 2 * RATE ? i : i + 1024] ?? 0)) as Sides;
  const moments = found(mix, file);
  expect(moments[0]).toBe(20);
  expect(moments).toHaveLength(19);
});

it("finds swapped sides, a missing second and half the level, and says where", () => {
  const mix: Sides = [talk(0.6, 3), noise(0.3, 4)];
  const [left, right] = coded(mix);
  expect(found(mix, [right, left]).length).toBeGreaterThan(30);
  const gone = [left, right].map((s) => of((i) => (i >= RATE && i < 2 * RATE ? 0 : (s[i] ?? 0))));
  expect(found(mix, gone as Sides)).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  for (const by of [0.5, 2]) {
    const file = [left, right.map((x) => by * x)] as Sides;
    expect(found(mix, file).length, `${by} times`).toBeGreaterThan(30);
  }
  // what it is too coarse for
  expect(found(mix, [left, right.map((x) => 0.75 * x)])).toEqual([]);
});

it("finds sound where there should be none, and one side that is gone", () => {
  const mix = SOUNDS["one side only"] as Sides;
  expect(found(mix, [mix[0], noise(0.1, 6)]).length).toBe(39);
  expect(found(mix, SOUNDS.silence as Sides).length).toBeGreaterThan(10);
});

it.each([1, 47, 48, 200, 4799, 4801])("takes a sound of %i samples", (length) => {
  const print = (level: number) => {
    const p = new SoundPrinter(length);
    p.add(
      of((i) => level * Math.sin(i / 20), length + 1000),
      of(() => 0, length + 1000),
    );
    return p.bytes;
  };
  expect(compared(print(0.5), print(0.5))).toEqual([]);
  expect(compared(print(0.5), print(0))).toEqual(length < 48 ? [] : [0]);
});
