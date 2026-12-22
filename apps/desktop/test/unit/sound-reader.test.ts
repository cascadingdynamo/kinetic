/**
 * Short stretches of sound files, read in pieces. WAV is really decoded here. Node has no decoder
 * for MP3 and AAC, so a stand-in shows which packets the reader gives one; the browser's own are in
 * integration/sound-reader.test.ts.
 */
import { AudioSample, CustomAudioDecoder, type EncodedPacket, registerDecoder } from "mediabunny";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_SOUND_PIECE } from "../../src/shared/sound-piece.js";
import { soundFixture, soundsOf, wavFile, wavSample } from "../helpers/sound-bytes.js";

const RATE = 44_100;
/** Packets a decoder has to have had before its sound is right, as the formats say. */
const WARM_UP = { mp3: 7, aac: 1 };
const decoders = { made: 0, closed: 0 };

/** Sample `i` of the sound comes out as `i / 1e6`, or as 9 when the decoder wasn't warm yet. A
    packet that holds `BAD` can't be decoded. */
const BAD = Buffer.alloc(24, "BAD!");
class StandIn extends CustomAudioDecoder {
  private had = 0;
  static override supports(codec: string) {
    return codec === "mp3" || codec === "aac";
  }
  init() {
    decoders.made++;
  }
  decode(packet: EncodedPacket) {
    if (Buffer.from(packet.data).includes(BAD)) throw new Error("a broken packet");
    const n = this.codec === "mp3" ? 1152 : 1024;
    const start = Math.round(packet.timestamp * RATE);
    const warm = packet.sequenceNumber === 0 || this.had >= WARM_UP[this.codec as "mp3" | "aac"];
    // from the first packet on, everything is right
    this.had = packet.sequenceNumber === 0 ? 99 : this.had + 1;
    this.onSample(
      new AudioSample({
        data: Float32Array.from({ length: n }, (_, i) => (warm ? (start + i) / 1e6 : 9)),
        format: "f32",
        numberOfChannels: 1,
        sampleRate: RATE,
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
      reason
        ? { reason }
        : { size: wav.length, bytes: new Uint8Array(wav.subarray(position, position + length)) },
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
      changed
        ? { reason: "changed" }
        : { size: long.length, bytes: new Uint8Array(long.subarray(position, position + length)) },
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
      return { size, bytes };
    });
    expect(await failure(sounds.facts("a"))).toMatchObject({ problem: "unreadable" });
    expect(seen.asks.reduce((sum, [, , length]) => sum + length, 0)).toBeLessThan(70_000_000);
  });

  it("a packet that can't be decoded breaks the sound from that second on, not before", async () => {
    const file = Buffer.from(soundFixture("tone.mp3"));
    // inside the packet at about 2.5 s
    BAD.copy(file, file.indexOf("fffb", Math.round(file.length * 0.72), "hex") + 40);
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

it("an MP3 cut in the middle of a packet just ends before it", async () => {
  const file = soundFixture("tone.mp3");
  const { sounds } = soundsOf({ a: file.subarray(0, Math.round(file.length * 0.7) + 10) });
  const [cut] = await sounds.samples("a", 0, RATE * 5);
  expect(cut?.length).toBeGreaterThan(RATE * 2);
  expect(cut?.length).toBeLessThan(RATE * 3);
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

  it("keeps 64 files open", async () => {
    const names = Array.from({ length: 65 }, (_, i) => `s${i}`);
    const { sounds, seen } = soundsOf(Object.fromEntries(names.map((n) => [n, wavFile(10)])));
    for (const n of names) await sounds.facts(n);
    const before = seen.asks.length;
    await sounds.facts("s64");
    expect(seen.asks).toHaveLength(before);
    await sounds.facts("s0");
    expect(seen.asks.length).toBeGreaterThan(before);
  });
});

describe("stopping", () => {
  const wav = wavFile(48_000 * 30, { rate: 48_000 });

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
