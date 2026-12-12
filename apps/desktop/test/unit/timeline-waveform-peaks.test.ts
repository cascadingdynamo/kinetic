/**
 * Waveform peaks (plan Task 39, #58): one byte per bucket, the loudest sample of any channel in
 * it, folded in slices that give the page back between them; the cache file's format; and which
 * buckets a clip shows (its content time, `frame - from + offset`, at the project's fps).
 */
import { describe, expect, it } from "vitest";
import {
  clipBuckets,
  columnPeaks,
  foldPeaks,
  PEAKS_PER_SECOND,
  readPeaksFile,
  wavePoints,
  writePeaksFile,
} from "../../src/ui/panels/timeline/waveform/peaks.js";

const tone = (n: number, f: (i: number) => number) =>
  Float32Array.from({ length: n }, (_, i) => f(i));

describe("folding samples into peaks", () => {
  it("each bucket holds the loudest sample of any channel, as 0 to 255", async () => {
    // 1000 samples a second: 10 samples a bucket at 100 buckets a second
    const left = tone(30, (i) => (i < 10 ? 0.5 : i < 20 ? -1 : 0));
    const right = tone(30, (i) => (i < 10 ? -0.25 : 0));
    const p = await foldPeaks([left, right], 1000);
    expect([...p.peaks]).toEqual([128, 255, 0]);
    expect(p.perSecond).toBe(PEAKS_PER_SECOND);
  });

  it("gives the page back between slices and equals the one-pass result", async () => {
    const long = tone(200_000, (i) => Math.sin(i / 50) * ((i % 7000) / 7000));
    let yields = 0;
    const sliced = await foldPeaks([long], 48_000, {
      slice: 10_000,
      pause: () => {
        yields++;
        return Promise.resolve();
      },
    });
    expect(yields).toBeGreaterThanOrEqual(19);
    const whole = await foldPeaks([long], 48_000, { slice: 1e9, pause: () => Promise.resolve() });
    expect([...sliced.peaks]).toEqual([...whole.peaks]);
    // 200 000 samples at 48 kHz: 4.17 s, 417 buckets (the last one partly filled)
    expect(sliced.peaks.length).toBe(Math.ceil((200_000 / 48_000) * PEAKS_PER_SECOND));
  });

  it("ends exactly on a bucket boundary without appending a silent bucket", async () => {
    expect((await foldPeaks([new Float32Array(70)], 1000)).peaks.length).toBe(7);
  });

  it("no samples: no peaks", async () => {
    expect((await foldPeaks([], 48_000)).peaks.length).toBe(0);
  });
});

describe("the cache file", () => {
  it("reads back what it wrote", () => {
    const peaks = { perSecond: 100, peaks: Uint8Array.from([0, 10, 255, 3]) };
    const back = readPeaksFile(writePeaksFile(peaks));
    expect(back?.perSecond).toBe(100);
    expect([...(back?.peaks ?? [])]).toEqual([0, 10, 255, 3]);
  });

  it("a file that isn't one (wrong header, cut short) reads as none", () => {
    const good = writePeaksFile({ perSecond: 100, peaks: Uint8Array.from([1, 2, 3]) });
    const bad = good.slice();
    bad[0] = 0;
    expect(readPeaksFile(bad)).toBeNull();
    expect(readPeaksFile(good.slice(0, good.length - 1))).toBeNull();
    expect(readPeaksFile(new Uint8Array(0))).toBeNull();
  });
});

describe("a clip's buckets", () => {
  it("follow the clip's content time: offset frames in, at the project's fps", () => {
    // 30 fps, 100 buckets a second: a frame is 3.33 buckets
    expect(clipBuckets({ offset: 0, duration: 30 }, 30, 100)).toEqual({ from: 0, to: 100 });
    expect(clipBuckets({ offset: 15, duration: 30 }, 30, 100)).toEqual({ from: 50, to: 150 });
    expect(clipBuckets({ duration: 3 }, 25, 100)).toEqual({ from: 0, to: 12 });
  });

  it("excludes peaks immediately outside exact trim boundaries (#341)", () => {
    for (const [fps, offset, from, to] of [
      [25, 29, 116, 120],
      [25, 6, 24, 28],
      [30, 69, 230, 234],
      [60, 69, 115, 117],
    ] as const) {
      const range = clipBuckets({ offset, duration: 1 }, fps, 100);
      expect(range).toEqual({ from, to });
      const peaks = new Uint8Array(to + 1);
      peaks[from - 1] = 255;
      peaks[to] = 255;
      expect(wavePoints({ perSecond: 100, peaks }, range, 1)).toEqual([0]);
      expect(columnPeaks({ perSecond: 100, peaks }, offset, offset + 1, fps, 2)).toEqual([0]);
    }
  });

  it("ignores viewport rounding noise but keeps partial buckets on both sides", () => {
    expect(
      clipBuckets({ offset: 28.999999999999996, duration: 1.000000000000007 }, 25, 100),
    ).toEqual({ from: 116, to: 120 });
    expect(clipBuckets({ offset: 28.999999, duration: 1.000002 }, 25, 100)).toEqual({
      from: 115,
      to: 121,
    });
  });

  it("one height per drawn column, the loudest bucket under it; past the file's end, silence", () => {
    const peaks = { perSecond: 100, peaks: Uint8Array.from([0, 255, 0, 51, 0, 0]) };
    // six buckets over three columns: two each
    expect(wavePoints(peaks, { from: 0, to: 6 }, 3)).toEqual([1, 0.2, 0]);
    // the clip runs past the file's end: those columns are silent
    expect(wavePoints(peaks, { from: 4, to: 10 }, 3)).toEqual([0, 0, 0]);
    expect(wavePoints(peaks, { from: 0, to: 6 }, 0)).toEqual([]);
  });
});

it("a pan drops a whole waveform column without repartitioning the remaining buckets", () => {
  const p = { perSecond: 100, peaks: Uint8Array.from({ length: 50 }, (_, i) => i * 3) };
  const full = columnPeaks(p, 0, 7.5, 30, 15);
  const pan = columnPeaks(p, 1, 7.5, 30, 13);
  expect(pan).toEqual(full.slice(1));
  expect(pan.at(-1)).toBe(72 / 255);
});
