/**
 * That each sample of an M4A stands at one place, whoever asks and from where. A file gives the time
 * of each packet in steps of its own (its time scale), which can be much coarser than a sample.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { Header } from "../../src/main/header-reader.js";
import { soundLength } from "../../src/main/sound-length.js";
import { box, m4aBoxes, putInto, u32 } from "../helpers/media-files.js";
import { pieceOf, soundFixture, soundsOf } from "../helpers/sound-bytes.js";
import { decoders, standInDecoder } from "../helpers/stand-in-decoder.js";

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
  /** Samples of lead-in, in Apple's note. */
  leadIn?: number;
}): Buffer {
  const { rate, scale, packets, round = Math.round, gaps = [] } = o;
  const time = (i: number) =>
    round(
      ((i * N + gaps.reduce((sum, g) => sum + (i > g.after ? g.samples : 0), 0)) * scale) / rate,
    );
  const lasts = Array.from({ length: packets }, (_, i) => time(i + 1) - time(i));
  return m4aBoxes({
    timed: { rate, scale, lasts },
    ...(o.edits ? { edits: o.edits } : {}),
    ...(o.leadIn ? { leadIn: o.leadIn, apple: true } : {}),
  });
}
/** With what main says of the file. */
const read = async (file: Buffer, from: number, to: number) => {
  const bytes = {
    read: async (into: Uint8Array, at: number) => file.copy(into, 0, at, at + into.length),
  };
  const facts = Object(await soundLength(new Header(bytes, file.length)));
  const { sounds } = soundsOf({}, async (_, at, length) => ({
    ...pieceOf(file, at, length),
    ...facts,
  }));
  return (await sounds.samples("a", from, to))[0] ?? new Float32Array();
};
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

  it("a read that ends in it has its silence, and only the end of the sound is short", async () => {
    const file = timed({
      rate,
      scale: rate,
      packets: 200,
      gaps: [{ after: 99, samples: rate * 3 }],
    });
    const end = 200 * N + rate * 3;
    for (const to of [100 * N + 5, rate * 3, rate * 4 + 77, rate * 5])
      for (const from of [0, 100 * N + 1]) {
        const sound = await read(file, from, to);
        expect(sound, `${from} ${to}`).toHaveLength(to - from);
        expect(sound.at(-1)).toBe(0);
      }
    expect(await read(file, end - 10, end + 10)).toHaveLength(10);
    expect(await read(file, end, end + 10)).toHaveLength(0);
  });

  it.each([rate, 600])(
    "in a file that was cut off later, it isn't the cut (1/%i s)",
    async (scale) => {
      const file = timed({ rate, scale, packets: 500, gaps: [{ after: 99, samples: rate * 3 }] });
      // only the first 300 packets, of 4 bytes each, lie in the file
      file.writeUInt32BE(file.length - 300 * 4, file.indexOf("stco") + 12);
      const cut = 300 * N + rate * 3;
      const before = Math.floor(cut / rate) * rate;
      expect(jumps(await read(file, 0, before)).map(([, value]) => value)).toEqual([
        1,
        0,
        100 * N + 1,
      ]);
      const e = await read(file, 0, rate * 60).catch((e) => e);
      expect(e).toMatchObject({ problem: "broken" });
      expect(Math.abs(e.at - cut)).toBeLessThanOrEqual(rate / scale);
      // and no sound is made up for what lies after it
      await expect(read(file, cut + rate, cut + rate + 10)).rejects.toMatchObject({
        problem: "broken",
      });
    },
  );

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

