import { readFileSync, writeFileSync } from "node:fs";
import { env } from "node:process";
import { describe, expect, it } from "vitest";
import {
  mixSound,
  type ResolvableAudioClip,
  resolveSound,
  SOUND_RATE,
  type SoundReader,
  sampleAtFrame,
  seededRandom,
  soundNeeds,
} from "../src/index.js";
import { kernelFor } from "../src/sound/resample.js";

type Channels = readonly Float32Array[];

/** A reader over a whole decoded sound that also keeps what was asked of it. */
function sound(rate: number, channels: Channels) {
  const asked: Array<[number, number]> = [];
  const reader: SoundReader = {
    rate,
    read(from, to) {
      asked.push([from, to]);
      return channels.map((c) => c.slice(from, to));
    },
  };
  return { ...reader, asked };
}
const wave = (n: number, at: (i: number) => number) =>
  Float32Array.from({ length: n }, (_, i) => at(i));
const noise = (n: number, seed: string) => wave(n, (i) => seededRandom(seed, i) - 0.5);
const flat = (n: number, value: number) => wave(n, () => value);

type Clip = Partial<ResolvableAudioClip>;
/** A project of audio tracks; clips get an id and the sound "s" unless they name one. */
function project(fps: number, tracks: Clip[][], durationFrames: number | "fit" = "fit") {
  return {
    settings: { fps, durationFrames },
    tracks: tracks.map((clips, t) => ({
      kind: "audio",
      clips: clips.map((c, i) => ({ id: `c${t}_${i}`, asset: "s", from: 0, duration: 1, ...c })),
    })),
  };
}
const one = (fps: number, clip: Clip) => resolveSound(project(fps, [[clip]]));
const only = (reader: SoundReader) => new Map([["s", reader]]);

/** Mixes [start, start + length) in blocks whose sizes `size` gives. */
function inBlocks(
  items: ReturnType<typeof resolveSound>,
  readers: ReadonlyMap<string, SoundReader>,
  start: number,
  length: number,
  size: (block: number) => number,
) {
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  let cut = 0;
  for (let at = 0, block = 0; at < length; block++) {
    const n = Math.min(size(block), length - at);
    const mixed = mixSound(items, readers, start + at, n);
    left.set(mixed.left, at);
    right.set(mixed.right, at);
    cut += mixed.cut;
    at += n;
  }
  return { left, right, cut };
}
/** Equality to the bit; toEqual on long arrays is slow. */
function same(a: Float32Array, b: Float32Array): boolean {
  return a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
}
const sameMix = (a: { left: Float32Array; right: Float32Array }, b: typeof a) =>
  same(a.left, b.left) && same(a.right, b.right);

describe("sampleAtFrame", () => {
  it("is within half a sample at every frame rate, however long the project", () => {
    for (let fps = 1; fps <= 240; fps++)
      for (const f of [0, 1, 2, fps * 60 + 1, fps * 3600 - 1, fps * 3600 * 24 + 7]) {
        const at = sampleAtFrame(f, fps);
        expect(Number.isInteger(at)).toBe(true);
        // whole-number arithmetic: |at - f * 48000 / fps| <= 1/2
        expect(Math.abs(2 * (at * fps - f * SOUND_RATE))).toBeLessThanOrEqual(fps);
      }
  });
  it("puts whole seconds on whole seconds", () => {
    for (let fps = 1; fps <= 240; fps++)
      expect(sampleAtFrame(fps * 1800, fps)).toBe(1800 * SOUND_RATE);
  });
});

