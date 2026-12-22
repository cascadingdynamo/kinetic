import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ALL_FORMATS,
  BufferSource,
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacket,
  Input,
  Mp4OutputFormat,
  Output,
} from "mediabunny";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type OpenFile, REAL_IO } from "../../src/main/atomic-file.js";
import { mediaFacts } from "../../src/main/media-header.js";
import {
  avifFile,
  fontFile,
  ftyp,
  gifFile,
  jpegFile,
  m4aBoxes,
  mp3File,
  mp3Frame,
  pngFile,
  wavFile,
  webpFile,
} from "../helpers/media-files.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

/** One second of AAC, as an M4A has it. */
async function m4aFile(): Promise<Buffer> {
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat(), target });
  const source = new EncodedAudioPacketSource("aac");
  output.addAudioTrack(source);
  await output.start();
  const config = {
    codec: "mp4a.40.2",
    sampleRate: 48000,
    numberOfChannels: 1,
    description: new Uint8Array([0x11, 0x88]),
  };
  for (let i = 0; i < 50; i++)
    await source.add(new EncodedPacket(new Uint8Array(20), "key", i / 50, 1 / 50), {
      decoderConfig: config,
    });
  await output.finalize();
  return Buffer.from(target.buffer as ArrayBuffer);
}

let dir: string;
let m4a: Buffer;
beforeAll(async () => {
  dir = realTempDir("kinetic-media-");
  m4a = await m4aFile();
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function factsOf(bytes: Buffer) {
  const path = join(dir, "file");
  writeFileSync(path, bytes);
  const file = await REAL_IO.open(path, "read");
  try {
    return await mediaFacts(file, bytes.length);
  } finally {
    await file.close();
  }
}
const picture = (width: number, height: number, transparency = false, moving = false) => ({
  kind: "image",
  width,
  height,
  transparency,
  moving,
});

describe("what a file is, by its header", () => {
  it.each([
    ["PNG", pngFile(30, 20), picture(30, 20)],
    ["PNG with a channel", pngFile(30, 20, { alpha: true }), picture(30, 20, true)],
    ["PNG with a see-through color", pngFile(30, 20, { extra: ["tRNS"] }), picture(30, 20, true)],
    ["moving PNG", pngFile(30, 20, { extra: ["acTL"] }), picture(30, 20, false, true)],
    ["JPEG", jpegFile(30, 20), picture(30, 20)],
    ["JPEG upside down", jpegFile(30, 20, 3), picture(30, 20)],
    ["JPEG on its side", jpegFile(30, 20, 6), picture(20, 30)],
    ["GIF", gifFile(1), picture(30, 20)],
    ["moving GIF", gifFile(2, true), picture(30, 20, true, true)],
    ["WebP, lossy", webpFile.lossy(30, 20), picture(30, 20)],
    ["WebP, lossless", webpFile.lossless(3000, 2000, true), picture(3000, 2000, true)],
    ["WebP, extended", webpFile.extended(30, 20, 0x12), picture(30, 20, true, true)],
    ["AVIF", avifFile(30, 20), picture(30, 20)],
    ["AVIF on its side", avifFile(30, 20, { turned: true, alpha: true }), picture(20, 30, true)],
    ["TTF", fontFile(), { kind: "font" }],
    ["OTF", fontFile("4f54544f"), { kind: "font" }],
    ["WOFF", fontFile("774f4646"), { kind: "font" }],
    ["WOFF2", fontFile("774f4632"), { kind: "font" }],
    ["WAV", wavFile(1.5), { kind: "audio", seconds: 1.5 }],
  ])("%s", async (_name, bytes, facts) => {
    expect(await factsOf(bytes)).toEqual(facts);
  });

  it("MP3 and M4A, with their length", async () => {
    const mp3 = await factsOf(mp3File(100));
    expect(mp3).toMatchObject({ kind: "audio" });
    if (!("seconds" in mp3)) throw new Error("no length");
    expect(mp3.seconds).toBeCloseTo((100 * 1152) / 44100, 3);
    const found = await factsOf(m4a);
    if (!("seconds" in found)) throw new Error("no length");
    expect(found.seconds).toBeCloseTo(1, 3);
  });

  it.each([
    ["HEIC", ftyp("heic", "mif1"), "import.heic"],
    ["SVG", Buffer.from('\ufeff<?xml version="1.0"?>\n<svg xmlns="x"/>'), "import.svg"],
    ["TIFF", Buffer.from("49492a0008000000", "hex"), "import.raw"],
    ["Canon raw", ftyp("crx ", "isom"), "import.raw"],
    ["MOV", ftyp("qt  "), "import.video"],
    ["WebM", Buffer.from("1a45dfa39f4286810142f781", "hex"), "import.video"],
    ["AIFF", Buffer.from("FORM\0\0\0\0AIFFCOMM"), "import.unreadableSound"],
    ["Ogg", Buffer.from("OggS\0\x02\0\0\0\0\0\0\0\0"), "import.unreadableSound"],
    ["FLAC", Buffer.from("fLaC\x80\0\0\x22"), "import.unreadableSound"],
    ["CAF", Buffer.from("caff\0\x01\0\0desc"), "import.unreadableSound"],
    ["TTC", Buffer.from("ttcf\0\x01\0\0"), "import.fontCollection"],
    ["text", Buffer.from("Shopping: milk, bread"), "import.unsupported"],
    ["a web page", Buffer.from("<!doctype html><p>hi</p>"), "import.unsupported"],
    ["an empty file", Buffer.alloc(0), "import.empty"],
    ["one byte", Buffer.from("x"), "import.unsupported"],
  ])("refuses %s with its reason", async (_name, bytes, code) => {
    const found = await factsOf(bytes);
    expect(found).toMatchObject({ code });
    if ("why" in found) expect(found.why).toMatch(/\.$/);
  });
});

describe("the length of a sound", () => {
  /** What the library that will play it says. */
  async function byLibrary(bytes: Buffer) {
    const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(bytes) });
    try {
      return await (await input.getPrimaryAudioTrack())?.computeDuration();
    } finally {
      input.dispose();
    }
  }
  const info = (frames: number) => {
    const file = mp3File(frames + 1);
    // a first frame that only counts the others, with an encoder's lead-in of 576 samples
    file.write("Info", 36, "latin1");
    file.writeUInt32BE(1, 40);
    file.writeUInt32BE(frames, 44);
    file.write("LAME", 48, "latin1");
    file.set([0x24, 0], 48 + 21);
    return file;
  };
  /** 400 frames of a varying bit rate, 10.4 s. */
  const quiet = mp3File(40, 32);
  const loud = mp3File(360, 320);
  const id3 = Buffer.concat([Buffer.from("ID3\x03\0\0\0\0\x01\0", "latin1"), Buffer.alloc(128)]);
  const float = wavFile(1);
  float.writeUInt16LE(3, 20);
  float.writeUInt16LE(32, 34);
  const unfinished = wavFile(1);
  unfinished.writeUInt32LE(0xffffffff, 4);
  unfinished.writeUInt32LE(0xffffffff, 40);

  it.each([
    ["WAV", wavFile(1.25)],
    ["WAV of decimal numbers", float],
    ["WAV whose recorder never wrote its size", unfinished],
    ["MP3", mp3File(77)],
    ["MP3 with a count and a lead-in", info(20)],
    ["MP3 behind a tag", Buffer.concat([id3, id3, mp3File(9)])],
    [
      "MP3 with a tag at its end",
      Buffer.concat([mp3File(9), Buffer.from("TAG"), Buffer.alloc(125)]),
    ],
    ["MP3 of a varying bit rate that starts quiet", Buffer.concat([quiet, loud])],
    ["MP3 of a varying bit rate that starts loud", Buffer.concat([loud, quiet])],
    ["MP3 with a count of 0", Buffer.concat([mp3Frame(128, "Xing", 0), quiet, loud])],
    [
      "MP3 that claims 4 billion frames",
      Buffer.concat([mp3Frame(128, "Xing", 0xffffffff), mp3File(2)]),
    ],
    ["MP3 with Fraunhofer's count", Buffer.concat([mp3Frame(128, "VBRI", 400), loud, quiet])],
    ["two MP3 files in one, each with its tag", Buffer.concat([id3, info(20), id3, info(30)])],
    ["MP3 with junk inside", Buffer.concat([quiet, Buffer.alloc(9000, 0xff), loud])],
    [
      "MP3 with frames a byte short",
      Buffer.concat([quiet, ...Array<Buffer>(300).fill(mp3Frame().subarray(0, 416)), loud]),
    ],
    ["M4A", m4aBoxes({ seconds: 3 })],
    ["M4A whose header claims a day", m4aBoxes({ seconds: 3, claims: 86_400 })],
    [
      "M4A in pieces whose header claims a day",
      m4aBoxes({ claims: 86_400, fragments: [{ count: 50 }] }),
    ],
    ["M4A in pieces", m4aBoxes({ fragments: [{ count: 50 }, { count: 30, table: true }] })],
  ])("%s: as the library says", async (_name, bytes) => {
    const found = await factsOf(bytes);
    if (!("seconds" in found)) throw new Error("no length");
    expect(found.seconds).toBeGreaterThan(0);
    expect(found.seconds).toBeCloseTo((await byLibrary(bytes)) ?? Number.NaN, 5);
  });

  it("MP3 cut off: what is there, not what it says", async () => {
    const whole = Buffer.concat([mp3Frame(128, "Info", 100), mp3File(100)]);
    // 50 whole frames and a part of one
    expect(await factsOf(whole.subarray(0, 417 * 51 + 200))).toEqual({
      kind: "audio",
      seconds: (50 * 1152) / 44100,
    });
  });

  it("M4A with a QuickTime note or something else at its end", async () => {
    const three = { kind: "audio", seconds: 3 };
    const file = m4aBoxes({ seconds: 3, leadIn: 2112, apple: true, quickTime: true });
    expect(await factsOf(file)).toEqual(three);
    for (const junk of [Buffer.alloc(20, 0x5a), Buffer.from("00000001ffffffff", "hex")])
      expect(await factsOf(Buffer.concat([file, junk]))).toEqual(three);
    const note = Buffer.from(file);
    note.writeUInt32BE(0xffff, note.indexOf("ilst") - 4);
    // the note is lost, so its lead-in counts
    expect(await factsOf(note)).toEqual({ kind: "audio", seconds: 3 + 2112 / 48000 });
  });

  it("M4A cut off in its sound is damaged", async () => {
    const file = m4aBoxes({ seconds: 3 });
    expect(await factsOf(file.subarray(0, -9))).toMatchObject({ code: "import.damaged" });
  });

  it("M4A without its lead-in, and an MP4 with a picture track is a video", async () => {
    expect(await factsOf(m4aBoxes({ seconds: 3, leadIn: 1024 }))).toEqual({
      kind: "audio",
      seconds: 3,
    });
    expect(await factsOf(m4aBoxes({ seconds: 3, leadIn: 2112, apple: true }))).toEqual({
      kind: "audio",
      seconds: 3,
    });
    expect(await factsOf(m4aBoxes({ seconds: 3, video: true }))).toMatchObject({
      code: "import.video",
    });
  });
});