describe("a file that lost only its last packets", () => {
  const rate = 48_000;
  /** `packets` packets of 4 bytes, the last `lost` of them past the end of the file. */
  const plain =
    (packets: number, scale: number, leadIn = 0, change = (file: Buffer) => file) =>
    (lost: number) => {
      const file = change(timed({ rate, scale, packets, leadIn }));
      file.writeUInt32BE(file.length - (packets - lost) * 4, file.indexOf("stco") + 12);
      return { file, samples: packets * N - leadIn };
    };
  const apples = " 00000000 00000840 00000000 0000000000000000";
  /** Writes `text` over Apple's note of 2112 samples. */
  const saying = (text: string) => (file: Buffer) => {
    file.write(text.padEnd(apples.length), file.indexOf(apples), "latin1");
    return file;
  };
  /** Apple's note, but listed under `keys`. */
  const underKeys = (file: Buffer) => {
    const keys = box("keys", u32(0), u32(1), u32(16), Buffer.from("mdtaiTunSMPB"));
    const data = box("data", u32(1), u32(0), Buffer.from(apples));
    const items = [box("hdlr", Buffer.alloc(25)), keys, box("ilst", box("\0\0\0\x01", data))];
    return putInto(file, ["moov"], box("udta", box("meta", u32(0), ...items)));
  };
  /** Two fragments. Their packets are single bytes, counted from the start of their `moof`. */
  const fragmented = (lost: number) => {
    const [first, head] = [50, Buffer.concat([u32(0x020008), u32(1), u32(N)])];
    const make = (count: number) =>
      m4aBoxes({
        fragments: [
          { count: first, head, time: Buffer.concat([u32(0), u32(0)]) },
          { count, head, time: Buffer.concat([u32(0), u32(first * N)]) },
        ],
      });
    const empty = make(0);
    const count = empty.length - empty.lastIndexOf("moof") + 4 + lost;
    return { file: make(count), samples: (first + count) * N };
  };
  it.each<[what: string, make: (lost: number) => { file: Buffer; samples: number }]>([
    ["500 packets", plain(500, rate)],
    ["500 packets in steps of 1/600 s", plain(500, 600)],
    ["3 packets", plain(3, rate)],
    // main and Mediabunny count the note in different units: 20 ms apart here, almost a packet
    ["Apple's note of a lead-in, in steps of 1/90000 s", plain(500, 90_000, 2112)],
    // Mediabunny reads these notes and main doesn't
    ["a note without its first space", plain(500, rate, 2112, saying(apples.trim()))],
    [
      "a note in small letters",
      (lost) => {
        const { file, samples } = plain(500, rate, 2112, saying(" 00000000 00000a40 0"))(lost);
        return { file, samples: samples + 2112 - 0xa40 };
      },
    ],
    [
      "a note under `keys`",
      (lost) => {
        const { file, samples } = plain(500, rate, 0, underKeys)(lost);
        return { file, samples: samples - 2112 };
      },
    ],
    // and neither of them counts this one
    [
      "a note of less than nothing",
      (lost) => {
        const { file, samples } = plain(500, 90_000, 2112, saying(" 00000000 -0000840 0"))(lost);
        return { file, samples: samples + 2112 };
      },
    ],
    ["in fragments", fragmented],
  ])("%s: it is broken from there, and whole it isn't", async (_, make) => {
    const whole = make(0);
    expect(await read(whole.file, 0, rate * 60)).toHaveLength(whole.samples);
    for (const lost of [1, 2]) {
      const { file, samples } = make(lost);
      const e = await read(file, 0, rate * 60).catch((e) => e);
      expect(e, `${lost}`).toMatchObject({ problem: "broken", at: samples - lost * N });
    }
  });
});

