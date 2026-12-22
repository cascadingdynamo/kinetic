/**
 * Short stretches of sound files, read in pieces. WAV is really decoded here. Node has no decoder
 * for MP3 and AAC, so a stand-in shows which packets the reader gives one; the browser's own are in
 * integration/sound-reader.test.ts.
 */
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AudioSample, CustomAudioDecoder, type EncodedPacket, registerDecoder } from "mediabunny";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenFile } from "../../src/main/atomic-file.js";
import { mediaFacts } from "../../src/main/media-header.js";
import { WaveformFiles } from "../../src/main/waveform-files.js";
import { MAX_SOUND_PIECE } from "../../src/shared/sound-piece.js";
import { box, m4aBoxes, mp3Raw } from "../helpers/media-files.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { pieceOf, soundFixture, soundsOf, wavFile, wavSample } from "../helpers/sound-bytes.js";

const RATE = 44_100;
/** Packets a decoder has to have had before its sound is right, as the formats say. */
const WARM_UP = { mp3: 7, aac: 1 };
const decoders = { made: 0, closed: 0 };
let decoded = 0;

/** Sample `i` of the sound comes out as `i / 1e6`, one more on the second channel, or as 9 when the
    decoder wasn't warm yet. A packet that holds `BAD` can't be decoded, one with `MONO` comes out
    with one channel, one with `FAST` at another rate. */
const [BAD, MONO, FAST] = ["BAD!", "MONO", "FAST"].map((text) => Buffer.alloc(24, text));
class StandIn extends CustomAudioDecoder {
  private had = 0;
  static override supports(codec: string) {
    return codec === "mp3" || codec === "aac";
  }
  init() {
    decoders.made++;
  }
  decode(packet: EncodedPacket) {
    decoded++;
    const holds = (mark?: Buffer) => mark && Buffer.from(packet.data).includes(mark);
    if (holds(BAD)) throw new Error("a broken packet");
    const channels = holds(MONO) ? 1 : this.config.numberOfChannels;
    const n = this.codec === "mp3" ? 1152 : 1024;
    const start = Math.round(packet.timestamp * RATE);
    const warm = packet.sequenceNumber === 0 || this.had >= WARM_UP[this.codec as "mp3" | "aac"];
    // from the first packet on, everything is right
    this.had = packet.sequenceNumber === 0 ? 99 : this.had + 1;
    this.onSample(
      new AudioSample({
        data: Float32Array.from({ length: n * channels }, (_, i) =>
          warm ? (start + Math.floor(i / channels)) / 1e6 + (i % channels) : 9,
        ),
        format: "f32",
        numberOfChannels: channels,
        sampleRate: holds(FAST) ? 48_000 : RATE,
        timestamp: packet.timestamp,
      }),
    );
  }
  flush() {}
  close() {
    decoders.closed++;
  }
}
registerDecoder(StandIn);
beforeEach(() => {
  Object.assign(decoders, { made: 0, closed: 0 });
  decoded = 0;
});

const failure = (p: Promise<unknown>) =>
  p.then(
    () => "it was read",
    (e: unknown) => e,
  );

