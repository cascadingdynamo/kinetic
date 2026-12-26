/** Which bytes of a sound main gives a page that asks: untrusted asks, and files that change. */
import {
  appendFileSync,
  type BigIntStats,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { type FileHandle, open, readlink } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BadSoundsError, ExportMix } from "../../src/host/export-mix.js";
import type { LoadedProject } from "../../src/main/project-folder.js";
import { exportSounds, WaveformFiles } from "../../src/main/waveform-files.js";
import { MAX_SOUND_PIECE } from "../../src/shared/sound-piece.js";
import { SoundFiles } from "../../src/shared/sound-reader.js";
import { exportSoundProblems } from "../../src/shared/sound-words.js";
import { m4aBoxes, wavFormat, wavOf } from "../helpers/media-files.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { soundWorker, wavFile } from "../helpers/sound-bytes.js";

/** The step of the disk's times in ns, where a test sets one: Windows' clock moves every 15.6 ms. */
const clock = vi.hoisted(() => ({ step: 0n }));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  const coarse = (s: BigIntStats) => {
    if (clock.step === 0n) return s;
    s.mtimeNs -= s.mtimeNs % clock.step;
    s.ctimeNs -= s.ctimeNs % clock.step;
    return s;
  };
  return {
    ...fs,
    readlink: vi.fn(fs.readlink),
    stat: async (path: string, how: { bigint: true }) => coarse(await fs.stat(path, how)),
    open: vi.fn(async (path: string, flags?: number) => {
      const handle = await fs.open(path, flags);
      const stat = handle.stat.bind(handle);
      return Object.assign(handle, {
        stat: async (how: { bigint: true }) => coarse(await stat(how)),
      });
    }),
  };
});

const hostile = m4aBoxes({ fragments: Array(190).fill({ count: 2 ** 20 }) });
/** 5000 bytes. */
const SOUND = wavFile(2478);
/** Another sound of that size. */
const OTHER = wavFile(1239, { channels: 2 });
const SECONDS = 2478 / 8000;
let home: string;
let root: string;
let file: string;
let files: WaveformFiles;
beforeEach(() => {
  home = realTempDir("kinetic-sound-");
  root = join(home, "project");
  mkdirSync(join(root, "audio"), { recursive: true });
  file = join(root, "audio", "tone.wav");
  writeFileSync(file, SOUND);
  files = new WaveformFiles();
});
afterEach(() => {
  vi.restoreAllMocks();
  clock.step = 0n;
  rmSync(home, { recursive: true, force: true });
});

/** Makes the file that long, all of it sound. */
const grow = (size: number) => {
  const head = Buffer.from(SOUND.subarray(0, 44));
  head.writeUInt32LE(size - 8, 4);
  head.writeUInt32LE(size - 44, 40);
  writeFileSync(file, head);
  truncateSync(file, size);
};
const tokenOf = async (path = file, of = files) =>
  (await of.refresh(new Map([["tone", path]]))).tone as string;
const ask = (token: unknown, position: unknown, length: unknown) =>
  files.piece(root, token, position, length);

