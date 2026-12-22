/** HEIC photos (#436). The fixtures are four colors drawn and saved by macOS: 64 x 48, or
    1024 x 768 in tiles with a preview; `turned` has a made-up place and camera in it. */
import type { ChildProcess } from "node:child_process";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { OperationCall, Refusal } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type FileIo, REAL_IO } from "../../src/main/atomic-file.js";
import { type ConvertHeic, systemHeic } from "../../src/main/heic.js";
import { type ImportOptions, importFiles } from "../../src/main/import-files.js";
import { heicFacts } from "../../src/main/media-header.js";
import { applyProjectBatch } from "../../src/main/project-write.js";
import { agentWordProblems } from "../agent-words.js";
import { box, ftyp, jpegFile, pngFile, u16, u32 } from "../helpers/media-files.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const fixture = (name: string) =>
  readFileSync(join(import.meta.dirname, "../fixtures/heic", `${name}.heic`));
const TURNED = fixture("turned");

let root: string;
let dir: string;
let temp: string;
beforeEach(() => {
  root = realTempDir("kinetic-heic-test-");
  dir = join(root, "project");
  temp = join(root, "temp");
  for (const d of [dir, temp, join(root, "from")]) mkdirSync(d);
  for (const name of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(name, temp);
  const project = { schemaVersion: 3, name: "Test", width: 100, height: 100, fps: 30 };
  const rest = { durationFrames: 30, background: "#000000", assets: [], tracks: [] };
  writeFileSync(join(dir, "project.json"), JSON.stringify({ ...project, ...rest }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

const source = (name: string, bytes: Buffer = TURNED) => {
  const path = join(root, "from", name);
  writeFileSync(path, bytes);
  return path;
};
const write = async (calls: OperationCall[]): Promise<Refusal | null> => {
  const r = await applyProjectBatch(dir, calls);
  return "problem" in r ? (r.refusal ?? { code: "test.refused", message: r.reason }) : null;
};
const bring = (files: string[], o: Partial<ImportOptions> = {}) =>
  importFiles({ dir, files, write, ...o });
const copies = () =>
  existsSync(join(dir, "assets/images")) ? readdirSync(join(dir, "assets/images")).sort() : [];
const assets = () => JSON.parse(readFileSync(join(dir, "project.json"), "utf8")).assets;
/** A converter that leaves these bytes, as sips does for `turned`. */
const giving =
  (bytes: Buffer | null): ConvertHeic =>
  async (_from, to) => {
    if (bytes) writeFileSync(to, bytes);
  };
const GOOD = jpegFile(64, 48, 6);

describe("a HEIC photo", () => {
  it("is refused where the system can't convert it, with what would work", async () => {
    const r = await bring([source("photo.heic")], { heic: null });
    expect(r).toMatchObject({ ok: false, refusal: { code: "import.heic" } });
    if (r.ok) return;
    expect(r.refusal.message).toContain("only on a Mac. Save it as JPEG, then import that.");
    expect(copies()).toEqual([]);
    expect(systemHeic("win32")).toBeNull();
    expect(systemHeic("linux")).toBeNull();
  });

  it("comes in as a JPEG, whatever it is called; the converter sees only our own copy", async () => {
    const names = ["-o photo.HEIC", "wrong.jpg", "no ending", "a.b.heif", "$(x) 'q' é.heic"];
    const seen: string[] = [];
    const files = names.map((n) => source(n));
    const r = await bring(files, { heic: giving(GOOD), places: files });
    expect(r).toMatchObject({ ok: true, refused: [] });
    // the same photo under five names is one asset
    expect(copies()).toEqual(["-o photo.jpg"]);
    expect(assets()).toHaveLength(1);
    if (r.ok) expect(r.files[0]).toMatchObject({ width: 48, height: 64, kind: "image" });

    // each converted a little different, so each is an asset
    for (const [i, file] of files.entries()) {
      const heic: ConvertHeic = async (from, to, format) => {
        expect(format).toBe("jpeg");
        expect(readFileSync(from)).toEqual(TURNED);
        seen.push(from, to);
        writeFileSync(to, jpegFile(64, 40 + i, 6));
      };
      expect(await bring([file], { heic })).toMatchObject({ ok: true });
      expect(readFileSync(file)).toEqual(TURNED);
    }
    expect(copies()).toEqual(
      ["$(x) 'q' é.jpg", "-o photo-2.jpg", "-o photo.jpg", "a.b.jpg", "no ending.jpg", "wrong.jpg"]
        .map((n) => n.normalize("NFC"))
        .sort(),
    );
    for (const path of seen) expect(basename(path)).toMatch(/^0\.(heic|jpg)$/);
    expect(readdirSync(temp)).toEqual([]);
  });

  it("imported again is the asset it was, and one in the project folder stays beside it", async () => {
    const file = join(dir, "photo.heic");
    writeFileSync(file, TURNED);
    const first = await bring([file], { heic: giving(GOOD) });
    const again = await bring([file], { heic: giving(GOOD) });
    if (!first.ok || !again.ok) throw new Error("refused");
    expect(first.files[0]).toMatchObject({ path: "assets/images/photo.jpg", already: false });
    expect(again.files[0]).toMatchObject({ asset: first.files[0]?.asset, already: true });
    expect(readFileSync(file)).toEqual(TURNED);
  });

  it("doesn't count until the result is a whole picture that fits what the photo says", async () => {
    const see = fixture("see-through");
    const bad: [string, Buffer, Buffer | null][] = [
      ["nothing", TURNED, null],
      ["an empty file", TURNED, Buffer.alloc(0)],
      ["no picture behind the notes, as sips leaves", TURNED, GOOD.subarray(0, 40)],
      ["cut at the end", TURNED, GOOD.subarray(0, -1)],
      ["another picture", TURNED, jpegFile(64, 480)],
      ["not a picture", TURNED, Buffer.from("text\xff\xd9", "latin1")],
      ["its transparency lost", see, pngFile(64, 48)],
      ["a PNG cut at the end", see, pngFile(64, 48, { alpha: true }).subarray(0, -4)],
    ];
    for (const [name, photo, result] of bad) {
      const r = await bring([source("photo.heic", photo)], { heic: giving(result) });
      expect(r, name).toMatchObject({ ok: false, refusal: { code: "import.heicFailed" } });
      if (!r.ok) expect(agentWordProblems(r.refusal.message)).toEqual([]);
      expect(copies(), name).toEqual([]);
      expect(readdirSync(temp), name).toEqual([]);
    }
  });

  it("stops on a full disk, before, during and after, and leaves nothing", async () => {
    const full = Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
    let looks = 0;
    const faults: [string, Partial<FileIo>, ConvertHeic][] = [
      ["before", { freeBytes: async () => 100 }, giving(GOOD)],
      [
        "during",
        {
          open: async (path, how) => {
            const file = await REAL_IO.open(path, how);
            return how === "new" ? { ...file, append: () => Promise.reject(full) } : file;
          },
        },
        giving(GOOD),
      ],
      ["after", { freeBytes: async () => (looks++ === 0 ? 1e12 : 100) }, giving(null)],
    ];
    for (const [name, io, heic] of faults) {
      const r = await bring([source("photo.heic"), source("b.png", pngFile(3, 3))], { heic, io });
      expect(r, name).toMatchObject({ ok: false, refusal: { code: "import.diskFull" } });
      if (!r.ok) {
        expect(r.refusal.message).toContain("Mac's own disk");
        expect(agentWordProblems(r.refusal.message)).toEqual([]);
      }
      expect(copies(), name).toEqual([]);
      expect(readdirSync(temp), name).toEqual([]);
    }
  });

  it("can be canceled while it is converted", async () => {
    const cancel = new AbortController();
    const heic: ConvertHeic = async (_from, to) => {
      writeFileSync(to, GOOD);
      cancel.abort();
    };
    const r = await bring([source("photo.heic")], { heic, signal: cancel.signal });
    expect(r).toMatchObject({ ok: false, refusal: { code: "import.canceled" } });
    expect(readdirSync(temp)).toEqual([]);
  });

  it("tells of each conversion as it starts, apart from the copying", async () => {
    const steps: string[] = [];
    const heic: ConvertHeic = async (_from, to) => {
      steps.push("convert");
      writeFileSync(to, GOOD);
    };
    const files = [source("a.png", pngFile(3, 3)), source("b.heic"), source("c.heic")];
    await bring(files, {
      heic,
      converting: (done, total) => steps.push(`${done} of ${total}`),
      progress: () => steps.push("copy"),
    });
    expect(steps.slice(0, 5)).toEqual(["1 of 3", "convert", "2 of 3", "convert", "copy"]);
    expect(new Set(steps.slice(5))).toEqual(new Set(["copy"]));
  });

  it("a JPEG named .heic is copied as it is", async () => {
    const never: ConvertHeic = () => Promise.reject(new Error("nothing to convert"));
    const r = await bring([source("photo.heic", GOOD)], { heic: never });
    expect(r).toMatchObject({ ok: true, files: [{ path: "assets/images/photo.heic" }] });
    expect(readFileSync(join(dir, "assets/images/photo.heic"))).toEqual(GOOD);
  });
});

describe("what a HEIC header says", () => {
  // in memory: thousands of real files take seconds on a busy machine
  const factsOf = (bytes: Buffer) => {
    const never = () => Promise.reject(new Error("only read"));
    const read = async (into: Uint8Array, at: number) => bytes.copy(into, 0, at);
    const file = { stamp: never, read, append: never, sync: never, close: never };
    return heicFacts(file, bytes.length);
  };
  const changed = (bytes: Buffer, at: string, change: (b: Buffer, from: number) => void) => {
    const b = Buffer.from(bytes);
    change(b, b.indexOf(at));
    return b;
  };

  it("the main picture's size as shown, transparency, and whether there are more", async () => {
    const one = { transparency: false, moving: false };
    expect(await factsOf(TURNED)).toEqual({ width: 48, height: 64, ...one });
    // its tiles and its preview are no pictures of their own
    expect(await factsOf(fixture("tiles"))).toEqual({ width: 1024, height: 768, ...one });
    expect(await factsOf(fixture("two"))).toEqual({ width: 64, height: 48, ...one, moving: true });
    const see = { width: 64, height: 48, transparency: true, moving: false };
    expect(await factsOf(fixture("see-through"))).toEqual(see);
  });

  it("counts as transparent only by an alpha picture of the main one", async () => {
    // item 1 is the main picture, 2 and 3 are others, 4 holds a transparency
    const header = (...links: [type: string, from: number, ...to: number[]][]) => {
      const items = [1, 2, 3, 4].map((id) =>
        box("infe", Buffer.from([2, 0, 0, 0]), u16(id), u16(0), Buffer.from("hvc1\0")),
      );
      const link = ([type, from, ...to]: (typeof links)[number]) =>
        box(type, ...[from, to.length, ...to].map(u16));
      const alpha = Buffer.from("urn:mpeg:hevc:2015:auxid:1\0");
      const has = [1, 2, 3].flatMap((id) => [u16(id), Buffer.from([1, 1])]);
      return Buffer.concat([
        ftyp("heic", "mif1"),
        box(
          "meta",
          u32(0),
          box("pitm", u32(0), u16(1)),
          box("iinf", u32(0), u16(4), ...items),
          box("iref", u32(0), ...links.map(link)),
          box(
            "iprp",
            box("ipco", box("ispe", u32(0), u32(64), u32(48)), box("auxC", u32(0), alpha)),
            box("ipma", u32(0), u32(4), ...has, u16(4), Buffer.from([2, 1, 2])),
          ),
        ),
      ]);
    };
    const opaque = { transparency: false, moving: true };
    expect(await factsOf(header(["auxl", 4, 2]))).toMatchObject(opaque);
    expect(await factsOf(header(["auxl", 4, 1]))).toMatchObject({ transparency: true });
    expect(await factsOf(header(["auxl", 4, 2, 1]))).toMatchObject({ transparency: true });
    // the main picture is a grid: its transparency names it, or the tiles it is made of
    const grid = { transparency: true, moving: false };
    expect(await factsOf(header(["dimg", 1, 2, 3], ["auxl", 4, 1]))).toMatchObject(grid);
    expect(await factsOf(header(["dimg", 1, 2, 3], ["auxl", 4, 2, 3]))).toMatchObject(grid);
    expect(await factsOf(header(["dimg", 1, 2], ["auxl", 4, 3]))).toMatchObject(opaque);
    // a depth map of the main picture, beside another's transparency
    expect(await factsOf(header(["auxl", 3, 1], ["auxl", 4, 2]))).toMatchObject(opaque);
  });

  it("refuses what the converter would get wrong", async () => {
    const second = changed(fixture("two"), "pitm", (b, at) => b.writeUInt16BE(2, at + 8));
    expect(await factsOf(second)).toMatchObject({ code: "import.heicFailed" });
    const turned = await factsOf(fixture("see-through-turned"));
    expect(turned).toMatchObject({ code: "import.heicFailed" });
    const vast = changed(TURNED, "ispe", (b, at) => b.writeUInt32BE(9_000_000, at + 8));
    expect(await factsOf(vast)).toMatchObject({ code: "import.tooLarge" });
    for (const found of [second, fixture("see-through-turned"), vast]) {
      const r = await factsOf(found);
      if ("why" in r) expect(agentWordProblems(r.why)).toEqual([]);
    }
  });

  it("never fails otherwise, wherever it is cut or changed", async () => {
    for (const bytes of [TURNED, fixture("tiles")]) {
      for (let n = 12; n < bytes.length; n += 37) await factsOf(bytes.subarray(0, n));
      for (let n = 36; n < bytes.length; n += 11) {
        const b = Buffer.from(bytes);
        b[n] = 0xff;
        await factsOf(b);
      }
    }
    expect(await factsOf(TURNED.subarray(0, 400))).toMatchObject({ code: "import.damaged" });
  });
});

describe.runIf(process.platform === "darwin")("macOS's converter", () => {
  it("keeps how the photo is turned, its colors and its notes, and gives the same each time", async () => {
    const file = source("- $(x) photo.heic");
    const r = await bring([file]);
    expect(r).toMatchObject({
      ok: true,
      files: [{ path: "assets/images/- $(x) photo.jpg", width: 48, height: 64 }],
    });
    const made = readFileSync(join(dir, "assets/images/- $(x) photo.jpg"));
    expect(made.includes(Buffer.from("Display P3", "utf16le").swap16())).toBe(true);
    // the camera, and the list of the place's facts (tag 0x8825)
    expect(made.includes("Camera")).toBe(true);
    expect(made.includes(Buffer.from("8825000400000001", "hex"))).toBe(true);
    expect(await bring([file])).toMatchObject({ files: [{ already: true }] });
    expect(readFileSync(file)).toEqual(TURNED);
    expect(readdirSync(temp)).toEqual([]);
  });

  it("is stopped by a cancel, and leaves nothing", async () => {
    const started: ChildProcess[] = [];
    const see = (message: unknown) => {
      started.push((message as { process: ChildProcess }).process);
    };
    const cancel = new AbortController();
    const heic: ConvertHeic = async (from, to, format, signal) => {
      subscribe("child_process", see);
      const done = systemHeic()?.(from, to, format, signal);
      unsubscribe("child_process", see);
      // in the same turn: however fast sips is, Node hasn't seen it end yet
      cancel.abort();
      await done;
    };
    const r = await bring([source("photo.heic")], { heic, signal: cancel.signal });
    expect(r).toMatchObject({ ok: false, refusal: { code: "import.canceled" } });
    const [sips] = started;
    if (!sips || started.length > 1) throw new Error("sips didn't start once");
    expect(sips.spawnfile).toBe("/usr/bin/sips");
    expect(sips.killed).toBe(true);
    if (sips.exitCode === null && sips.signalCode === null)
      await new Promise((ended) => sips.once("exit", ended));
    expect(assets()).toEqual([]);
    expect(copies()).toEqual([]);
    expect(readdirSync(temp)).toEqual([]);
  });

  it("gives a PNG for transparency, and the main picture of tiles and of several", async () => {
    const files = ["see-through", "tiles", "two"].map((n) => source(`${n}.heic`, fixture(n)));
    expect(await bring(files)).toMatchObject({
      refused: [],
      files: [
        { path: "assets/images/see-through.png", transparency: true },
        { path: "assets/images/tiles.jpg", width: 1024, height: 768 },
        { path: "assets/images/two.jpg", width: 64, height: 48, moving: true },
      ],
    });
  });

  it("refuses a photo cut short or damaged, which it converts to a file without a picture", async () => {
    const holed = Buffer.from(TURNED).fill(0xaa, 0x4b8, 0x4b8 + 60);
    const files = [source("cut.heic", TURNED.subarray(0, 1200)), source("holed.heic", holed)];
    const r = await bring(files);
    expect(r).toMatchObject({ ok: false, refused: [{}, {}] });
    for (const f of r.refused) expect(f.refusal.code).toBe("import.heicFailed");
    expect(copies()).toEqual([]);
  });
});