describe("a WAV", () => {
  const file = wavFile(20_000, { channels: 2 });
  const expected = (from: number, to: number) =>
    [0, 1].map((c) =>
      Float32Array.from({ length: to - from }, (_, i) => wavSample(from + i, c) / 32_768),
    );

  it("gives its own samples and rate, from anywhere, in any size", async () => {
    const { sounds } = soundsOf({ a: file });
    expect(await sounds.facts("a")).toEqual({ rate: 8000, channels: 2 });
    for (const [from, to] of [
      [12_345, 12_400],
      [7_990, 8_010],
      [0, 20_000],
      [15_999, 16_001],
      [5, 5],
    ] as const)
      expect(await sounds.samples("a", from, to)).toEqual(expected(from, to));
  });

  it("is shorter where it ends and empty after it", async () => {
    const { sounds } = soundsOf({ a: file });
    expect(await sounds.samples("a", 19_990, 20_100)).toEqual(expected(19_990, 20_000));
    for (const from of [20_000, 23_999, 24_000, 900_000])
      expect(await sounds.samples("a", from, from + 10)).toEqual([
        new Float32Array(),
        new Float32Array(),
      ]);
  });

  it("refuses a stretch that isn't one", async () => {
    const { sounds, seen } = soundsOf({ a: file });
    for (const [from, to] of [
      [-1, 5],
      [5, 4],
      [0.5, 2],
      [0, Number.NaN],
      [0, Number.POSITIVE_INFINITY],
    ] as const)
      await expect(sounds.samples("a", from, to)).rejects.toThrow(RangeError);
    expect(seen.asks).toEqual([]);
  });

  it("reads only around where it is asked", async () => {
    const long = wavFile(48_000 * 100, { rate: 48_000 });
    const { sounds, seen } = soundsOf({ a: long });
    await sounds.samples("a", 48_000 * 60, 48_000 * 60 + 4800);
    const read = seen.asks.reduce((sum, [, , length]) => sum + length, 0);
    expect(read).toBeLessThan(1_000_000);
    // the next blocks of the same second need nothing more
    const before = seen.asks.length;
    await sounds.samples("a", 48_000 * 60 + 4800, 48_000 * 60 + 9600);
    expect(seen.asks).toHaveLength(before);
  });
});

describe.each(["tone.mp3", "tone.m4a"] as const)("%s", (name) => {
  const file = soundFixture(name);

  it("sounds the same from the middle as from the start, in blocks of any size", async () => {
    const { sounds } = soundsOf({ a: file });
    expect(await sounds.facts("a")).toEqual({ rate: RATE, channels: 1 });
    const [whole] = await sounds.samples("a", 0, RATE * 5);
    // 3.5 s, and at most the two packets of silence that encoders add
    expect(whole?.length).toBeGreaterThanOrEqual(RATE * 3.5);
    expect(whole?.length).toBeLessThan(RATE * 3.5 + 2304);
    // neither a cold decoder's sample nor one at another place
    expect(whole?.findIndex((v, i) => Math.abs(v - i / 1e6) > 1e-6)).toBe(-1);
    for (const [from, to] of [
      [RATE * 2 + 17, RATE * 2 + 4427],
      [RATE - 3, RATE + 3],
      [RATE * 3, RATE * 3 + 1],
    ] as const) {
      const [part] = await soundsOf({ a: file }).sounds.samples("a", from, to);
      expect(part).toEqual(whole?.subarray(from, to));
    }
  });

  it("closes each decoder it opens", async () => {
    const { sounds } = soundsOf({ a: file });
    await sounds.samples("a", 0, RATE * 3);
    expect(decoders.made).toBeGreaterThan(3);
    await vi.waitFor(() => expect(decoders.closed).toBe(decoders.made));
  });
});

