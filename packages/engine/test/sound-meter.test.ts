import { describe, expect, it } from "vitest";
import {
  mixSound,
  resolveSound,
  SOUND_RATE,
  SoundMeter,
  sampleAtFrame,
  seededRandom,
} from "../src/index.js";

type Samples = Float32Array | Float64Array;
const wave = (n: number, at: (i: number) => number) =>
  Float64Array.from({ length: n }, (_, i) => at(i));
const level = (db: number) => 10 ** (db / 20);

/** The reading of a whole sound, fed in blocks whose sizes `size` gives. */
function measure(
  left: Samples,
  right = left,
  fps = 30,
  size: (block: number) => number = () => 48000,
) {
  const meter = new SoundMeter(fps);
  for (let at = 0, block = 0; at < left.length; block++) {
    const n = size(block);
    meter.add(left.subarray(at, at + n), right.subarray(at, at + n));
    at += n;
  }
  return meter.finish();
}

// The signals of EBU Tech 3341, table 1, made in code. The numbers were read in public source code
// that makes them too: https://github.com/twwalsh/loudness (crates/bs1770/tests/tech3341.rs), and
// for 15 to 18 also in https://github.com/andremichelle/openDAW/issues/427.
// Left out: 6 (five channels; the mix is stereo), 7 and 8 (recorded programmes, only to be had as
// files) and 9 to 14 (momentary and short-term loudness, which the meter doesn't give).
describe("EBU Tech 3341", () => {
  /** A 1 kHz tone in parts of [seconds, dBFS]. */
  function tone(parts: ReadonlyArray<readonly [number, number]>) {
    const pieces = parts.map(([seconds, db]) => {
      const amplitude = level(db);
      // whole periods in every part, so the tone runs on
      return wave(
        Math.round(seconds * SOUND_RATE),
        (i) => amplitude * Math.sin((Math.PI * i) / 24),
      );
    });
    const all = new Float64Array(pieces.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of pieces) {
      all.set(p, at);
      at += p.length;
    }
    return all;
  }
  it.each<[number, Array<[number, number]>, number]>([
    [1, [[20, -23]], -23],
    [2, [[20, -33]], -33],
    [
      3,
      [
        [10, -36],
        [60, -23],
        [10, -36],
      ],
      -23,
    ],
    [
      4,
      [
        [10, -72],
        [10, -36],
        [60, -23],
        [10, -36],
        [10, -72],
      ],
      -23,
    ],
    [
      5,
      [
        [20, -26],
        [20.1, -20],
        [20, -26],
      ],
      -23,
    ],
  ])("case %i: integrated loudness within 0.1 LU", (_case, parts, expected) => {
    const { loudness } = measure(tone(parts));
    expect(Math.abs((loudness as number) - expected)).toBeLessThanOrEqual(0.1);
  });

  const expectPeak = (samples: Float64Array, expected: number) => {
    const off = (measure(samples).truePeak?.level as number) - expected;
    expect(off).toBeLessThanOrEqual(0.2);
    expect(off).toBeGreaterThanOrEqual(-0.4);
  };
  const faded = (i: number, n: number, ramp: number) => Math.min(1, i / ramp, (n - i) / ramp);
  it.each([
    [15, 4, 0, 0.5, -6],
    [16, 4, 45, 0.5, -6],
    [17, 6, 60, 0.5, -6],
    [18, 8, 67.5, 0.5, -6],
    [19, 4, 45, 1.41, 3],
  ])(
    "case %i: true peak within +0.2 and -0.4 dB",
    (_case, period, degrees, amplitude, expected) => {
      const n = SOUND_RATE;
      const angle = (i: number) => 2 * Math.PI * (i / period + degrees / 360);
      expectPeak(
        wave(n, (i) => amplitude * faded(i, n, 480) * Math.sin(angle(i))),
        expected,
      );
    },
  );

  // One loud period between samples: made at four times the rate, filtered, then every fourth kept.
  const TIMES = 4;
  const made = () => {
    const n = SOUND_RATE * TIMES;
    const middle = n / 2;
    const quiet = (i: number) => 0.5 * Math.sin((2 * Math.PI * i) / (6 * TIMES));
    const burst = 4 * TIMES;
    const x = wave(n, (i) => {
      if (i >= middle && i < middle + burst) return Math.sin((2 * Math.PI * (i - middle)) / burst);
      // the quiet tone stops at zero and goes on from there
      return faded(i, n, 480 * TIMES) * quiet(i < middle ? i - middle : i - middle - burst);
    });
    const half = 127;
    const taps = wave(2 * half + 1, (i) => {
      const at = (Math.PI * (i - half)) / TIMES;
      const turn = (Math.PI * (i - half)) / (half + 1);
      const window = 0.42 + 0.5 * Math.cos(turn) + 0.08 * Math.cos(2 * turn);
      return ((at === 0 ? 1 : Math.sin(at) / at) * window) / TIMES;
    });
    return (offset: number) =>
      wave(SOUND_RATE, (i) =>
        taps.reduce((sum, tap, k) => sum + tap * (x[i * TIMES + offset + k - half] ?? 0), 0),
      );
  };
  it.each([
    [20, 0],
    [21, 1],
    [22, 2],
    [23, 3],
  ])("case %i: a peak between samples, offset %i", (_case, offset) => {
    expectPeak(made()(offset), 0);
  });
});

