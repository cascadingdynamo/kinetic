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
  box,
  fontFile,
  ftyp,
  gifFile,
  jpegFile,
  le,
  m4aBoxes,
  mp3File,
  mp3Frame,
  mp3Raw,
  pngFile,
  putInto,
  u32,
  wavFile,
  wavFormat,
  wavOf,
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

  /** Behind a frame that holds LAME's facts at `at` instead of sound, 20 of sound. */
  const noted = (head: number, size: number, at: number): Buffer => {
    const file = mp3Raw(head, size, 21);
    file.write("Info", at, "latin1");
    file.writeUInt32BE(1, at + 4);
    file.writeUInt32BE(20, at + 8);
    file.write("LAME", at + 12, "latin1");
    file.set([0x24, 0], at + 12 + 21);
    return file;
  };
  const second: [string, Buffer] = ["data", Buffer.alloc(16000)];
  const list: [string, Buffer] = ["LIST", Buffer.alloc(101)];
  const sizes = (all: number, data: number): [string, Buffer] => [
    "ds64",
    Buffer.concat([le(all, 4), le(0, 4), le(data, 4), Buffer.alloc(16)]),
  ];
  const edits = (...list: [length: number, start: number][]) =>
    Buffer.concat([
      ...[0, list.length].map(u32),
      ...list.flatMap(([length, start]) => [length, start >>> 0, 0x10000].map(u32)),
    ]);
  const words = (...n: number[]) => Buffer.concat(n.map(u32));

  it.each([
    ["WAV", wavFile(1.25)],
    ["WAV with the longer format", wavOf("RIFF", wavFormat(true), second)],
    ["WAV with a chunk of odd size first", wavOf("RIFF", list, wavFormat(), second)],
    [
      "RF64, with more behind its sound",
      wavOf("RF64", sizes(16182, 16000), wavFormat(), [...second, 0xffffffff], list),
    ],
    ["RF64 never finished", wavOf("RF64", sizes(0, 0), wavFormat(), [...second, 0xffffffff])],
    ["MP3 with padding", mp3Raw(0xfffb9200, 418, 77)],
    ["MP3 at 48 kHz", mp3Raw(0xfffb9400, 384, 77)],
    ["MP3 at 32 kHz", mp3Raw(0xfffb9800, 576, 77)],
    ["MP3 at 22.05 kHz", mp3Raw(0xfff38000, 208, 77)],
    ["MP3 at 24 kHz", mp3Raw(0xfff38400, 192, 77)],
    ["MP3 at 16 kHz", mp3Raw(0xfff38800, 288, 77)],
    ["MP3 at 11.025 kHz", mp3Raw(0xffe38000, 417, 77)],
    ["MP3 at 12 kHz", mp3Raw(0xffe38400, 384, 77)],
    ["MP3 at 8 kHz", mp3Raw(0xffe38800, 576, 77)],
    ["MP3 with facts, mono", noted(0xfffb90c0, 417, 21)],
    ["MP3 with facts, 22.05 kHz", noted(0xfff38000, 208, 21)],
    ["MP3 with facts, 22.05 kHz mono", noted(0xfff380c0, 208, 13)],
    ["M4A with a size of 64 bits", m4aBoxes({ seconds: 3, wide: true })],
    [
      "M4A with a short table of sizes",
      m4aBoxes({
        seconds: 3,
        sizes: { type: "stz2", data: Buffer.concat([words(0, 8, 150), Buffer.alloc(150, 4)]) },
      }),
    ],
    [
      "M4A whose sound waits, then starts late",
      m4aBoxes({ seconds: 3, edits: edits([500, -1], [250, -1], [3000, 4800]) }),
    ],
    [
      "M4A in pieces with a gap",
      m4aBoxes({ fragments: [{ count: 50 }, { count: 50, time: words(0, 96_000) }] }),
    ],
    [
      "M4A in pieces with a gap, in 64 bits",
      m4aBoxes({ fragments: [{ count: 50 }, { count: 50, time: words(2 ** 24, 0, 96_000) }] }),
    ],
    [
      "M4A in pieces with their own sample length",
      m4aBoxes({ fragments: [{ count: 50, head: words(0x020008, 1, 480) }] }),
    ],
    [
      "M4A in pieces with that behind other facts",
      m4aBoxes({ fragments: [{ count: 50, head: words(0x00000b, 1, 0, 0, 1, 480) }] }),
    ],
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
    ["MP3 with 64 KB of zeros inside", Buffer.concat([quiet, Buffer.alloc(65_000), loud])],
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

  const many = 2 ** 31;
  const claiming = (type: "stsz" | "stz2", ...data: Buffer[]) =>
    m4aBoxes({ seconds: 3, claimsSamples: many, sizes: { type, data: Buffer.concat(data) } });
  it("M4A that claims two billion samples of one size has what the file can hold", async () => {
    const bytes = claiming("stsz", words(0, 100, many));
    const found = await factsOf(bytes);
    if (!("seconds" in found)) throw new Error("no length");
    expect(found.seconds).toBeCloseTo(Math.floor(bytes.length / 100) * 0.02, 6);
  });

  it("M4A whose table of sizes is shorter than it says is damaged", async () => {
    for (const file of [
      claiming("stsz", words(0, 0, many), Buffer.alloc(600)),
      claiming("stz2", words(0, 16, many), Buffer.alloc(300)),
    ])
      expect(await factsOf(file)).toMatchObject({ code: "import.damaged" });
  });

  it("M4A in pieces: those of another track don't count", async () => {
    const file = m4aBoxes({ fragments: [{ count: 50 }, { count: 90, head: words(0x020000, 7) }] });
    expect(await factsOf(file)).toEqual({ kind: "audio", seconds: 1 });
  });

  it("MP3 whose rate or channels change partway is refused, not cut short there", async () => {
    const [stereo, mono, faster] = [0xfffb9000, 0xfffb90c0, 0xfffb9400];
    const frames = (head: number, n = 200) => mp3Raw(head, head === faster ? 384 : 417, n);
    for (const parts of [
      [frames(mono), frames(stereo)],
      [frames(stereo), frames(mono)],
      [frames(stereo), frames(faster)],
      [frames(stereo), frames(faster, 3), frames(stereo)],
      [frames(stereo), Buffer.alloc(100_000), frames(faster)],
    ])
      expect(await factsOf(Buffer.concat(parts))).toMatchObject({
        code: "import.unreadableSound",
        why: expect.stringContaining("changes partway"),
      });
    // two frames that look like it are damage
    const damage = Buffer.concat([
      frames(stereo),
      frames(faster, 2),
      Buffer.alloc(99),
      frames(stereo),
    ]);
    expect(await factsOf(damage)).toEqual({ kind: "audio", seconds: (400 * 1152) / 44100 });
  });

  it("MP3 that breaks off all the time is given up on", async () => {
    const one = Buffer.concat([mp3Frame(32), mp3Frame(32), Buffer.alloc(9, 0xff)]);
    const file = (n: number) => Buffer.concat(Array<Buffer>(n).fill(one));
    expect(await factsOf(file(4900))).toMatchObject({ kind: "audio" });
    expect(await factsOf(file(5100))).toMatchObject({ code: "import.damaged" });
  });

  it("MP3 plays on after a break of any length", async () => {
    for (const n of [70_000, 1_000_000]) {
      const file = Buffer.concat([mp3File(77), Buffer.alloc(n), mp3File(23)]);
      expect(await factsOf(file)).toEqual({ kind: "audio", seconds: (100 * 1152) / 44100 });
    }
  });

  it("RF64 without its real sizes first is damaged, as the library says", async () => {
    const file = wavOf("RF64", wavFormat(), second);
    expect(await factsOf(file)).toMatchObject({ code: "import.damaged" });
    await expect(byLibrary(file)).rejects.toThrow("ds64");
  });

  it("WAV without sound is refused, whatever stands behind", async () => {
    const file = wavOf("RIFF", wavFormat(), ["data", Buffer.alloc(0)], list);
    expect(await factsOf(file)).toMatchObject({ code: "import.damaged" });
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
    // half a second's wait before it leaves Apple's note as it is
    const edits = words(0, 2, 500, 0xffffffff, 0x10000, 3000, 0, 0x10000);
    expect(await factsOf(m4aBoxes({ seconds: 3, leadIn: 2112, apple: true, edits }))).toEqual({
      kind: "audio",
      seconds: 3.5,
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

  // The library makes objects of what a file claims, so each of these, grown to a MB or some, took
  // it 1 to 3 GB. What is claimed twice here is refused at any size.
  const words = (...n: number[]) => Buffer.concat(n.map(u32));
  const STBL = ["moov", "trak", "mdia", "minf", "stbl"];
  const plain = m4aBoxes({ seconds: 3 });
  const pieces = m4aBoxes({ fragments: [{ count: 50 }, { count: 50 }] });
  /** A movie's note of `size` bytes: the length its text claims to have, and what follows. */
  const noted = (type: string, claims: number, rest = 0) =>
    box(
      "ilst",
      box(type, words(claims + 16), Buffer.from("data"), words(1, 0), Buffer.alloc(rest)),
    );
  const meta = (...items: Buffer[]) => box("meta", u32(0), box("hdlr", Buffer.alloc(25)), ...items);
  /** `more`: put behind the table; null: the same table again. */
  const places = (rows: number, room: number, more: Buffer | null = Buffer.alloc(0)) => {
    const one = box("tfra", words(0, 1, 0, rows), Buffer.alloc(room));
    const table = Buffer.concat([one, more ? (more.length > 0 ? box("free", more) : more) : one]);
    // the last four bytes say where it starts
    return Buffer.concat([pieces, box("mfra", table), box("free", u32(table.length + 8 + 12))]);
  };
  it.each([
    ["a table twice", putInto(plain, STBL, box("stco", words(0, 1, 0)))],
    ["places of both sizes", putInto(plain, STBL, box("co64", words(0, 1, 0, 0)))],
    [
      "sizes of both kinds",
      putInto(plain, STBL, box("stz2", words(0, 8, 150), Buffer.alloc(150, 4))),
    ],
    ["two sets of tables", putInto(plain, STBL.slice(0, 4), box("stbl"))],
    [
      "a table that reaches into the next",
      putInto(
        plain,
        STBL,
        Buffer.concat([box("ctts", words(0, 2, 1, 0)), box("free", words(1, 0))]),
      ),
    ],
    [
      "a table that reaches out of its parent",
      putInto(plain, STBL, Buffer.concat([u32(999), Buffer.from("ctts"), words(0, 0)])),
    ],
    [
      "three million and one runs",
      putInto(plain, STBL, box("ctts", words(0, 3e6 + 1), Buffer.alloc(24e6 + 8))),
    ],
    [
      "millions of samples of half a byte",
      m4aBoxes({
        seconds: 3,
        sizes: {
          type: "stz2",
          data: Buffer.concat([words(0, 4, 2 ** 23 + 2), Buffer.alloc(2 ** 22 + 1)]),
        },
      }),
    ],
    ["tables inside its description", putInto(plain, [...STBL, "stsd", "mp4a"], box("stbl"))],
    [
      "more descriptions than it holds",
      Buffer.from(
        plain.toString("latin1").replace("stsd\0\0\0\0\0\0\0\x01", "stsd\0\0\0\0\0\0\0\x02"),
        "latin1",
      ),
    ],
    ["tables beside them", putInto(plain, STBL.slice(0, 4), box("dinf", box("stbl")))],
    ["tables in a lock", putInto(plain, STBL.slice(0, 3), box("sinf", box("stbl")))],
    ["a table in a fragment", putInto(pieces, ["moof", "traf"], box("stco", words(0, 0)))],
    [
      "fragments that together claim more samples than it has bytes",
      m4aBoxes({ fragments: Array(200).fill({ count: 300 }) }),
    ],
    [
      "millions of samples of half a byte in a file of as many bytes",
      Buffer.concat([
        m4aBoxes({
          seconds: 3,
          sizes: {
            type: "stz2",
            data: Buffer.concat([words(0, 4, 2 ** 23 + 2), Buffer.alloc(2 ** 22 + 1)]),
          },
        }),
        Buffer.alloc(2 ** 23),
      ]),
    ],
    ["a fragment of 49 MB", putInto(pieces, ["moof"], box("free", Buffer.alloc(49 * 2 ** 20)))],
    ["an index of 49 MB", putInto(plain, ["moov"], box("free", Buffer.alloc(49 * 2 ** 20)))],
    ["a list of places of 49 MB", places(1, 11, Buffer.alloc(49 * 2 ** 20))],
    ["two tables of places with too many together", places(1.6e6, 1.6e6 * 11, null)],
    ["a track in a fragment", putInto(pieces, ["moof"], box("trak"))],
    ["titles in a fragment", putInto(pieces, ["moof"], box("udta"))],
    ["a track among the titles", putInto(plain, ["moov"], box("udta", meta(box("trak"))))],
    ["tables of places that overlap", places(2, 11)],
    [
      "a fragment's sizes that reach out of their run",
      putInto(pieces, ["moof", "traf"], box("trun", words(0x200, 9))),
    ],
    [
      "titles that claim the same text",
      putInto(
        plain,
        ["moov"],
        box("udta", ...Array<Buffer>(200).fill(box("\u00a9nam", words(0xffff0000)))),
      ),
    ],
    ["a note that claims 9 MB", putInto(plain, ["moov"], box("udta", meta(noted("desc", 9e6))))],
    ["the same outside the titles", putInto(plain, ["moov"], meta(noted("desc", 9e6)))],
    [
      "keys that aren't there",
      putInto(plain, ["moov"], box("udta", meta(box("keys", words(0, 9))))),
    ],
  ])("an M4A with %s is refused", async (_name, bytes) => {
    // what a hostile file repeats must not depend on the size of this one
    expect(await mediaFacts(inMemory(bytes).file, bytes.length)).toMatchObject({
      code: "import.damaged",
    });
  });

  it("an M4A with all that in its place comes in", async () => {
    const cover = box("covr", box("data", words(13, 0), Buffer.alloc(9_000_000)));
    for (const bytes of [
      putInto(
        plain,
        STBL,
        Buffer.concat([box("ctts", words(0, 1, 150, 0)), box("stss", words(0, 0))]),
      ),
      putInto(plain, ["moov"], box("udta", meta(box("ilst", cover), noted("desc", 4000, 4000)))),
      putInto(plain, ["moov"], box("udta", box("\u00a9nam", words(0x40000), Buffer.from("name")))),
      putInto(plain, ["moov", "trak"], box("udta", meta(noted("desc", 9e6)))),
    ])
      expect(await mediaFacts(inMemory(bytes).file, bytes.length)).toEqual({
        kind: "audio",
        seconds: 3,
      });
    const whole = places(1, 11);
    expect(await mediaFacts(inMemory(whole).file, whole.length)).toEqual({
      kind: "audio",
      seconds: 2,
    });
  });

  it("an M4A of 10 hours whose packets each have a length of their own comes in", async () => {
    // times copied from milliseconds: 21, 21, 22 of them, written in 1/48,000
    const packets = 1_687_500;
    const lasts = box(
      "stts",
      words(0, packets),
      Buffer.alloc(packets * 8, words(1, 1008, 1, 1008, 1, 1056)),
    );
    const file = m4aBoxes({ seconds: 3, sizes: { type: "stsz", data: words(0, 4, packets) } });
    file.write("free", file.indexOf("stts"));
    const long = putInto(file, STBL, lasts);
    expect(await mediaFacts(inMemory(long).file, long.length)).toEqual({
      kind: "audio",
      seconds: 36_000,
    });
  });

  it("an M4A of 10 hours in fragments of 4 seconds comes in", async () => {
    const [hours, samples, body] = [10, 200, 96_000]; // of 960 each, at 192 kbit/s
    const count = (hours * 3600) / 4;
    const head = m4aBoxes({ fragments: [] });
    const start = head.subarray(0, head.length - 8);
    const whole = m4aBoxes({ fragments: [{ count: samples, table: true }] });
    const one = Buffer.concat([
      whole.subarray(start.length, whole.length - 8),
      u32(body + 8),
      Buffer.from("mdat"),
    ]);
    const each = one.length + body;
    const size = start.length + count * each;
    const file: OpenFile = {
      ...inMemory(start).file,
      read: async (into, at) => {
        into.fill(0);
        if (at < start.length) start.copy(into, 0, at);
        const first = Math.max(0, Math.floor((at - start.length) / each));
        for (let n = first; n < count; n++) {
          const place = start.length + n * each - at;
          if (place >= into.length) break;
          if (place > -one.length) one.copy(into, Math.max(0, place), Math.max(0, -place));
        }
        return Math.min(into.length, size - at);
      },
    };
    expect(await mediaFacts(file, size)).toEqual({ kind: "audio", seconds: hours * 3600 });
  });

  it("an MP3 of many hours without a count is gone through to its end", async () => {
    // 1.15 GB: half of its frames, all at the end, are small
    const [high, low, half] = [mp3Frame(320), mp3Frame(32), 1_000_000];
    const middle = high.length * half;
    const size = middle + low.length * half;
    const file: OpenFile = {
      ...inMemory(low).file,
      read: async (into, start) => {
        const n = Math.min(into.length, size - start);
        for (let done = 0; done < n; ) {
          const at = start + done;
          const [frame, from] = at < middle ? [high, at] : [low, at - middle];
          done += frame.copy(into, done, from % frame.length, (from % frame.length) + n - done);
        }
        return n;
      },
    };
    expect(await mediaFacts(file, size)).toEqual({
      kind: "audio",
      seconds: (2 * half * 1152) / 44100,
    });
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
  }, 20_000);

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