describe("errors", () => {
  const wav = wavFile(20_000);

  it("missing and changed come from main, also halfway, and the file is tried again", async () => {
    let reason: "missing" | "changed" | "read" | undefined = "missing";
    const { sounds } = soundsOf({}, async (_, position, length) =>
      reason ? { reason } : pieceOf(wav, position, length),
    );
    expect(await failure(sounds.facts("a"))).toMatchObject({ problem: "missing", sound: "a" });
    reason = "read";
    expect(await failure(sounds.facts("a"))).toMatchObject({ problem: "unreadable" });
    reason = undefined;
    expect(await sounds.facts("a")).toEqual({ rate: 8000, channels: 1 });
  });

  it("a change while it is being read is told as one", async () => {
    const long = wavFile(48_000 * 20, { rate: 48_000 });
    let changed = false;
    const { sounds } = soundsOf({}, async (_, position, length) =>
      changed ? { reason: "changed" } : pieceOf(long, position, length),
    );
    await sounds.samples("a", 0, 10);
    changed = true;
    expect(await failure(sounds.samples("a", 48_000 * 10, 48_000 * 10 + 5))).toMatchObject({
      problem: "changed",
    });
  });

  it.each<[string, Buffer]>([
    ["nothing", Buffer.alloc(0)],
    ["one byte", Buffer.from("R")],
    ["text", Buffer.from("this is not a sound\n".repeat(50))],
    ["zeros", Buffer.alloc(5000)],
    ["a WAV cut in its header", wav.subarray(0, 30)],
    ["a WAV without a sample", wavFile(0)],
    ["an M4A cut before its index", soundFixture("tone.m4a").subarray(0, 40)],
    ["an M4A cut in its index", soundFixture("tone.m4a").subarray(0, 700)],
    ["an MP3 cut in its first packet", soundFixture("tone.mp3").subarray(0, 100)],
    ...(
      [
        ["65,535 channels", 22, 65_535, 2],
        ["no channel", 22, 0, 2],
        ["a rate of 4 billion", 24, 0xffffffff, 4],
        ["a rate of 0", 24, 0, 4],
        ["a rate of 100", 24, 100, 4],
        ["samples of 0 bits", 34, 0, 2],
        ["samples of 65,535 bits", 34, 65_535, 2],
        ["a header longer than the file", 16, 0xffffffff, 4],
      ] as const
    ).map(([what, at, value, bytes]): [string, Buffer] => {
      const lying = Buffer.from(wav);
      lying.writeUIntLE(value, at, bytes);
      return [`a WAV that claims ${what}`, lying];
    }),
  ])("%s is unreadable, and isn't read again for it", async (_, file) => {
    const { sounds, seen } = soundsOf({ a: file });
    expect(await failure(sounds.facts("a"))).toMatchObject({ problem: "unreadable", sound: "a" });
    const before = seen.asks.length;
    expect(await failure(sounds.samples("a", 0, 10))).toMatchObject({ problem: "unreadable" });
    expect(seen.asks).toHaveLength(before);
  });

  it("a WAV that claims more sound than it has ends where the file does", async () => {
    const lying = Buffer.from(wav);
    lying.writeUInt32LE(0xfffffff0, 40);
    const { sounds } = soundsOf({ a: lying });
    expect((await sounds.samples("a", 19_990, 30_000))[0]).toHaveLength(10);
  });

  it("a header of gigabytes is refused before it is read", async () => {
    const size = 3_000_000_000;
    const head = Buffer.from(wav.subarray(0, 44));
    head.writeUInt32LE(size - 8, 4);
    head.write("LIST", 12);
    head.writeUInt32LE(size - 100, 16);
    const { sounds, seen } = soundsOf({}, async (_, position, length) => {
      const bytes = new Uint8Array(length);
      if (position < head.length) bytes.set(head.subarray(position, position + length));
      return { size, seconds: 0, format: "WAV", track: 0, bytes };
    });
    expect(await failure(sounds.facts("a"))).toMatchObject({ problem: "unreadable" });
    expect(seen.asks.reduce((sum, [, , length]) => sum + length, 0)).toBeLessThan(70_000_000);
  });

  it.each([
    ["can't be decoded", BAD],
    ["comes out at another rate", FAST],
  ])("a packet that %s breaks the sound from that second on, not before", async (_, mark) => {
    const file = Buffer.from(soundFixture("tone.mp3"));
    // inside the packet at about 2.5 s
    mark?.copy(file, file.indexOf("fffb", Math.round(file.length * 0.72), "hex") + 40);
    const { sounds } = soundsOf({ a: file });
    expect((await sounds.samples("a", 0, RATE * 2))[0]).toHaveLength(RATE * 2);
    for (const from of [0, RATE * 2, RATE * 2 + 500])
      expect(await failure(sounds.samples("a", from, RATE * 2 + 600))).toMatchObject({
        problem: "broken",
        at: RATE * 2,
      });
  });

  it("an M4A that lost its end is broken from there, and good before it", async () => {
    const file = soundFixture("tone.m4a");
    const { sounds } = soundsOf({ a: file.subarray(0, Math.round(file.length * 0.7)) });
    const e = (await failure(sounds.samples("a", 0, RATE * 5))) as { at: number };
    expect(e).toMatchObject({ problem: "broken" });
    expect(e.at).toBeGreaterThan(RATE);
    expect(e.at).toBeLessThan(RATE * 3);
    expect((await sounds.samples("a", 0, e.at))[0]).toHaveLength(e.at);
    expect(await failure(sounds.samples("a", e.at, e.at + 1))).toMatchObject({ at: e.at });
  });
});