describe("a piece of a sound", () => {
  it("is exactly the bytes asked for, with the file's size", async () => {
    const token = await tokenOf();
    const piece = await ask(token, 1200, 300);
    expect(piece).toEqual({
      size: 5000,
      seconds: SECONDS,
      format: "WAV",
      track: 0,
      bytes: new Uint8Array(SOUND.subarray(1200, 1500)),
    });
    expect(await ask(token, 0, 0)).toEqual({
      size: 5000,
      seconds: SECONDS,
      format: "WAV",
      track: 0,
      bytes: new Uint8Array(),
    });
    expect(await ask(token, 4999, 1)).toMatchObject({ size: 5000 });
  });

  it("has no limit on the size of the file, unlike the waveform", async () => {
    grow(300_000_000);
    const token = await tokenOf();
    expect(await files.key(token)).toEqual({ reason: "size" });
    expect(await ask(token, 299_999_990, 10)).toMatchObject({
      size: 300_000_000,
      seconds: (300_000_000 - 44) / 16_000,
      bytes: new Uint8Array(10),
    });
  });

  it.each([
    ["before the file", -1, 10],
    ["past its end", 4999, 2],
    ["far past its end", Number.MAX_SAFE_INTEGER, 1],
    ["of a negative length", 10, -5],
    ["at part of a byte", 0.5, 1],
    ["at no number", Number.NaN, 1],
    ["without end", 0, Number.POSITIVE_INFINITY],
    ["at a text", "0", 1],
    ["of a big integer", 0, 1n],
    ["of nothing", 0, undefined],
  ])("%s is refused", async (_, position, length) => {
    expect(await ask(await tokenOf(), position, length)).toEqual({ reason: "read" });
  });

  it("of a WAV holds only its format and its sound, not its notes or what stands behind", async () => {
    const notes: [string, Buffer] = ["LIST", Buffer.from("INFOINAM\x03\0\0\0abc", "latin1")];
    const second: [string, Buffer] = ["data", Buffer.alloc(16_000, 1)];
    const half: [string, Buffer] = ["data", Buffer.alloc(8000, 2)];
    const only = wavOf("RIFF", wavFormat(), second);
    writeFileSync(
      file,
      Buffer.concat([
        wavOf("RIFF", notes, notes, wavFormat(), notes, second, notes, half),
        Buffer.from("more"),
      ]),
    );
    const token = await tokenOf();
    const piece = await ask(token, 12, only.length - 12);
    expect(piece).toMatchObject({ size: only.length, seconds: 1 });
    if (!piece || !("bytes" in piece)) throw new Error("no piece");
    expect(Buffer.from(piece.bytes).equals(only.subarray(12))).toBe(true);
  });

  it("of an M4A comes with the lead-in that its length is without, and who gives it", async () => {
    const m4a = async (apple: boolean) => {
      writeFileSync(file, m4aBoxes({ seconds: 3, leadIn: 2112, apple }));
      return ask(await tokenOf(), 0, 0);
    };
    const facts = { size: expect.any(Number), format: "M4A", track: 0, bytes: new Uint8Array() };
    expect(await m4a(true)).toEqual({ ...facts, seconds: 3, noted: 2112 / 48_000 });
    expect(await m4a(false)).toEqual({ ...facts, seconds: 3, edited: true });
  });

  it("is at most a megabyte, whatever the file holds", async () => {
    grow(MAX_SOUND_PIECE * 2);
    const token = await tokenOf();
    expect(await ask(token, 0, MAX_SOUND_PIECE)).toHaveProperty("bytes.length", MAX_SOUND_PIECE);
    expect(await ask(token, 0, MAX_SOUND_PIECE + 1)).toEqual({ reason: "read" });
  });

  it("needs a token this project has now: no path, asset id or other project's token", async () => {
    const token = await tokenOf();
    const other = new WaveformFiles();
    const foreign = join(home, "other.wav");
    writeFileSync(foreign, SOUND);
    const theirs = await tokenOf(foreign, other);
    for (const wrong of [file, "tone", "", theirs, undefined, null, 7, {}, [token], "__proto__"])
      expect(await ask(wrong, 0, 1)).toEqual({ reason: "changed" });
  });

  it("is refused for a file the project's read couldn't open", async () => {
    const { tone } = await files.refresh(new Map([["tone", { denied: "x" }]]));
    expect(await ask(tone, 0, 1)).toEqual({ reason: "read" });
  });
});

describe("a file that isn't a sound Kinetic can read", () => {
  it.each<[string, Buffer]>([
    ["text", Buffer.from("not a sound\n".repeat(400))],
    ["Ogg", Buffer.concat([Buffer.from("OggS\0\x02"), Buffer.alloc(4000)])],
    ["a WAV without sound", wavFile(0)],
    ["an M4A of a few KB that claims 200 million samples", hostile],
  ])("%s: no piece of it goes out, and it is checked once", async (_, bytes) => {
    writeFileSync(file, bytes);
    const token = await tokenOf();
    expect(await ask(token, 0, 0)).toEqual({ reason: "read" });
    const opened = await open(file);
    const spy = vi.spyOn(Object.getPrototypeOf(opened) as FileHandle, "read");
    expect(await ask(token, 0, 1)).toEqual({ reason: "read" });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    await opened.close();
  });
});