describe("resolveSound", () => {
  it("lists the audible clips in samples, in track order", () => {
    const items = resolveSound(
      project(7, [
        [{ from: 3, duration: 4, offset: 2, volume: 0.5 }],
        [{ from: 0, duration: 7, asset: "t" }],
      ]),
    );
    expect(items).toEqual([
      { clipId: "c0_0", asset: "s", start: 20571, end: 48000, contentStart: 6857, volume: 0.5 },
      { clipId: "c1_0", asset: "t", start: 0, end: 48000, contentStart: 0, volume: 1 },
    ]);
  });
  it("leaves out muted tracks, disabled clips and clips at volume 0", () => {
    const p = project(30, [[{ enabled: false }, { volume: 0 }, {}], [{}]]);
    const tracks = [p.tracks[0], { ...p.tracks[1], muted: true }] as typeof p.tracks;
    expect(resolveSound({ ...p, tracks }).map((i) => i.clipId)).toEqual(["c0_2"]);
  });
  it("takes a Preview's solo copy as it is: only the soloed track is left unmuted", () => {
    const p = project(30, [[{}], [{}], [{}]]);
    const solo = { ...p, tracks: p.tracks.map((t, i) => (i === 1 ? t : { ...t, muted: true })) };
    expect(resolveSound(solo).map((i) => i.clipId)).toEqual(["c1_0"]);
    expect(resolveSound(p)).toHaveLength(3);
  });
  it("ends every sound with the project", () => {
    const clips = [
      { from: 0, duration: 90 },
      { from: 60, duration: 5 },
      { from: 59, duration: 9 },
    ];
    const items = resolveSound(project(30, [clips], 60));
    expect(items.map((i) => [i.clipId, i.end])).toEqual([
      ["c0_0", 96000],
      ["c0_2", 96000],
    ]);
  });
  it("gives neighbours one shared boundary at every frame rate", () => {
    for (let fps = 1; fps <= 240; fps++) {
      const clips = Array.from({ length: 20 }, (_, i) => ({ from: i * 3 + 100_000, duration: 3 }));
      const items = resolveSound(project(fps, [clips]));
      for (let i = 1; i < items.length; i++) expect(items[i]?.start).toBe(items[i - 1]?.end);
    }
  });
});

describe("mixSound: where a sound lands", () => {
  it("passes a 48 kHz sound at volume 1 through untouched", () => {
    const [l, r] = [noise(SOUND_RATE, "l"), noise(SOUND_RATE, "r")];
    const mixed = mixSound(one(30, { duration: 30 }), only(sound(48000, [l, r])), 0, SOUND_RATE);
    expect(sameMix(mixed, { left: l, right: r })).toBe(true);
    expect(mixed.cut).toBe(0);
  });
  it("starts, trims and ends on the exact sample", () => {
    const s = noise(SOUND_RATE * 2, "s");
    for (const fps of [7, 24, 30, 144]) {
      const items = one(fps, { from: 3, duration: 5, offset: 2 });
      const { left } = mixSound(items, only(sound(48000, [s])), 0, SOUND_RATE * 2);
      const [start, end] = [sampleAtFrame(3, fps), sampleAtFrame(8, fps)];
      const expected = new Float32Array(SOUND_RATE * 2);
      expected.set(s.subarray(start - sampleAtFrame(1, fps), end - sampleAtFrame(1, fps)), start);
      expect(same(left, expected)).toBe(true);
    }
  });
  it("neither overlaps nor leaves a gap between neighbours", () => {
    for (const fps of [7, 11, 24, 29, 59, 144, 239]) {
      const clips = Array.from({ length: 6 }, (_, i) => ({ from: i, duration: 1 }));
      const length = sampleAtFrame(6, fps);
      const readers = only(sound(48000, [flat(SOUND_RATE, 0.75)]));
      const { left } = mixSound(resolveSound(project(fps, [clips])), readers, 0, length);
      expect(same(left, flat(length, 0.75))).toBe(true);
    }
  });
  it("is silent after the end of a sound, and where nothing plays", () => {
    const readers = only(sound(48000, [flat(1000, 0.5)]));
    const { left } = mixSound(one(30, { from: 1, duration: 9 }), readers, 0, 20000);
    expect(
      same(
        left,
        wave(20000, (i) => (i >= 1600 && i < 2600 ? 0.5 : 0)),
      ),
    ).toBe(true);
    // the offset alone is past the end
    const past = mixSound(one(30, { duration: 9, offset: 3 }), readers, 0, 5000);
    expect(same(past.left, new Float32Array(5000))).toBe(true);
    expect(sameMix(mixSound([], readers, 0, 5), mixSound([], new Map(), 0, 5))).toBe(true);
  });
  it("is silent where a reader has nothing or there is none, and keeps the rest", () => {
    const items = resolveSound(
      project(30, [[{ duration: 30 }], [{ duration: 30, asset: "late" }], [{ asset: "none" }]]),
    );
    const s = sound(48000, [flat(SOUND_RATE, 0.25)]);
    const readers = new Map<string, SoundReader>([
      ["s", s],
      ["late", { rate: 44100, read: () => null }],
    ]);
    expect(same(mixSound(items, readers, 0, 100).left, flat(100, 0.25))).toBe(true);
  });
});