/** Something like music: tones, noise and changes in level, different on each side. */
const music = (seconds: number, side: string) =>
  wave(Math.round(seconds * SOUND_RATE), (i) => {
    const t = i / SOUND_RATE;
    const tones = Math.sin(2 * Math.PI * 97 * t) + 0.6 * Math.sin(2 * Math.PI * 2311 * t + 1);
    return (0.2 + 0.5 * Math.sin(1.7 * t) ** 2) * (tones + seededRandom(side, i) - 0.5);
  });

describe("SoundMeter against a slow direct calculation", () => {
  it("gives the same loudness", () => {
    // the two filters worked out from their analog design instead of BS.1770's printed numbers
    // (the design's values: https://github.com/jiixyj/libebur128, ebur128_init_filter)
    const filter = (x: Float64Array, hz: number, q: number, top: (k: number) => number[]) => {
      const k = Math.tan((Math.PI * hz) / SOUND_RATE);
      const a0 = 1 + k / q + k * k;
      const [b0, b1, b2] = top(k) as [number, number, number];
      const a1 = (2 * (k * k - 1)) / a0;
      const a2 = (1 - k / q + k * k) / a0;
      const y = new Float64Array(x.length);
      const at = (s: Float64Array, i: number) => s[i] ?? 0;
      for (let i = 0; i < x.length; i++)
        y[i] =
          b0 * at(x, i) +
          b1 * at(x, i - 1) +
          b2 * at(x, i - 2) -
          a1 * at(y, i - 1) -
          a2 * at(y, i - 2);
      return y;
    };
    const weighted = (x: Float64Array) => {
      const q = 0.7071752369554196;
      const shelf = filter(x, 1681.974450955533, q, (k) => {
        const high = 10 ** (3.999843853973347 / 20);
        const mid = high ** 0.4996667741545416;
        const a0 = 1 + k / q + k * k;
        return [
          (high + (mid * k) / q + k * k) / a0,
          (2 * (k * k - high)) / a0,
          (high - (mid * k) / q + k * k) / a0,
        ];
      });
      return filter(shelf, 38.13547087602444, 0.5003270373238773, () => [1, -2, 1]);
    };
    // loud, then too quiet for the second gate, then for the first
    const shape = (i: number) => (i < 6 * SOUND_RATE ? 1 : i < 9 * SOUND_RATE ? 0.03 : 1e-5);
    const sides = ["l", "r"].map((s) => music(12.34, s).map((x, i) => x * shape(i)));
    const [l, r] = sides.map(weighted) as [Float64Array, Float64Array];
    const blocks: number[] = [];
    for (let at = 0; at + 19200 <= l.length; at += 4800) {
      let sum = 0;
      for (let i = at; i < at + 19200; i++) sum += (l[i] as number) ** 2 + (r[i] as number) ** 2;
      blocks.push(sum / 19200);
    }
    const lufs = (energy: number) => -0.691 + 10 * Math.log10(energy);
    const mean = (all: number[]) => all.reduce((a, b) => a + b, 0) / all.length;
    const heard = blocks.filter((e) => lufs(e) > -70);
    const counted = heard.filter((e) => lufs(e) > lufs(mean(heard)) - 10);
    expect(counted.length).toBeLessThan(heard.length);
    expect(heard.length).toBeLessThan(blocks.length);
    const { loudness } = measure(sides[0] as Float64Array, sides[1]);
    expect(loudness).toBeCloseTo(lufs(mean(counted)), 6);
  });

  it("finds the same true peak in the same frame", () => {
    for (const seed of ["a", "b", "c", "d", "e", "f"]) {
      // a sum of tones is known between the samples too
      const tones = Array.from({ length: 6 }, (_, i) => ({
        turn: (2 * Math.PI * (100 + 9900 * seededRandom(seed, i))) / SOUND_RATE,
        phase: 7 * seededRandom(seed, i + 10),
      }));
      const n = 9600;
      const at = (i: number) =>
        Math.sin((Math.PI * i) / n) ** 2 *
        tones.reduce((sum, t) => sum + 0.3 * Math.sin(t.turn * i + t.phase), 0);
      let peak = 0;
      let where = 0;
      for (let i = 0; i < n * 64; i++) {
        const x = Math.abs(at(i / 64));
        if (x > peak) [peak, where] = [x, i / 64];
      }
      const got = measure(wave(n, at), new Float64Array(n), 240).truePeak;
      // a tone of 10 kHz can lie 0.12 dB higher between two of the meter's points
      expect(got?.level).toBeGreaterThan(20 * Math.log10(peak) - 0.12);
      expect(got?.level).toBeLessThan(20 * Math.log10(peak) + 0.01);
      expect(got?.frame).toBe(Math.floor(where / 200));
    }
  });
});