describe("a file that isn't the same one any more", () => {
  it.each<[string, () => void]>([
    ["rewritten", () => writeFileSync(file, OTHER)],
    ["longer", () => appendFileSync(file, "more")],
    ["shorter", () => truncateSync(file, 4000)],
    [
      "replaced by one with its size and time",
      () => {
        const { atime, mtime } = statSync(file);
        writeFileSync(`${file}.new`, OTHER);
        utimesSync(`${file}.new`, atime, mtime);
        renameSync(`${file}.new`, file);
      },
    ],
  ])("%s: changed, and its new token reads it", async (_, change) => {
    const token = await tokenOf();
    change();
    expect(await ask(token, 0, 10)).toEqual({ reason: "changed" });
    const now = await tokenOf();
    expect(await ask(now, 0, 10)).toMatchObject({
      bytes: new Uint8Array(readFileSync(file).subarray(0, 10)),
    });
    expect(await ask(token, 0, 10)).toEqual({ reason: "changed" });
  });

  it("written to while it is read: changed", async () => {
    const token = await tokenOf();
    const handle = await open(file);
    const proto = Object.getPrototypeOf(handle) as FileHandle;
    await handle.close();
    const read = proto.read;
    const spy = vi.spyOn(proto, "read").mockImplementationOnce(async function (
      this: FileHandle,
      ...asked: unknown[]
    ) {
      const got = await (read as (...a: unknown[]) => Promise<unknown>).apply(this, asked);
      appendFileSync(file, "more");
      return got as never;
    });
    expect(await ask(token, 0, 10)).toEqual({ reason: "changed" });
    spy.mockRestore();
  });

  /** `instead` of the next read of any open file. */
  async function nextRead(instead: (read: () => Promise<unknown>) => Promise<unknown>) {
    const handle = await open(file);
    const proto = Object.getPrototypeOf(handle) as FileHandle;
    await handle.close();
    const { read } = proto;
    return vi.spyOn(proto, "read").mockImplementationOnce(function (
      this: FileHandle,
      ...asked: unknown[]
    ) {
      return instead(() =>
        (read as (...a: unknown[]) => Promise<unknown>).apply(this, asked),
      ) as never;
    });
  }

  it("written to while it is checked: changed, not a file that is no sound", async () => {
    writeFileSync(file, "not a sound yet\n".repeat(400));
    const token = await tokenOf();
    const spy = await nextRead(async (read) => {
      const got = await read();
      appendFileSync(file, "more");
      return got;
    });
    expect(await ask(token, 0, 10)).toEqual({ reason: "changed" });
    spy.mockRestore();
  });

  it.each([
    ["EIO", "unavailable"],
    ["EACCES", "denied"],
    ["EPERM", "denied"],
  ])("%s while it is checked isn't remembered as the file's own fault", async (code, reason) => {
    const token = await tokenOf();
    const spy = await nextRead(() => Promise.reject(Object.assign(new Error(file), { code })));
    expect(await ask(token, 0, 10)).toEqual({ reason });
    spy.mockRestore();
    expect(await ask(token, 0, 10)).toMatchObject({ size: 5000 });
  });

  it("reports denied access opening a file after a successful stat", async () => {
    const token = await tokenOf();
    vi.mocked(open).mockRejectedValueOnce(Object.assign(new Error(file), { code: "EACCES" }));
    expect(await ask(token, 0, 0)).toEqual({ reason: "denied" });
  });

  it("reports denied access while checking a link without sending its path", async () => {
    const token = await tokenOf();
    expect(await ask(token, 0, 0)).toMatchObject({ size: 5000 });
    vi.mocked(readlink).mockRejectedValueOnce(Object.assign(new Error(file), { code: "EPERM" }));
    expect(await ask(token, 44, 2)).toEqual({ reason: "denied" });
  });

  it("keeps a permission failure on the samples after a successful header check", async () => {
    const token = await tokenOf();
    expect(await ask(token, 0, 0)).toMatchObject({ size: 5000 });
    await nextRead(() => Promise.reject(Object.assign(new Error(file), { code: "EACCES" })));
    expect(await ask(token, 44, 2)).toEqual({ reason: "denied" });
  });

  it.each(["open", "header", "later read", "link outside"])(
    "stops the mix and advises retry after losing access (%s)",
    async (failure) => {
      writeFileSync(file, wavFile(4 * 48_000, { rate: 48_000, channels: 2 }));
      const token = await tokenOf();
      const source = new SoundFiles((_, at, n) => ask(token, at, n), soundWorker);
      const length = 4 * 48_000;
      const item = {
        clipId: "c",
        asset: "tone",
        start: 0,
        end: length,
        contentStart: 0,
        volume: 1,
      };
      const mix = new ExportMix({ items: [item], start: 0, length }, source);
      try {
        const diskError = Object.assign(new Error(file), { code: "EIO" });
        const read = async () => {
          if (failure === "open") vi.mocked(open).mockRejectedValueOnce(diskError);
          if (failure === "header") await nextRead(() => Promise.reject(diskError));
          await mix.open();
          expect(await mix.next(length)).not.toBeNull();
          if (failure === "later read") await nextRead(() => Promise.reject(diskError));
          if (failure === "link outside")
            vi.mocked(readlink).mockResolvedValueOnce(join(home, "outside"));
          while (await mix.next(length));
        };
        const error = await read().catch((e: unknown) => e);
        expect.assert(error instanceof BadSoundsError);
        for (const job of ["export", "measure"] as const) {
          const assets = [{ id: "tone", path: "audio/tone.wav" }];
          const [problem] = exportSoundProblems(assets, error.sounds, 30, job);
          expect(problem?.message).toContain("audio/tone.wav");
          expect(problem?.message).toContain(`${job} again`);
          expect(problem?.message).not.toContain(home);
          expect(problem?.message).not.toMatch(/replace/i);
        }
        if (failure === "open" || failure === "header") await mix.open();
      } finally {
        mix.close();
      }
    },
  );

  it("gone: missing", async () => {
    const token = await tokenOf();
    rmSync(file);
    expect(await ask(token, 0, 10)).toEqual({ reason: "missing" });
    rmSync(join(root, "audio"), { recursive: true });
    expect(await ask(token, 0, 10)).toEqual({ reason: "missing" });
  });

  it("a folder in its place isn't read", async () => {
    const token = await tokenOf();
    rmSync(file);
    mkdirSync(file);
    expect(await ask(token, 0, 0)).toHaveProperty("reason");
  });
});