describe("mixSound: the same everywhere", () => {
  const RATES = [8000, 22050, 44100, 48000, 96000];
  const readers = new Map(
    RATES.map((rate, i) => [
      `${rate}`,
      sound(rate, [noise(rate * 3, `l${i}`), noise(rate * 3, `r${i}`)]),
    ]),
  );
  /** A random project of `seed`, some clips with overlaps, trims and sounds that end early. */
  function randomProject(seed: string) {
    let n = 0;
    const int = (lo: number, hi: number) =>
      lo + Math.floor(seededRandom(seed, n++) * (hi - lo + 1));
    const fps = [1, 7, 11, 23, 24, 25, 29, 30, 59, 60, 144, 240][int(0, 11)] as number;
    const clip = (): Clip => ({
      asset: `${RATES[int(0, RATES.length - 1)]}`,
      from: int(0, fps),
      duration: int(2, 2 * fps + 1),
      offset: int(0, fps),
      volume: int(1, 8) / 8,
    });
    const tracks = [[clip(), clip()], [clip()], [clip()]];
    return { fps, tracks, int };
  }
  const SEEDS = Array.from({ length: 12 }, (_, i) => `project ${i}`);
  const LENGTH = SOUND_RATE;

  it.each(SEEDS)("doesn't depend on the size of the blocks (%s)", (seed) => {
    const { fps, tracks, int } = randomProject(seed);
    const items = resolveSound(project(fps, tracks));
    const whole = mixSound(items, readers, 0, LENGTH);
    expect(whole.left.some((x) => x !== 0)).toBe(true);
    for (const size of [() => 997, () => 4800, () => int(1, 9000)]) {
      const parts = inBlocks(items, readers, 0, LENGTH, size);
      expect(sameMix(parts, whole)).toBe(true);
      expect(parts.cut).toBe(whole.cut);
    }
  });
  it.each(SEEDS)("started anywhere, equals the same stretch from frame 0 (%s)", (seed) => {
    const { fps, tracks, int } = randomProject(seed);
    const items = resolveSound(project(fps, tracks));
    const whole = mixSound(items, readers, 0, LENGTH);
    for (let i = 0; i < 6; i++) {
      // a seek lands on a frame; a block may start on any sample
      const start = i < 3 ? sampleAtFrame(int(0, Math.floor(fps / 2)), fps) : int(0, LENGTH - 1);
      const n = Math.min(4800, LENGTH - start);
      const sought = mixSound(items, readers, start, n);
      expect(same(sought.left, whole.left.subarray(start, start + n))).toBe(true);
      expect(same(sought.right, whole.right.subarray(start, start + n))).toBe(true);
    }
  });
  it.each(SEEDS)("doesn't change when clips are split (%s)", (seed) => {
    const { fps, tracks, int } = randomProject(seed);
    const split = tracks.map((clips) =>
      clips.flatMap((c) => {
        const { from = 0, offset = 0, duration = 1 } = c;
        const k = int(1, duration - 1);
        const right = { ...c, from: from + k, offset: offset + k, duration: duration - k };
        return [{ ...c, duration: k }, right];
      }),
    );
    const before = mixSound(resolveSound(project(fps, tracks)), readers, 0, LENGTH);
    const after = mixSound(resolveSound(project(fps, split)), readers, 0, LENGTH);
    expect(sameMix(after, before)).toBe(true);
  });
  it("loops without drift, and nothing past the loop's end is heard", () => {
    const [lo, frames] = [3, 10];
    let longer = 0;
    let shorter = 0;
    for (const fps of [7, 11, 13, 24, 29, 59, 144]) {
      const loopStart = sampleAtFrame(lo, fps);
      const loopEnd = sampleAtFrame(lo + frames, fps);
      const items = resolveSound(
        project(fps, [
          [
            { duration: lo + frames, asset: "44100", volume: 0.5 },
            { from: lo + frames, duration: 5, asset: "beyond" },
          ],
        ]),
      );
      const all = new Map([...readers, ["beyond", sound(48000, [flat(SOUND_RATE * 5, 0.9)])]]);
      const once = mixSound(items, all, loopStart, loopEnd - loopStart);
      // what lies one sample further on, and must stay out of the loop
      expect(mixSound(items, all, loopEnd, 1).left[0]).toBeCloseTo(0.9);
      for (const round of [...Array(200).keys(), 999, 1000, 99_999]) {
        const from = sampleAtFrame(lo + round * frames, fps);
        // never more than half a sample from the exact time, after any number of rounds
        const exact = ((lo + round * frames) * SOUND_RATE) / fps;
        expect(Math.abs(from - exact)).toBeLessThanOrEqual(0.5);
        const length = sampleAtFrame(lo + (round + 1) * frames, fps) - from;
        const over = length - once.left.length;
        expect(Math.abs(over)).toBeLessThanOrEqual(1);
        if (over > 0) longer++;
        if (over < 0) shorter++;
        if (round >= 20 && round < 999) continue; // lengths only: mixing them all is slow
        // ADR 0020: sample i of a round is the mix's sample min(loopStart + i, loopEnd - 1)
        const heard = mixSound(items, all, loopStart, Math.min(length, loopEnd - loopStart));
        const last = mixSound(items, all, loopEnd - 1, 1);
        const played = [...heard.left, ...(over > 0 ? last.left : [])];
        expect(played).toHaveLength(length);
        const expected = wave(
          length,
          (n) => once.left[Math.min(n, once.left.length - 1)] as number,
        );
        expect(same(Float32Array.from(played), expected)).toBe(true);
      }
    }
    // both kinds of round really happened
    expect(longer).toBeGreaterThan(100);
    expect(shorter).toBeGreaterThan(100);
  }, 20_000);
});