describe("a damaged or hostile file", () => {
  const samples = (): [string, Buffer][] => [
    ["png", pngFile(30, 20, { extra: ["tRNS"] })],
    ["jpeg", jpegFile(30, 20, 6)],
    ["gif", gifFile(2)],
    ["webp", webpFile.extended(30, 20, 0)],
    ["avif", avifFile(30, 20, { alpha: true })],
    ["wav", wavFile(0.05)],
    ["mp3", mp3File(4)],
    ["m4a", m4a],
    [
      "m4a in pieces",
      m4aBoxes({ leadIn: 9, fragments: [{ count: 5 }, { count: 3, table: true }] }),
    ],
  ];
  /** Holds its bytes in memory and counts the reads. */
  const inMemory = (bytes: Buffer) => {
    let reads = 0;
    const file: OpenFile = {
      stamp: () => Promise.reject(new Error("not asked")),
      read: async (into, at) => {
        reads++;
        return bytes.copy(into, 0, at, at + into.length);
      },
      append: () => Promise.reject(new Error("read only")),
      sync: async () => {},
      close: async () => {},
    };
    return { file, reads: () => reads };
  };

  it("cut off at any byte ends in facts or a reason", async () => {
    for (const [, bytes] of samples())
      for (let n = 0; n < Math.min(bytes.length, 700); n++) {
        const { file, reads } = inMemory(bytes.subarray(0, n));
        const found = await mediaFacts(file, n);
        expect("kind" in found || "why" in found).toBe(true);
        expect(reads()).toBeLessThan(300);
      }
  });

  it("with any byte changed ends in facts or a reason", async () => {
    for (const [name, bytes] of samples())
      for (let n = 0; n < Math.min(bytes.length, 900); n++)
        for (const value of [0, 1, 0x7f, 0xff]) {
          const changed = Buffer.from(bytes);
          changed[n] = value;
          const { file, reads } = inMemory(changed);
          const found = await mediaFacts(file, changed.length);
          if ("kind" in found && found.kind === "image")
            expect(found.width > 0 && found.height > 0, `${name} ${n}`).toBe(true);
          expect(reads()).toBeLessThan(300);
        }
  });

  it("does no work for samples that a small file only claims to have", async () => {
    // 150 KB that claim 2^20 samples each took the library a minute and 2 GB, all in one go
    const claims = m4aBoxes({ fragments: Array(1600).fill({ count: 2 ** 20 }) });
    const { file, reads } = inMemory(claims);
    // more samples than it has bytes
    expect(await mediaFacts(file, claims.length)).toMatchObject({ code: "import.damaged" });
    expect(reads()).toBeLessThan(20);
    const table = m4aBoxes({ seconds: 3, claimsSamples: 2 ** 31 });
    expect(await mediaFacts(inMemory(table).file, table.length)).toEqual({
      kind: "audio",
      seconds: 3,
    });
  });

  it("an MP3 of many hours: exact by its count, else never too short", async () => {
    // 3 GB: an hour of silence in it, which only the smallest frames tell
    const [low, high] = [mp3Frame(32), mp3Frame(320)];
    const [silence, music] = [138_000, 2_800_000];
    const middle = low.length * silence;
    const size = middle + high.length * music;
    const file = (first: Buffer): OpenFile => ({
      ...inMemory(first).file,
      read: async (into, start) => {
        const n = Math.min(into.length, first.length + size - start);
        for (let done = 0; done < n; ) {
          const at = start + done - first.length;
          const frame = at < 0 ? first : at < middle ? low : high;
          const from = at < 0 ? at + first.length : (at < middle ? at : at - middle) % frame.length;
          done += frame.copy(into, done, from, from + n - done);
        }
        return n;
      },
    });
    const seconds = ((silence + music) * 1152) / 44100;
    const counted = mp3Frame(128, "Xing", silence + music);
    expect(await mediaFacts(file(counted), counted.length + size)).toEqual({
      kind: "audio",
      seconds,
    });
    const open = await mediaFacts(file(Buffer.alloc(0)), size);
    if (!("seconds" in open)) throw new Error("no length");
    expect(open.seconds).toBeGreaterThan(seconds);
    expect(open.seconds).toBeLessThan(seconds * 10.1);
    // one bit rate all through is close
    const even = 2_900_000;
    const same: OpenFile = {
      ...file(low),
      read: async (into, start) => {
        const n = Math.min(into.length, even * high.length - start);
        for (let done = 0; done < n; )
          done += high.copy(
            into,
            done,
            (start + done) % high.length,
            ((start + done) % high.length) + n - done,
          );
        return n;
      },
    };
    const found = await mediaFacts(same, even * high.length);
    if (!("seconds" in found)) throw new Error("no length");
    const truth = (even * 1152) / 44100;
    expect(found.seconds).toBeGreaterThanOrEqual(truth - 1e-6);
    expect(found.seconds).toBeLessThan(truth * 1.01);
  });

  it("gives up on a header made of millions of tiny parts, and lets others work meanwhile", async () => {
    const wave = Buffer.from("RIFF\xff\xff\xff\xffWAVE", "latin1");
    const parts: [string, Buffer][] = [
      ["wav", wave],
      ["m4a", ftyp("M4A ")],
      ["mp3", Buffer.alloc(0)],
      ["png", pngFile(3, 2).subarray(0, 33)],
      ["gif", gifFile(1).subarray(0, 13)],
    ];
    const tiny: Record<string, Buffer> = {
      wav: Buffer.from("junk\0\0\0\0", "latin1"),
      m4a: Buffer.from("\0\0\0\x08free", "latin1"),
      mp3: Buffer.from("ID3\x03\0\0\0\0\0\0", "latin1"),
      png: Buffer.from("\0\0\0\0teXt\0\0\0\0", "latin1"),
      gif: Buffer.from("!\xfe\0", "latin1"),
    };
    for (const [name, head] of parts) {
      const part = tiny[name] ?? Buffer.alloc(0);
      const page = Buffer.alloc(part.length * 65536, part);
      const cancel = new AbortController();
      let read = 0;
      const file = (stop: number): OpenFile => ({
        ...inMemory(head).file,
        read: async (into, at) => {
          await new Promise((r) => setImmediate(r));
          read += into.length;
          if (read > stop) cancel.abort();
          const from = (((at - head.length) % part.length) + part.length) % part.length;
          page.copy(into, 0, from);
          if (at < head.length) head.copy(into, 0, at);
          return into.length;
        },
      });
      const size = 30 * 1024 ** 3;
      expect(await mediaFacts(file(Number.POSITIVE_INFINITY), size), name).toHaveProperty("why");
      expect(read, name).toBeLessThan(64 * 1024 * 1024);
      read = 0;
      await expect(mediaFacts(file(200_000), size, cancel.signal), name).rejects.toThrow();
      expect(read, name).toBeLessThan(400_000);
    }
  });

  it("a size field that promises gigabytes reads nothing of the sort", async () => {
    let most = 0;
    const size = 40 * 1024 ** 3;
    const huge = (head: Buffer): OpenFile => ({
      ...inMemory(head).file,
      read: async (into, at) => {
        most = Math.max(most, into.length);
        into.fill(0);
        head.copy(into, 0, at);
        return into.length;
      },
    });
    const giant = Buffer.from("ffffffff", "hex");
    const moov = Buffer.concat([ftyp("M4A "), giant, Buffer.from("moov")]);
    const meta = Buffer.concat([ftyp("avif"), giant, Buffer.from("meta")]);
    for (const head of [moov, meta, Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff])])
      expect(await mediaFacts(huge(head), size)).toMatchObject({ code: "import.damaged" });
    expect(most).toBeLessThan(1024 * 1024 * 33);
  });

  it("passes on a disk error instead of calling the file damaged", async () => {
    for (const bytes of [pngFile(3, 2), wavFile(1)]) {
      const fails: OpenFile = {
        ...inMemory(bytes).file,
        read: () => Promise.reject(Object.assign(new Error("gone"), { code: "EIO" })),
      };
      await expect(mediaFacts(fails, bytes.length)).rejects.toMatchObject({ code: "EIO" });
    }
  });
});