it("a decoder that gives one channel for a moment is heard on both", async () => {
  const file = mp3Raw(0xfffb9000, 417, 100);
  MONO?.copy(file, 417 * 50 + 40);
  const { sounds } = soundsOf({ a: file });
  const [left, right] = await sounds.samples("a", 1152 * 49, 1152 * 52);
  for (const [at, more] of [
    [100, 1],
    [1152 + 100, 0],
    [2304 + 100, 1],
  ] as const) {
    const value = (1152 * 49 + at) / 1e6;
    expect(left?.[at]).toBeCloseTo(value, 5);
    expect(right?.[at]).toBeCloseTo(value + more, 5);
  }
});

it("an MP3 cut in the middle of a packet just ends before it", async () => {
  const file = soundFixture("tone.mp3");
  const { sounds } = soundsOf({ a: file.subarray(0, Math.round(file.length * 0.7) + 10) });
  const [cut] = await sounds.samples("a", 0, RATE * 5);
  expect(cut?.length).toBeGreaterThan(RATE * 2);
  expect(cut?.length).toBeLessThan(RATE * 3);
});

describe("a file behind main's check", () => {
  let dir: string;
  let files: WaveformFiles;
  beforeEach(() => {
    dir = realTempDir("kinetic-read-");
    files = new WaveformFiles();
  });
  afterEach(() => {
    files.close();
    rmSync(dir, { recursive: true, force: true });
  });
  /** The file as the app's page reads it. */
  async function reading(bytes: Buffer) {
    const path = join(dir, "sound");
    writeFileSync(path, bytes);
    const { a } = await files.refresh(new Map([["a", path]]));
    return soundsOf({}, (_, position, length) => files.piece(dir, a, position, length));
  }
  /** `b` between two frames in the middle of the MP3. */
  const mp3With = (b: Buffer) => {
    const file = soundFixture("tone.mp3");
    const middle = file.indexOf("fffb", Math.round(file.length / 2), "hex");
    return Buffer.concat([file.subarray(0, middle), b, file.subarray(middle)]);
  };

  it("a small M4A that claims 200 million samples is unreadable, also when it was good before", async () => {
    const good = (await reading(soundFixture("tone.m4a"))).sounds;
    expect(await good.facts("a")).toEqual({ rate: RATE, channels: 1 });
    const { sounds, seen } = await reading(
      m4aBoxes({ fragments: Array(190).fill({ count: 2 ** 20 }) }),
    );
    expect(await failure(sounds.samples("a", RATE * 30, RATE * 30 + 10))).toMatchObject({
      problem: "unreadable",
    });
    // the page never had a byte of it
    expect(seen.asks).toEqual([["a", 0, 0]]);
  });

  it("plays an MP3 on after whatever stands in it, without a pause", async () => {
    const [whole] = await (await reading(soundFixture("tone.mp3"))).sounds.samples(
      "a",
      0,
      RATE * 5,
    );
    const id3 = Buffer.concat([
      Buffer.from("ID3\x03\0\0\0\x08\0\0", "latin1"),
      Buffer.alloc(2 ** 17),
    ]);
    for (const b of [
      Buffer.alloc(10_000),
      Buffer.alloc(70_000),
      // another file put behind this one: a tag at the end, one with a cover at the start
      Buffer.concat([Buffer.from("TAG"), Buffer.alloc(125), id3]),
    ]) {
      const { sounds } = await reading(mp3With(b));
      expect((await sounds.samples("a", 0, RATE * 5))[0]).toEqual(whole);
    }
  });

  /** What import says of the same bytes. */
  const imported = (bytes: Buffer) =>
    mediaFacts(
      { read: async (into: Uint8Array, at: number) => bytes.copy(into, 0, at) } as OpenFile,
      bytes.length,
    );
  const streamed = wavFile(8000);
  streamed.writeUInt32LE(0xffffffff, 4);
  streamed.writeUInt32LE(0, 40);
  it.each<[string, Buffer]>([
    ...[6000, 7350, 352_800, 384_000].map((rate): [string, Buffer] => [
      `a WAV with ${rate} samples a second`,
      wavFile(8000, { rate }),
    ]),
    ["a WAV with 33 channels", wavFile(800, { channels: 33 })],
    ["a WAV that says it streams and has no sound", streamed],
    [
      "an MP3 that turns stereo halfway",
      Buffer.concat([mp3Raw(0xfffb90c0, 417, 100), mp3Raw(0xfffb9000, 417, 100)]),
    ],
    [
      "an MP3 that changes its rate halfway",
      Buffer.concat([mp3Raw(0xfffb9000, 417, 100), mp3Raw(0xfffb9400, 384, 100)]),
    ],
  ])("%s is refused by import and here", async (_, bytes) => {
    expect(await imported(bytes)).toHaveProperty("why");
    expect(await failure((await reading(bytes)).sounds.facts("a"))).toMatchObject({
      problem: "unreadable",
    });
  });
  it.each([8000, 192_000])("a WAV with %i samples a second is taken by both", async (rate) => {
    const file = wavFile(rate, { rate });
    expect(await imported(file)).toEqual({ kind: "audio", seconds: 1 });
    expect(await (await reading(file)).sounds.facts("a")).toEqual({ rate, channels: 1 });
  });

  it("a file that is an MP3 and an M4A at once is what import says", async () => {
    // an M4A of no sound, then a box that holds MP3 frames
    const frames = mp3Raw(0xfffb9000, 417, 100);
    const file = Buffer.concat([m4aBoxes({ fragments: [] }), box("free", frames)]);
    const seconds = (100 * 1152) / RATE;
    expect(await imported(file)).toEqual({ kind: "audio", seconds });
    const { sounds } = await reading(file);
    expect(await sounds.facts("a")).toEqual({ rate: RATE, channels: 2 });
    expect((await sounds.samples("a", 0, RATE * 5))[0]).toHaveLength(100 * 1152);
  });

  it.each([
    [1, 1, 5],
    [0, 1, 9],
    [1, 0, 5],
    [0, 0, 5],
  ])("of two sound tracks (on: %i, %i) both take the one of %i s", async (one, two, seconds) => {
    const [short, long] = [m4aBoxes({ seconds: 5 }), m4aBoxes({ seconds: 9 })];
    /** From a box of `type` to its end. */
    const boxOf = (file: Buffer, type: string) => {
      const at = file.indexOf(type) - 4;
      return [at, at + file.readUInt32BE(at)] as const;
    };
    const second = Buffer.from(long.subarray(...boxOf(long, "trak")));
    const [moov, end] = boxOf(short, "moov");
    const file = Buffer.concat([short.subarray(0, end), second, Buffer.alloc(5000)]);
    file.writeUInt32BE(end - moov + second.length, moov);
    const flags = (from: number) => file.indexOf("tkhd", from) + 4;
    file.writeUInt32BE(one, flags(0));
    file.writeUInt32BE(two, flags(end));
    file.writeUInt32BE(2, flags(end) + 12);
    expect(await imported(file)).toEqual({ kind: "audio", seconds });
    const [sound] = await (await reading(file)).sounds.samples("a", 0, RATE * 10);
    // the stand-in has a rate of its own, and the last packet is whole
    expect(Math.round((sound?.length ?? 0) / RATE)).toBe(seconds);
  });

  it("a WAV that was cut off is broken from there, not silent", async () => {
    const whole = wavFile(20_000);
    const { sounds } = await reading(whole.subarray(0, 44 + 2 * 12_000));
    expect((await sounds.samples("a", 11_000, 12_000))[0]).toHaveLength(1000);
    expect(await failure(sounds.samples("a", 11_000, 12_001))).toMatchObject({
      problem: "broken",
      at: 12_000,
    });
  });
});