describe("mixSound: channels, level and broken samples", () => {
  /** One mixed sample of a constant sound with these channel values. */
  const sides = (values: number[], volume = 1) => {
    const readers = only(
      sound(
        48000,
        values.map((v) => flat(1600, v)),
      ),
    );
    const { left, right, cut } = mixSound(one(30, { volume }), readers, 0, 1600);
    return { left: left[800] as number, right: right[800] as number, cut };
  };
  const h = Math.SQRT1_2;
  it.each([
    ["none", [], 0, 0],
    ["mono", [0.5], 0.5, 0.5],
    ["stereo", [0.5, -0.25], 0.5, -0.25],
    ["three", [0.5, -0.25, 0.9], 0.5, -0.25],
    ["quad", [0.5, -0.25, 0.25, 0.75], 0.375, 0.25],
    ["five", [0.5, -0.25, 0.9, 0.9, 0.9], 0.5, -0.25],
    ["5.1", [0.1, 0.2, 0.3, 0.9, 0.4, -0.4], 0.1 + h * 0.7, 0.2 - h * 0.1],
    ["7.1", [0.5, -0.25, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9], 0.5, -0.25],
  ])("%s", (_name, values, left, right) => {
    const got = sides(values);
    expect(got.left).toBeCloseTo(left, 6);
    expect(got.right).toBeCloseTo(right, 6);
  });
  it("pads a channel shorter than the others with silence", () => {
    const readers = only(sound(48000, [flat(1600, 0.5), flat(10, 0.5)]));
    const { left, right } = mixSound(one(30, {}), readers, 0, 1600);
    expect([left[10], right[9], right[10]]).toEqual([0.5, 0.5, 0]);
  });
  it("applies the volume, 0 to 2", () => {
    expect(sides([0.5], 0.5).left).toBe(0.25);
    expect(sides([0.25], 2).left).toBe(0.5);
  });
  it("adds everything up first, then cuts at full level and counts", () => {
    const loud = [{ volume: 2 }, { volume: 1 }];
    const readers = only(sound(48000, [flat(1600, 0.5), flat(1600, -0.5)]));
    const over = mixSound(
      resolveSound(
        project(
          30,
          loud.map((c) => [c]),
        ),
      ),
      readers,
      0,
      1600,
    );
    expect([over.left[0], over.right[0], over.cut]).toEqual([1, -1, 3200]);
    // exactly full level isn't cut
    const full = mixSound(one(30, { volume: 2 }), readers, 0, 1600);
    expect([full.left[0], full.right[0], full.cut]).toEqual([1, -1, 0]);
    // one sound too loud and another that takes it back: nothing to cut
    const both = new Map([...readers, ["minus", sound(48000, [flat(1600, -0.5)])]]);
    const back = [[{ volume: 2 }], [{ volume: 1 }], [{ volume: 2, asset: "minus" }]];
    expect(mixSound(resolveSound(project(30, back)), both, 0, 1600).cut).toBe(1600);
    expect(mixSound(resolveSound(project(30, back)), both, 0, 1600).left[0]).toBe(0.5);
  });
  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    "takes a broken sample (%s) as silence without touching its neighbours",
    (bad) => {
      for (const rate of [44100, 48000, 96000]) {
        const clean = noise(rate, "n");
        clean[500] = 0;
        const broken = clean.slice();
        broken[500] = bad;
        const mix = (s: Float32Array) =>
          mixSound(one(30, { duration: 3 }), only(sound(rate, [s])), 0, 4800);
        expect(sameMix(mix(broken), mix(clean))).toBe(true);
      }
    },
  );
  it("adds up in double precision: two huge sounds that cancel leave the third", () => {
    const all = new Map([
      ["s", sound(48000, [flat(1600, 3.4e38)])],
      ["minus", sound(48000, [flat(1600, -3.4e38)])],
      ["third", sound(48000, [flat(1600, 0.25)])],
    ]);
    const tracks = [[{ volume: 2 }], [{ volume: 2, asset: "minus" }], [{ asset: "third" }]];
    const { left, cut } = mixSound(resolveSound(project(30, tracks)), all, 0, 1600);
    expect([left[0], cut]).toEqual([0.25, 0]);
  });
  it("survives finite samples that are absurdly large", () => {
    const huge = 3.4e38;
    const readers = only(
      sound(
        44100,
        Array.from({ length: 6 }, () => flat(4410, huge)),
      ),
    );
    const { left, right } = mixSound(one(30, { volume: 2, duration: 3 }), readers, 0, 4800);
    expect([left, right].every((s) => s.every((x) => x >= -1 && x <= 1))).toBe(true);
    expect(left[1000]).toBe(1);
  });
});