describe("SoundMeter: the same however it is fed", () => {
  it("gives the same reading to the last digit for every block size", () => {
    const [l, r] = ["l", "r"].map((side) => {
      const x = music(3.21, side);
      x.fill(0, 60_000, 100_000);
      return x;
    }) as [Float64Array, Float64Array];
    const whole = measure(l, r, 24, () => l.length);
    expect(whole.silent).toHaveLength(1);
    expect(whole.clipped.length).toBeGreaterThan(1);
    const sizes: Array<(block: number) => number> = [
      ...[1, 7, 777, 4799, 4800, 4801, 48000].map((n) => () => n),
      (block) => Math.floor(9000 * seededRandom("size", block)),
    ];
    for (const size of sizes) expect(measure(l, r, 24, size)).toStrictEqual(whole);
  });
  it("refuses sides of different length, and more sound after the end", () => {
    const meter = new SoundMeter(30);
    expect(() => meter.add(new Float32Array(2), new Float32Array(1))).toThrow(RangeError);
    meter.finish();
    expect(() => meter.add(new Float32Array(1), new Float32Array(1))).toThrow(/finished/);
    expect(() => meter.finish()).toThrow(/finished/);
  });
});

describe("SoundMeter: frames", () => {
  it.each([1, 7, 24, 30, 60, 240])("names the clipped frames at %i fps", (fps) => {
    const x = new Float64Array(sampleAtFrame(4 * fps, fps));
    const [a, b] = [fps, 3 * fps];
    x[sampleAtFrame(a, fps)] = 1.5; // a frame's first sample
    x[sampleAtFrame(b + 1, fps) - 1] = -1.5; // a frame's last one
    const reading = measure(x, new Float64Array(x.length), fps);
    expect(reading.clipped).toEqual([
      { start: a, end: a + 1 },
      { start: b, end: b + 1 },
    ]);
    expect(reading.truePeak?.frame).toBe(a);
  });
  it("joins clipped frames that touch, from either side", () => {
    const [l, r] = [new Float64Array(16000), new Float64Array(16000)];
    l[1600] = 2;
    r[3300] = 2;
    r[6400] = -2;
    expect(measure(l, r).clipped).toEqual([
      { start: 1, end: 3 },
      { start: 4, end: 5 },
    ]);
  });
  it("doesn't count exactly full level as clipped", () => {
    expect(measure(new Float64Array(4800).fill(-1)).clipped).toEqual([]);
  });
  it("names the frames that are silent throughout", () => {
    const x = new Float64Array(SOUND_RATE * 4).fill(0.1);
    x.fill(0, 1601, 1601 + 24000); // half a second, from just inside frame 1
    x.fill(0, 48000, 48000 + 23999); // a sample too short
    x.fill(level(-60.1), 96000); // too quiet to hear, until the end
    expect(measure(x).silent).toEqual([
      { start: 2, end: 16 },
      { start: 60, end: 120 },
    ]);
    // sound on one side is sound
    expect(measure(x, new Float64Array(x.length).fill(0.1)).silent).toEqual([]);
  });
});