it("an MP3 whose sound ends before main says is broken from there", async () => {
  const file = soundFixture("tone.mp3");
  const { sounds } = soundsOf({}, async (_, position, length) =>
    pieceOf(file, position, length, 10),
  );
  expect(await failure(sounds.samples("a", 0, RATE * 5))).toMatchObject({ problem: "broken" });
});

it("an M4A whose packets last almost no time is given up on", async () => {
  // 48,000 of them make a second
  const head = Buffer.from("000200080000000100000001", "hex");
  const file = m4aBoxes({ fragments: [{ count: 200_000, head }] });
  const { sounds } = soundsOf({ a: Buffer.concat([file, Buffer.alloc(200_000)]) });
  expect(await failure(sounds.samples("a", 0, 100))).toMatchObject({ problem: "broken", at: 0 });
  expect(decoded).toBeLessThan(5000);
});

describe("limits", () => {
  const second = 48_000;
  const long = wavFile(second * 60, { rate: second });

  it("asks for at most 4 pieces at a time, each within main's limit", async () => {
    const { sounds, seen } = soundsOf(Object.fromEntries([..."abcdefgh"].map((n) => [n, long])));
    await Promise.all([..."abcdefgh"].map((n) => sounds.samples(n, second * 20, second * 25)));
    expect(seen.most).toBe(4);
    expect(Math.max(...seen.asks.map(([, , length]) => length))).toBeLessThanOrEqual(
      MAX_SOUND_PIECE,
    );
  });

  it("keeps 64 MB of decoded sound: what was used last stays, what came first goes", async () => {
    const wide = wavFile(8000 * 20, { channels: 32 }); // a second takes 1,024,000 bytes
    const { sounds, seen } = soundsOf({ a: wide, b: wide, c: wide, d: wide });
    for (const n of "abc") await sounds.samples(n, 0, 8000 * 20);
    await sounds.samples("a", 0, 1);
    const kept = seen.asks.length;
    await sounds.samples("d", 0, 8000 * 20);
    const after = seen.asks.length;
    expect(after).toBeGreaterThan(kept);
    await sounds.samples("a", 0, 1);
    await sounds.samples("d", 0, 8000 * 20);
    expect(seen.asks).toHaveLength(after);
    await sounds.samples("a", 8000 * 2, 8000 * 8);
    expect(seen.asks.length).toBeGreaterThan(after);
  });

  const names = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
  const many = (n: number) => Object.fromEntries(names(n).map((name) => [name, wavFile(10)]));

  it("keeps 16 files open, each with one worker, and ends the worker used longest ago", async () => {
    const { sounds, seen } = soundsOf(many(17));
    for (const n of names(17)) await sounds.facts(n);
    expect(seen).toMatchObject({ started: 17, workers: 16, mostWorkers: 17 });
    await sounds.facts("s16");
    expect(seen.started).toBe(17);
    await sounds.facts("s0");
    expect(seen.started).toBe(18);
    sounds.close();
    expect(seen.workers).toBe(0);
  });

  it("has no more at work when many are asked for at once, and answers all", async () => {
    const { sounds, seen } = soundsOf(many(40));
    const facts = await Promise.all(names(40).map((n) => sounds.facts(n)));
    expect(facts).toEqual(Array(40).fill({ rate: 8000, channels: 1 }));
    expect(seen.mostWorkers).toBeLessThanOrEqual(17);
  });

  it("never closes a file that someone waits for", async () => {
    const files = many(20);
    const held = Promise.withResolvers<void>();
    const { sounds } = soundsOf({}, async (name, position, length) => {
      if (name === "s0") await held.promise;
      return pieceOf(files[name] ?? Buffer.alloc(0), position, length);
    });
    const first = sounds.facts("s0");
    for (const n of names(20).slice(1)) await sounds.facts(n);
    held.resolve();
    expect(await first).toEqual({ rate: 8000, channels: 1 });
  });
});