describe("mixSound: resampling", () => {
  const db = (ratio: number) => 20 * Math.log10(ratio);
  /** Level, shift in time and everything that isn't the tone, over a second away from the ends. */
  function tone(rate: number, hz: number) {
    const s = wave(rate * 3, (i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));
    const { left } = mixSound(
      one(30, { duration: 90 }),
      only(sound(rate, [s])),
      SOUND_RATE,
      SOUND_RATE,
    );
    const angle = (i: number) => (2 * Math.PI * hz * i) / SOUND_RATE;
    let [sin, cos, all, rest] = [0, 0, 0, 0];
    left.forEach((y, i) => {
      sin += (2 * y * Math.sin(angle(i))) / SOUND_RATE;
      cos += (2 * y * Math.cos(angle(i))) / SOUND_RATE;
      all += (y * y) / SOUND_RATE;
    });
    left.forEach((y, i) => {
      rest += (y - sin * Math.sin(angle(i)) - cos * Math.cos(angle(i))) ** 2 / SOUND_RATE;
    });
    return {
      level: db(Math.hypot(sin, cos) / 0.5),
      shift: Math.atan2(cos, sin) / (2 * Math.PI * hz),
      noise: 10 * Math.log10(rest / all),
      total: db(Math.sqrt(2 * all) / 0.5),
    };
  }
  // the design's figures at 44.1 kHz; at any rate about -94 dB or lower, up to 82% of the highest
  // pitch the file and the mix can both hold (18 kHz of 22.05 kHz), and at 20 kHz of 44.1 kHz -89 dB and 1.3 dB quieter at 20 kHz
  it.each([
    [44100, 1000, 0.01, -100],
    [44100, 10000, 0.01, -100],
    [44100, 16000, 0.01, -100],
    [44100, 18000, 0.01, -100],
    [44100, 20000, 1.4, -88],
    [8000, 1000, 0.01, -100],
    [8000, 3250, 0.01, -95],
    [11025, 3000, 0.01, -100],
    [22050, 5000, 0.01, -100],
    [22050, 9000, 0.01, -95],
    [32000, 12000, 0.01, -100],
    [47999, 1000, 0.01, -100],
    [88200, 10000, 0.01, -100],
    [96000, 1000, 0.01, -100],
    [96000, 18000, 0.01, -100],
    [192000, 10000, 0.01, -100],
  ])("keeps a tone from %i Hz at %i Hz", (rate, hz, quieter, noiseBelow) => {
    const got = tone(rate, hz);
    expect(Math.abs(got.level)).toBeLessThan(quieter);
    expect(got.noise).toBeLessThan(noiseBelow);
    expect(Math.abs(got.shift)).toBeLessThan(1e-8); // seconds
  });
  it.each([
    [96000, 30000],
    [192000, 60000],
  ])("removes what the result can't hold (from %i Hz, a tone at %i Hz)", (rate, hz) => {
    expect(tone(rate, hz).total).toBeLessThan(-100);
  });
  it.each([8000, 11025, 44100, 48000, 96000, 192000])(
    "keeps a beat in place from %i Hz",
    (rate) => {
      // a single sample at exactly half a second, with the clip starting at an awkward frame
      const s = wave(rate, (i) => (i === rate / 2 ? 1 : 0));
      if (!Number.isInteger(rate / 2)) s[Math.round(rate / 2)] = 1;
      const items = one(7, { from: 1, duration: 7 });
      const { left } = mixSound(items, only(sound(rate, [s])), 0, SOUND_RATE * 2);
      const loudest = left.reduce((best, x, i) => (x > (left[best] as number) ? i : best), 0);
      const expected = sampleAtFrame(1, 7) + (Math.round(rate / 2) / rate) * SOUND_RATE;
      expect(Math.abs(loudest - expected)).toBeLessThanOrEqual(0.5);
    },
  );
  it.each([0, 7999, 192001, 352800, 44100.5, Number.NaN])(
    "is silent for a sound of rate %s and keeps the rest",
    (rate) => {
      const all = new Map([
        ["s", sound(48000, [flat(SOUND_RATE, 0.25)])],
        ["bad", sound(rate, [flat(10, 0.5)])],
      ]);
      const items = resolveSound(project(30, [[{ duration: 30 }, { asset: "bad", from: 1 }]]));
      expect(same(mixSound(items, all, 1000, 4800).left, flat(4800, 0.25))).toBe(true);
      expect(soundNeeds(items, all, 1000, 4800).map((n) => n.item.asset)).toEqual(["s"]);
      expect(all.get("bad")?.asked).toEqual([]);
    },
  );
  it("keeps tables for later sounds, but not without bound", () => {
    const common = kernelFor(44100);
    const big = kernelFor(191999);
    expect(kernelFor(191999)).toBe(big);
    expect(kernelFor(44100)).toBe(common);
    kernelFor(191993); // too big to keep beside the other
    expect(kernelFor(44100)).toBe(common); // used since, so it stays
    expect(kernelFor(191999)).not.toBe(big);
  }, 20_000);
});