describe("SoundMeter: sounds without a number", () => {
  it("has no level for digital silence, and none that JSON can't hold", () => {
    const reading = measure(new Float32Array(SOUND_RATE * 2));
    expect(reading).toEqual({
      loudness: null,
      truePeak: null,
      silent: [{ start: 0, end: 60 }],
      clipped: [],
    });
    expect(JSON.parse(JSON.stringify(reading))).toEqual(reading);
    expect(measure(new Float32Array(0))).toEqual({ ...reading, silent: [] });
  });
  it("has a loudness from 0.4 seconds on, and a true peak from the first sample", () => {
    const x = wave(19200, (i) => 0.5 * Math.sin(i / 8));
    expect(measure(x).loudness).not.toBeNull();
    const short = measure(x.subarray(0, 19199));
    expect(short.loudness).toBeNull();
    expect(short.truePeak?.level).toBeCloseTo(-6.02, 1);
    expect(measure(Float64Array.of(0.5)).truePeak).toEqual({
      level: 20 * Math.log10(0.5),
      frame: 0,
    });
  });
  it("has no loudness for a sound below -70 LUFS throughout", () => {
    const reading = measure(wave(SOUND_RATE, (i) => 1e-4 * Math.sin(i / 8)));
    expect(reading.loudness).toBeNull();
    expect(reading.truePeak?.level).toBeCloseTo(-80, 1);
  });
  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1e200])(
    "takes a broken sample (%s) as silence, as the mix does",
    (bad) => {
      const clean = music(1, "l");
      clean[5000] = 0;
      const broken = clean.slice();
      broken[5000] = bad;
      expect(measure(broken)).toStrictEqual(measure(clean));
    },
  );
});

describe("SoundMeter on the mix", () => {
  const mix = (volume: number, channels: number) => {
    const x = Float32Array.from(music(2, "l"));
    const clip = { id: "c", asset: "s", from: 6, duration: 30, volume };
    const project = {
      settings: { fps: 24, durationFrames: 48 },
      tracks: [{ kind: "audio", clips: [clip] }],
    };
    const items = resolveSound(project);
    const read = (from: number, to: number) =>
      Array.from({ length: channels }, () => x.slice(from, to));
    return mixSound(items, new Map([["s", { rate: SOUND_RATE, read }]]), 0, SOUND_RATE * 2);
  };
  const readingOf = (m: ReturnType<typeof mix>) => measure(m.uncut.left, m.uncut.right, 24);

  it("sees what the mix cuts off: the same samples, cut or not", () => {
    const loud = mix(2, 2);
    expect(loud.cut).toBeGreaterThan(0);
    const cutFrames = new Set<number>();
    for (const side of ["left", "right"] as const)
      loud.uncut[side].forEach((x, i) => {
        const single = Math.fround(x);
        const cut = Math.abs(single) > 1;
        if (cut) cutFrames.add(Math.floor(i / 2000));
        const expected = cut ? Math.sign(x) : single;
        if (!Object.is(loud[side][i], expected)) expect.fail(`${side} ${i} differs`);
      });
    const { clipped, truePeak } = readingOf(loud);
    const named = clipped.flatMap(({ start, end }) =>
      Array.from({ length: end - start }, (_, i) => start + i),
    );
    expect(named).toEqual([...cutFrames].sort((a, b) => a - b));
    expect(truePeak?.level).toBeGreaterThan(0);
  });
  it("measures a mono sound as it is heard, on both sides", () => {
    expect(readingOf(mix(1, 1))).toStrictEqual(readingOf(mix(1, 2)));
  });
});
