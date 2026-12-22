import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacket,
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
  mp3File,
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
      let reads = 0;
      const { file } = inMemory(bytes);
      const fails: OpenFile = {
        ...file,
        read: async (into, at) => {
          if (reads++ > 0 || bytes.length < 200)
            throw Object.assign(new Error("gone"), { code: "EIO" });
          return file.read(into, at);
        },
      };
      await expect(mediaFacts(fails, bytes.length)).rejects.toMatchObject({ code: "EIO" });
    }
  });
});