describe("soundNeeds", () => {
  it("names exactly what the mix then reads", () => {
    const readers = new Map([
      ["s", sound(44100, [noise(44100, "a")])],
      ["t", sound(96000, [noise(96000, "b")])],
    ]);
    const items = resolveSound(
      project(30, [
        [{ duration: 9 }, { from: 10, duration: 9, offset: 4 }],
        [{ asset: "t", from: 2, duration: 30 }],
      ]),
    );
    for (const start of [0, 4800, 14000, 40000, 90000]) {
      for (const r of readers.values()) r.asked.length = 0;
      const needs = soundNeeds(items, readers, start, 4800);
      mixSound(items, readers, start, 4800);
      for (const [asset, r] of readers)
        expect(r.asked).toEqual(
          needs.filter((n) => n.item.asset === asset).map((n) => [n.from, n.to]),
        );
      for (const n of needs) {
        expect(n.from).toBeGreaterThanOrEqual(0);
        expect(n.to).toBeGreaterThan(n.from);
      }
    }
  });
  it("asks for a 48 kHz sound's own samples and a little more for others", () => {
    const items = one(30, { from: 30, duration: 30, offset: 15 });
    const needs = (rate: number) =>
      soundNeeds(items, only(sound(rate, [])), SOUND_RATE + 100, 4800).map((n) => [n.from, n.to]);
    expect(needs(48000)).toEqual([[24100, 28900]]);
    const [[from, to]] = needs(96000) as [[number, number]];
    expect(48200 - from).toBeLessThan(100);
    expect(to - 57800).toBeLessThan(100);
  });
  it("leaves out clips that don't play then and sounds without a reader", () => {
    const items = resolveSound(project(30, [[{ duration: 3 }, { from: 3, duration: 3 }]]));
    const readers = only(sound(48000, []));
    expect(soundNeeds(items, readers, 0, 4800).map((n) => n.item.clipId)).toEqual(["c0_0"]);
    expect(soundNeeds(items, readers, 4800, 4800).map((n) => n.item.clipId)).toEqual(["c0_1"]);
    expect(soundNeeds(items, new Map(), 0, 4800)).toEqual([]);
  });
  it("needs a whole stretch of samples", () => {
    for (const [start, length] of [
      [0.5, 10],
      [0, 1.5],
      [0, -1],
      [Number.NaN, 1],
    ] as const)
      expect(() => mixSound([], new Map(), start, length)).toThrow(RangeError);
  });
});

