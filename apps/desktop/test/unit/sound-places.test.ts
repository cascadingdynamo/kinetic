/**
 * That each sample of an M4A stands at one place, whoever asks and from where. A file gives the time
 * of each packet in steps of its own (its time scale), which can be much coarser than a sample.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { m4aBoxes, u32 } from "../helpers/media-files.js";
import { soundsOf } from "../helpers/sound-bytes.js";
import { standInDecoder } from "../helpers/stand-in-decoder.js";

beforeEach(standInDecoder);
const N = 1024;

type Gap = { after: number; samples: number };
/** An M4A of `packets` packets, whose times are rounded to `scale`; a gap makes all after it later. */
function timed(o: {
  rate: number;
  scale: number;
  packets: number;
  round?: (n: number) => number;
  gaps?: Gap[];
  edits?: Buffer;
}): Buffer {
  const { rate, scale, packets, round = Math.round, gaps = [] } = o;
  const time = (i: number) =>
    round(
      ((i * N + gaps.reduce((sum, g) => sum + (i > g.after ? g.samples : 0), 0)) * scale) / rate,
    );
  const lasts = Array.from({ length: packets }, (_, i) => time(i + 1) - time(i));
  return m4aBoxes({ timed: { rate, scale, lasts }, ...(o.edits ? { edits: o.edits } : {}) });
}
const read = async (file: Buffer, from: number, to: number) =>
  (await soundsOf({ a: file }).sounds.samples("a", from, to))[0] ?? new Float32Array();
/** Where the sound jumps: `[place, value]` of each sample that isn't one more than the last. */
const jumps = (sound: Float32Array) => {
  const out: [number, number][] = [];
  for (let i = 0; i < sound.length; i++) {
    const [now, last] = [sound[i] ?? 0, sound[i - 1] ?? 0];
    if (i === 0 || (last === 0 ? now !== 0 : now !== last + 1)) out.push([i, now]);
  }
  return out;
};
/** Reads each second's border, some places between them, each with a reader of its own. */
async function expectSameFromAnywhere(file: Buffer, rate: number, whole: Float32Array) {
  const seconds = Math.floor(whole.length / rate);
  for (let s = 1; s <= seconds; s += 7)
    for (const from of [s * rate - 50, s * rate, s * rate + 777])
      expect(await read(file, from, from + 100), `${from}`).toEqual(
        whole.subarray(from, from + 100),
      );
}
/** Milliseconds, as other containers have them, written in the steps of `rate`. */
const copied = (rate: number) => (n: number) =>
  Math.round(Math.round((n / rate) * 1000) * (rate / 1000));

describe("no sample is lost or repeated at any second's border", () => {
  it.each<[rate: number, scale: number, how: string, round?: (n: number) => number]>([
    [48_000, 1000, "rounded"],
    [48_000, 1000, "cut off", Math.floor],
    [48_000, 600, "rounded"],
    [48_000, 600, "cut off", Math.floor],
    [48_000, 44_100, "rounded"],
    [48_000, 48_000, "exact"],
    [48_000, 48_000, "copied from milliseconds", copied(48_000)],
    [44_100, 1000, "rounded"],
    [44_100, 600, "cut off", Math.floor],
    [44_100, 90_000, "rounded"],
    [44_100, 44_100, "copied from milliseconds", copied(44_100)],
    [22_050, 1000, "cut off", Math.floor],
    [32_000, 600, "rounded"],
    [96_000, 1000, "rounded"],
    [8000, 600, "rounded"],
  ])("%i Hz in steps of 1/%i, %s", async (rate, scale, _, round) => {
    const packets = Math.ceil((rate * 100) / N);
    const file = timed({ rate, scale, packets, ...(round ? { round } : {}) });
    const whole = await read(file, 0, rate * 200);
    expect(whole).toHaveLength(packets * N);
    // the first sample is 1, and each is one more than the last
    expect(jumps(whole)).toEqual([[0, 1]]);
    await expectSameFromAnywhere(file, rate, whole);
  });
});

describe("a real gap stays", () => {
  const rate = 48_000;
  it.each([
    ["a quarter of a packet", 256],
    ["half a packet", 512],
    ["one packet", N],
    ["one packet and a quarter", N + 256],
    ["two and a half packets", 2560],
    ["three seconds", rate * 3 + 333],
  ])("of %s, at its place and as long as it is", async (_, samples) => {
    for (const scale of [1000, 600, rate]) {
      const step = rate / scale;
      // the second one stands just before a second's border, where a decoder is warmed up across it
      const gaps = [
        { after: 99, samples },
        { after: Math.floor((rate * 9 - samples) / N) - 1, samples },
      ];
      const file = timed({ rate, scale, packets: 700, gaps });
      const whole = await read(file, 0, rate * 60);
      const found = jumps(whole);
      // the silence, then the sample that comes after it
      expect(found.map(([, value]) => value)).toEqual([
        1,
        0,
        100 * N + 1,
        0,
        ((gaps[1]?.after ?? 0) + 1) * N + 1,
      ]);
      const [, start, end, start2, end2] = found.map(([at]) => at) as [
        number,
        number,
        number,
        number,
        number,
      ];
      expect(start).toBe(100 * N);
      expect(Math.abs(end - start - samples), `${scale}`).toBeLessThanOrEqual(step);
      expect(Math.abs(end2 - start2 - samples), `${scale}`).toBeLessThanOrEqual(2 * step);
      expect(Math.abs(whole.length - 700 * N - 2 * samples)).toBeLessThanOrEqual(2 * step);
      await expectSameFromAnywhere(file, rate, whole);
    }
  });

  it("sound that comes before the last packet has ended is put over its end", async () => {
    const gaps = [{ after: 200, samples: -400 }];
    for (const scale of [1000, rate]) {
      const file = timed({ rate, scale, packets: 500, gaps });
      const whole = await read(file, 0, rate * 60);
      const [, second, ...more] = jumps(whole);
      expect(more).toEqual([]);
      expect(second?.[1]).toBe(201 * N + 1);
      expect(Math.abs((second?.[0] ?? 0) - (201 * N - 400))).toBeLessThanOrEqual(rate / scale);
      await expectSameFromAnywhere(file, rate, whole);
    }
  });
});

describe("an edit list counts", () => {
  const [rate, packets] = [48_000, 500];
  /** Its rows: how long, in 1/1000 s, and from where in the sound, or -1 for a wait. */
  const edits = (...rows: [number, number][]) =>
    Buffer.concat([
      u32(0),
      u32(rows.length),
      ...rows.flatMap(([lasts, from]) => [u32(lasts), u32(from >>> 0), u32(0x10000)]),
    ]);
  it.each([1000, 600, rate])("in steps of 1/%i", async (scale) => {
    // an encoder's lead-in of 2112 samples
    const skip = Math.round((2112 * scale) / rate);
    const skipped = timed({ rate, scale, packets, edits: edits([10_000, skip]) });
    let whole = await read(skipped, 0, rate * 60);
    expect(jumps(whole)).toEqual([[0, Math.round((skip * rate) / scale) + 1]]);
    await expectSameFromAnywhere(skipped, rate, whole);

    const late = timed({ rate, scale, packets, edits: edits([1500, -1], [10_000, 0]) });
    whole = await read(late, 0, rate * 60);
    expect(jumps(whole)).toEqual([
      [0, 0],
      [rate * 1.5, 1],
    ]);
    await expectSameFromAnywhere(late, rate, whole);
  });
});