describe("times that are only roughly right", () => {
  const rate = 48_000;
  /** Up to 2 ms early or late, each in its own way. */
  const jitter = (n: number) => n + ((n / N) % 2 ? 1 : -1) * (96 - ((n / N) % 7));
  /** The same every time: a clock that isn't the sound's. */
  const drift = (by: number) => (n: number) => Math.round(n * by);
  it.each<[how: string, scale: number, round: (n: number) => number]>([
    ["up to 2 ms early or late", rate, jitter],
    ["the same, in milliseconds", 1000, (n) => Math.round(jitter(n * 48) / 48)],
    ["the same, in 1/600", 600, (n) => Math.round(jitter(n * 80) / 80)],
    ["each packet 21 ms", 1000, (n) => Math.round((n * 48) / N) * 21],
    ["each packet 22 ms", 1000, (n) => Math.round((n * 48) / N) * 22],
    ["cut off to milliseconds, then in 1/600", 600, (n) => Math.round(Math.floor(n / 0.6) * 0.6)],
    ["a clock 0.1% fast", rate, drift(1.001)],
    ["a clock 0.1% slow", rate, drift(0.999)],
  ])("%s: no sample is lost or repeated", async (_, scale, round) => {
    const file = timed({ rate, scale, packets: 2000, round });
    const whole = await read(file, 0, rate * 60);
    expect(whole).toHaveLength(2000 * N);
    expect(jumps(whole)).toEqual([[0, 1]]);
    await expectSameFromAnywhere(file, rate, whole);
  });

  it("a pause of more than half a packet stays, however coarse the times", async () => {
    // 1/600 s are 160 samples: with 5 ms that is more than half a packet
    const [fast, scale] = [96_000, 600];
    const gaps = [{ after: 100, samples: 640 }];
    const file = timed({ rate: fast, scale, packets: 300, gaps });
    expect(jumps(await read(file, 0, fast * 60))).toEqual([
      [0, 1],
      [101 * N, 0],
      [650 * 160, 101 * N + 1],
    ]);
  });

  it("a pause of less than 5 ms can't be told from them and is closed", async () => {
    const file = timed({ rate, scale: rate, packets: 300, gaps: [{ after: 99, samples: 239 }] });
    expect(jumps(await read(file, 0, rate * 60))).toEqual([[0, 1]]);
  });

  it("the next pause takes up what the sound is late or early, but no sound", async () => {
    // after 500 packets, the times are 167 ms behind the sound or 333 ms before it
    for (const [ms, pause, silence] of [
      [21, 48_000, 40_000],
      [21, 4800, 0],
      [22, 48_000, 64_000],
    ] as const) {
      const file = timed({
        rate,
        scale: 1000,
        packets: 1000,
        round: (n) =>
          Math.round((n * 48 - (n * 48 >= 500 * N ? pause : 0)) / N) * ms +
          (n * 48 >= 500 * N ? pause / 48 : 0),
        gaps: [{ after: 499, samples: pause }],
      });
      const whole = await read(file, 0, rate * 60);
      const second = 500 * N + 1;
      expect(jumps(whole), `${ms} ${pause}`).toEqual(
        silence === 0
          ? [[0, 1]]
          : [
              [0, 1],
              [500 * N, 0],
              [500 * N + silence, second],
            ],
      );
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

describe("HE-AAC", () => {
  const rate = 44_100;
  // Apple's lead-in, 2112 samples as coded, and the 962 its decoder is late
  const first = 2112 * 2 + 962 + 1;
  /** Without what says that the upper half is made by the decoder. */
  const undeclared = (file: Buffer) => {
    const out = Buffer.from(file);
    const at = out.indexOf(Buffer.from([0x56, 0xe5]));
    out.fill(0, at, at + 3);
    return out;
  };
  const [noted, edited] = [soundFixture("tone-he.m4a"), soundFixture("bright-he2.m4a")];
  it.each<[how: string, file: Buffer, times: number]>([
    ["in Apple's note", noted, 1],
    ["in Apple's note, coded in secret", undeclared(noted), 2],
    ["in an edit list", edited, 1],
    // the note doesn't count then
    [
      "in both",
      putInto(
        noted,
        ["moov", "trak"],
        box("edts", box("elst", u32(0), u32(1), u32(0), u32(2112), u32(0x10000))),
      ),
      1,
    ],
  ])("starts after its lead-in, %s, and is warm at every border", async (_, file, times) => {
    decoders.he = times;
    const whole = await read(file, 0, rate * 10);
    expect(whole.length).toBeGreaterThan(rate * 3.5);
    expect(jumps(whole)).toEqual([[0, first]]);
    await expectSameFromAnywhere(file, rate, whole);
  });

  it("a wait before it doesn't change its lead-in in Apple's note", async () => {
    decoders.he = 1;
    const wait = noted.readUInt32BE(noted.indexOf("mvhd") + 16) / 2;
    const rows = [u32(wait), u32(-1 >>> 0), u32(0x10000), u32(wait), u32(0), u32(0x10000)];
    const late = putInto(
      noted,
      ["moov", "trak"],
      box("edts", box("elst", u32(0), u32(2), ...rows)),
    );
    const whole = await read(late, 0, rate * 10);
    expect(jumps(whole)).toEqual([
      [0, 0],
      [rate / 2 - first + 1, 1],
    ]);
  });

  // how the upper half and the stereo are made is sent now and then, and a pause doesn't send it
  it.each<[how: string, pauses: [after: number, samples: number][]]>([
    ["one of 5 s", [[240, rate * 5]]],
    ["one of 5.5 s", [[240, rate * 5.5]]],
    ["some short ones", [200, 204, 209, 213, 216].map((after) => [after, rate * 0.7])],
    ["some as long as packets", [230, 236, 241].map((after) => [after, 2048 * 10])],
  ])("is warm after a pause: %s", async (_, pauses) => {
    decoders.he = 1;
    const lasts = Array<number>(500).fill(2048);
    for (const [after, samples] of pauses) lasts[after] = 2048 + samples;
    const file = m4aBoxes({ timed: { rate, scale: rate, lasts } });
    const whole = await read(file, 0, rate * 60);
    const places = pauses.map(([after, samples], i) => {
      const before = pauses.slice(0, i).reduce((sum, [, n]) => sum + n, 0);
      const end = (after + 1) * 2048 - 962 + before;
      return { end, on: end + samples, value: (after + 1) * 2048 + 1 };
    });
    expect(jumps(whole)).toEqual([
      [0, 963],
      ...places.flatMap(({ end, on, value }) => [
        [end, 0],
        [on, value],
      ]),
    ]);
    for (const { end, on } of places)
      for (const from of [end - 50, end + 50, on - 50, on, on + rate])
        expect(await read(file, from, from + 100), `${from}`).toEqual(
          whole.subarray(from, from + 100),
        );
  });
});