const HEADER = 44;
/** A 16-bit stereo WAV file. */
function wav(left: Float32Array, right: Float32Array): Buffer {
  const data = left.length * 4;
  const out = Buffer.alloc(HEADER + data);
  out.write("RIFF", 0);
  out.writeUInt32LE(HEADER - 8 + data, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); // PCM
  out.writeUInt16LE(2, 22);
  out.writeUInt32LE(SOUND_RATE, 24);
  out.writeUInt32LE(SOUND_RATE * 4, 28);
  out.writeUInt16LE(4, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(data, 40);
  left.forEach((x, i) => {
    out.writeInt16LE(Math.round(x * 32767), HEADER + i * 4);
    out.writeInt16LE(Math.round((right[i] as number) * 32767), HEADER + i * 4 + 2);
  });
  return out;
}

describe("golden sound", () => {
  // Rewrite it after an intended change: UPDATE_GOLDEN_COMMITTED=1 npx vitest run --project unit packages/engine/test/sound.test.ts
  it("sounds as stored, within one 16-bit step", () => {
    const file = new URL("./golden/sound-mix.wav", import.meta.url);
    const sine = (rate: number, hz: number, level: number) =>
      wave(rate, (i) => level * Math.sin((2 * Math.PI * hz * i) / rate));
    // clicks every 1/20 s, a chord, noise and a 5.1 tone, one of them too loud in places
    const readers = new Map([
      ["clicks", sound(48000, [wave(48000, (i) => (i % 2400 === 0 ? 0.9 : 0))])],
      ["chord", sound(44100, [sine(44100, 440, 0.5), sine(44100, 660, 0.5)])],
      ["noise", sound(22050, [noise(22050, "golden")])],
      [
        "surround",
        sound(
          96000,
          [220, 330, 440, 55, 550, 880].map((hz) => sine(96000, hz, 0.4)),
        ),
      ],
    ]);
    const items = resolveSound(
      project(24, [
        [{ asset: "clicks", duration: 6 }],
        [
          { asset: "chord", from: 1, duration: 2 },
          { asset: "chord", from: 3, duration: 2, offset: 7 },
        ],
        [{ asset: "noise", from: 2, duration: 3, offset: 1, volume: 0.4 }],
        [{ asset: "surround", from: 3, duration: 3, volume: 1.5 }],
      ]),
    );
    const mixed = mixSound(items, readers, 0, sampleAtFrame(6, 24));
    expect(mixed.cut).toBeGreaterThan(0);
    const now = wav(mixed.left, mixed.right);
    if (env.UPDATE_GOLDEN_COMMITTED === "1") writeFileSync(file, now);
    const stored = readFileSync(file);
    expect(now.length).toBe(stored.length);
    expect(now.subarray(0, HEADER).equals(stored.subarray(0, HEADER))).toBe(true);
    let worst = 0;
    for (let at = HEADER; at < now.length; at += 2)
      worst = Math.max(worst, Math.abs(now.readInt16LE(at) - stored.readInt16LE(at)));
    expect(worst).toBeLessThanOrEqual(1);
  });
});