describe.skipIf(process.platform === "win32")("links", () => {
  it("one inside the project is followed", async () => {
    const link = join(root, "link.wav");
    symlinkSync("audio/tone.wav", link);
    expect(await ask(await tokenOf(link), 0, 4)).toMatchObject({ size: 5000 });
  });

  it("one that leads outside isn't, even when its token was made of the file outside", async () => {
    const outside = join(home, "secret.wav");
    writeFileSync(outside, SOUND);
    rmSync(file);
    symlinkSync(outside, file);
    expect(await ask(await tokenOf(), 0, 6)).toEqual({ reason: "read" });
    // the folder on the way, too
    rmSync(join(root, "audio"), { recursive: true });
    mkdirSync(join(home, "elsewhere"));
    writeFileSync(join(home, "elsewhere", "tone.wav"), SOUND);
    symlinkSync(join(home, "elsewhere"), join(root, "audio"));
    expect(await ask(await tokenOf(), 0, 6)).toEqual({ reason: "read" });
  });
});

describe("when it is over", () => {
  it("gives nothing after the project closed, not even what was being read", async () => {
    const token = await tokenOf();
    const late = ask(token, 0, 100);
    files.close();
    expect(await late).toBeNull();
    expect(await ask(token, 0, 1)).toBeNull();
  });

  it("reads one piece of a disk at a time, and the others wait their turn", async () => {
    const token = await tokenOf();
    const handle = await open(file);
    const proto = Object.getPrototypeOf(handle) as FileHandle;
    await handle.close();
    const { read } = proto;
    let [now, most] = [0, 0];
    const spy = vi.spyOn(proto, "read").mockImplementation(async function (
      this: FileHandle,
      ...asked: unknown[]
    ) {
      most = Math.max(most, ++now);
      await new Promise((go) => setTimeout(go, 1));
      now--;
      return (read as (...a: unknown[]) => Promise<never>).apply(this, asked);
    });
    const many = await Promise.all(Array.from({ length: 50 }, (_, i) => ask(token, i, 1)));
    spy.mockRestore();
    expect(many.map((p) => p && "bytes" in p && p.bytes[0])).toEqual([...SOUND.subarray(0, 50)]);
    expect(most).toBe(1);
    const late = Array.from({ length: 50 }, () => ask(token, 0, 1));
    files.close();
    expect(await Promise.all(late)).toEqual(Array(50).fill(null));
  });
});

describe("the sounds of an export", () => {
  const project = () =>
    ({
      dir: root,
      problems: [],
      json: {
        assets: [
          { id: "tone", type: "audio", path: "audio/tone.wav" },
          { id: "logo", type: "image", path: "logo.png" },
          { id: "gone", type: "audio", path: "audio/gone.wav" },
        ],
      },
      assetFiles: new Map([
        ["tone", file],
        ["logo", file],
      ]),
    }) as unknown as LoadedProject;

  it("are asked for by asset id, and only sounds of its own copy", async () => {
    const sounds = await exportSounds(project(), 30_000);
    expect(await sounds.piece("tone", 0, 4, 30_000)).toMatchObject({
      size: 5000,
      seconds: SECONDS,
      bytes: new Uint8Array(Buffer.from("RIFF")),
    });
    for (const wrong of ["logo", "gone", "other", file, undefined, 3, "__proto__", "constructor"])
      expect(await sounds.piece(wrong, 0, 4, 30_000)).toEqual({ reason: "missing" });
    sounds.close();
    expect(await sounds.piece("tone", 0, 4, 30_000)).toBeNull();
  });

  it("are the files as they were when it started", async () => {
    const sounds = await exportSounds(project(), 30_000);
    writeFileSync(file, OTHER);
    expect(await sounds.piece("tone", 0, 4, 30_000)).toEqual({ reason: "changed" });
  });

  it("aren't taken for others of the same size written within one step of the clock", async () => {
    clock.step = 15_625_000n;
    for (let round = 0; round < 5; round++) {
      writeFileSync(file, SOUND);
      const sounds = await exportSounds(project(), 30_000);
      writeFileSync(file, OTHER);
      expect(await sounds.piece("tone", 0, 4, 30_000)).toEqual({ reason: "changed" });
    }
  });
});