describe("stopping", () => {
  const wav = wavFile(48_000 * 30, { rate: 48_000 });

  it("an aborted jump into an MP3 stops reading, and the next ask goes on from there", async () => {
    const long = mp3Raw(0xfffb90c0, 417, 40_000); // 17 minutes, 17 MB
    const { sounds, seen } = soundsOf({ a: long });
    await sounds.facts("a");
    const stop = new AbortController();
    const jump = failure(sounds.samples("a", RATE * 1000, RATE * 1000 + 10, stop.signal));
    await vi.waitFor(() => expect(seen.asks.length).toBeGreaterThan(10), { interval: 1 });
    stop.abort();
    expect(await jump).toMatchObject({ name: "AbortError" });
    const read = () => seen.asks.reduce((sum, [, , length]) => sum + length, 0);
    const before = read();
    await new Promise((go) => setTimeout(go, 50));
    // at most what was on its way
    expect(read() - before).toBeLessThan(4 * MAX_SOUND_PIECE);
    expect(read()).toBeLessThan(long.length / 2);
    const [part] = await sounds.samples("a", RATE * 1000, RATE * 1000 + 10);
    expect(part?.[0]).toBeCloseTo((RATE * 1000) / 1e6, 4);
    expect(read()).toBeLessThan(long.length * 1.1);
  });

  it("a closed project ends an ask as an abort does, not as a changed file", async () => {
    const { sounds } = soundsOf({}, async () => null);
    expect(await failure(sounds.facts("a"))).toMatchObject({ name: "AbortError" });
  });

  it("an aborted ask ends at once, and others for the same sound don't", async () => {
    const { sounds, seen } = soundsOf({ a: wav });
    const stop = new AbortController();
    const mine = sounds.samples("a", 0, 48_000 * 30, stop.signal);
    const theirs = sounds.samples("a", 0, 100);
    stop.abort();
    expect(await failure(mine)).toMatchObject({ name: "AbortError" });
    expect((await theirs)[0]).toHaveLength(100);
    await new Promise((go) => setTimeout(go, 20));
    const read = seen.asks.length;
    await new Promise((go) => setTimeout(go, 20));
    expect(seen.asks).toHaveLength(read);
    expect(read).toBeLessThan(10);
    expect(await failure(sounds.facts("a", stop.signal))).toMatchObject({ name: "AbortError" });
  });

  it("closing ends every ask, also those that wait, and nothing is read after it", async () => {
    const names = [..."abcdefgh"];
    const { sounds, seen } = soundsOf(Object.fromEntries(names.map((n) => [n, wav])));
    const all = names.map((n) => failure(sounds.samples(n, 0, 48_000 * 30)));
    await new Promise((go) => setImmediate(go));
    sounds.close();
    const asked = seen.asks.length;
    for (const e of await Promise.all(all)) expect(e).toMatchObject({ name: "AbortError" });
    expect(await failure(sounds.facts("a"))).toMatchObject({ name: "AbortError" });
    expect(seen.asks).toHaveLength(asked);
  });
});
