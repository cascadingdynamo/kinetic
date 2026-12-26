import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { say } from "@kinetic/engine";
import type { OperationCall, Refusal } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type FileIo,
  type FileStamp,
  ioOf,
  type OpenFile,
  REAL_IO,
} from "../../src/main/atomic-file.js";
import { type ImportOptions, importFiles } from "../../src/main/import-files.js";
import { applyProjectBatch } from "../../src/main/project-write.js";
import { agentWordProblems } from "../agent-words.js";
import { ftyp, jpegFile, pngFile, wavFile } from "../helpers/media-files.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { IMPORT_FILE_STEPS } from "../helpers/test-timeouts.js";

let root: string;
let dir: string;
let from: string;
const PNG = pngFile(30, 20);
/** Three pieces and a bit, so a copy has a middle. */
const BIG = Buffer.concat([pngFile(30, 20, { alpha: true }), Buffer.alloc(3 * 1024 * 1024, 5)]);

const project = (assets: unknown[] = []) => ({
  schemaVersion: 3,
  name: "Test",
  width: 100,
  height: 100,
  fps: 30,
  durationFrames: 30,
  background: "#000000",
  assets,
  tracks: [],
});
const projectFile = () => join(dir, "project.json");
const assets = (): { id: string; type: string; path: string }[] =>
  JSON.parse(readFileSync(projectFile(), "utf8")).assets;
const writeProject = (list: unknown[] = []) =>
  writeFileSync(projectFile(), JSON.stringify(project(list), null, 2));

beforeEach(() => {
  root = realTempDir("kinetic-import-");
  dir = join(root, "project");
  from = join(root, "from");
  mkdirSync(dir);
  mkdirSync(from);
  writeProject();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function source(name: string, bytes: Buffer = PNG): string {
  const path = join(from, name);
  writeFileSync(path, bytes);
  return path;
}
function put(path: string, bytes: Buffer | string): string {
  const full = join(dir, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, bytes);
  return full;
}
const displaced = () => join(root, "displaced");
/** Windows can move an open file aside but refuses a rename over it. */
function replaceOpen(path: string, bytes: Buffer | string) {
  const replacement = join(root, "replacement");
  writeFileSync(replacement, bytes);
  renameSync(path, displaced());
  renameSync(replacement, path);
}
const names = (folder = "assets/images") =>
  existsSync(join(dir, folder)) ? readdirSync(join(dir, folder)).sort() : [];
const fault = (code: string) => Object.assign(new Error(code), { code });

/** The app's own write path; keeps each batch's undo. */
const undos: OperationCall[][] = [];
const write = async (calls: OperationCall[]): Promise<Refusal | null> => {
  const r = await applyProjectBatch(dir, calls);
  if ("problem" in r) return r.refusal ?? { code: "test.refused", message: r.reason };
  undos.push(r.inverse);
  return null;
};
const bring = (files: string[], o: Partial<ImportOptions> = {}) =>
  importFiles({ dir, files, write, ...o });
/** The disk with some steps of its open files replaced, for the files `at` picks. */
const opened = (
  at: (path: string, how: "read" | "new") => boolean,
  change: (file: OpenFile, path: string) => Partial<OpenFile>,
): Partial<FileIo> => ({
  open: async (path, how) => {
    const file = await REAL_IO.open(path, how);
    return at(path, how) ? { ...file, ...change(file, path) } : file;
  },
});
const isTemp = (path: string) => basename(path).startsWith(".kinetic-import.");

describe("importing files", () => {
  it("takes no more file steps than the window tests' waits allow for", async () => {
    let steps = 0;
    const counted = <T extends object>(on: T): T =>
      Object.fromEntries(
        Object.entries(on).map(([name, step]) => [
          name,
          async (...args: unknown[]) => {
            steps++;
            const r = await step(...args);
            return name === "open" ? counted(r) : r;
          },
        ]),
      ) as T;
    const files = [source("a.png"), source("b.png", pngFile(9, 9)), source("c.wav", wavFile(1))];
    expect(await bring(files, { io: counted(REAL_IO) })).toMatchObject({ ok: true });
    expect(steps).toBeGreaterThan(files.length);
    expect(steps).toBeLessThanOrEqual(files.length * IMPORT_FILE_STEPS);
  });

  it("copies them and adds all as one batch that one Undo takes back; the copies stay", async () => {
    const sound = source("voice.wav", wavFile(2));
    const before = readFileSync(projectFile(), "utf8");
    undos.length = 0;
    const steps: [number, number][] = [];
    const r = await bring([source("photo.png"), sound, source("wide.jpg", jpegFile(40, 30, 6))], {
      progress: (done, total) => steps.push([done, total]),
    });
    expect(r).toMatchObject({
      ok: true,
      refused: [],
      files: [
        { path: "assets/images/photo.png", already: false, kind: "image", width: 30, height: 20 },
        { path: "assets/audio/voice.wav", kind: "audio", seconds: 2 },
        { path: "assets/images/wide.jpg", width: 30, height: 40 },
      ],
    });
    if (!r.ok) throw new Error("refused");
    expect(assets()).toEqual(r.files.map((f) => ({ id: f.asset, type: f.kind, path: f.path })));
    expect(readFileSync(join(dir, "assets/audio/voice.wav"))).toEqual(readFileSync(sound));
    expect(names()).toEqual(["photo.png", "wide.jpg"]);
    const total = steps[0]?.[1];
    expect(steps.at(-1)).toEqual([total, total]);

    expect(undos).toHaveLength(1);
    await applyProjectBatch(dir, undos[0] ?? [], {}, undefined, undefined, undefined, undefined, {
      step: "undo",
    });
    expect(JSON.parse(readFileSync(projectFile(), "utf8"))).toEqual(JSON.parse(before));
    expect(names()).toEqual(["photo.png", "wide.jpg"]);

    // and once more: the copies are used again
    expect(await bring([join(from, "photo.png")])).toMatchObject({
      ok: true,
      files: [{ path: "assets/images/photo.png", already: false }],
    });
    expect(names()).toEqual(["photo.png", "wide.jpg"]);
  });

  it("gives back the asset that holds the same bytes, under any name", async () => {
    put("pics/old.png", PNG);
    writeProject([{ id: "old", type: "image", path: "pics/old.png" }]);
    const before = readFileSync(projectFile());
    const never = () => Promise.reject(new Error("nothing to write"));
    expect(await bring([source("new.png")], { write: never })).toMatchObject({
      ok: true,
      files: [{ asset: "old", path: "pics/old.png", already: true }],
    });
    expect(readFileSync(projectFile())).toEqual(before);
    expect(names()).toEqual([]);
  });

  it("skips unreadable duplicates among listed assets and spare copies", async () => {
    const listed = put("pics/old.png", PNG);
    const spare = put("assets/images/new.png", PNG);
    writeProject([{ id: "old", type: "image", path: "pics/old.png" }]);
    const seen: string[] = [];
    const io = opened(
      (path) => path === listed || path === spare,
      (_, path) => ({
        async read() {
          seen.push(path);
          if (path === listed) throw fault("EIO");
          return 0;
        },
      }),
    );
    expect(await bring([source("new.png")], { io })).toMatchObject({
      ok: true,
      files: [{ path: "assets/images/new-2.png", already: false }],
      refused: [],
    });
    expect(seen).toEqual([listed, spare]);
  });

  it("compares on drives that give neither open file a stable id", async () => {
    put("pics/old.png", PNG);
    writeProject([{ id: "old", type: "image", path: "pics/old.png" }]);
    let n = 0n;
    for (const id of [() => 0n, () => ++n]) {
      const io = {
        ...opened(
          () => true,
          (file) => ({ stamp: async () => ({ ...(await file.stamp()), ino: id() }) }),
        ),
        stamp: async (path: string) => ({ ...(await REAL_IO.stamp(path)), ino: id() }),
      };
      expect(await bring([source("new.png")], { io })).toMatchObject({
        ok: true,
        files: [{ asset: "old", already: true }],
      });
    }
  });

  it("doesn't copy a file that is in the project folder, also through a link", async () => {
    const inside = put("pics/a.png", PNG);
    symlinkSync(inside, join(from, "link.png"));
    const r = await bring([join(from, "link.png")]);
    expect(r).toMatchObject({ ok: true, files: [{ path: "pics/a.png", already: false }] });
    expect(existsSync(join(dir, "assets"))).toBe(false);
  });

  it("copies one that lies in .kinetic, which stays on this computer", async () => {
    const r = await bring([put(".kinetic/cache/a.png", PNG)]);
    expect(r).toMatchObject({ files: [{ path: "assets/images/a.png" }] });
  });

  it("adds a file given twice once", async () => {
    const a = source("a.png");
    for (const files of [
      [a, a, source("b.png")],
      [put("in.png", jpegFile(3, 4)), join(dir, "in.png")],
    ]) {
      const count = assets().length;
      const r = await bring(files);
      expect(r).toMatchObject({ ok: true, refused: [] });
      expect(assets()).toHaveLength(count + 1);
      if (r.ok) expect(new Set(r.files.map((f) => f.asset)).size).toBe(1);
    }
  });

  it("numbers a taken name, whatever its case, and never replaces the file there", async () => {
    put("assets/images/Photo.PNG", "someone's");
    const r = await bring([source("photo.png")]);
    expect(r).toMatchObject({ files: [{ path: "assets/images/photo-2.png" }] });
    expect(readFileSync(join(dir, "assets/images/Photo.PNG"), "utf8")).toBe("someone's");
  });

  it("never puts a new copy where the project lists a missing file, however it is written", async () => {
    symlinkSync(join(dir, "assets/images"), join(dir, "pics"), "junction");
    mkdirSync(join(dir, "assets/images"), { recursive: true });
    const missing = ["assets/images/Photo.png", "assets/images/e\u0301.png", "pics/linked.png"];
    const listed = missing.map((path, i) => ({ id: `old${i}`, type: "image", path }));
    writeProject(listed);
    const files = ["photo.png", "\u00e9.png", "linked.png"];
    const refusal = { code: "test.no", message: say`No.` };
    const from = files.map((f, i) => source(f, pngFile(4, 4 + i)));
    expect(await bring(from, { write: async () => refusal })).toMatchObject({ refusal });
    expect(names()).toEqual([]);
    const r = await bring(from);
    if (!r.ok) throw new Error("refused");
    expect(r.files.map((f) => f.path)).toEqual([
      "assets/images/photo-2.png",
      "assets/images/\u00e9-2.png",
      "assets/images/linked-2.png",
    ]);
    // the copy left by an Undo is found past the taken name
    writeProject(listed);
    expect(await bring(from)).toMatchObject({ files: r.files.map(({ path }) => ({ path })) });
    expect(names()).toHaveLength(3);
  });

  it("counts an edit that lands while it copies", async () => {
    let landed = false;
    const progress = () => {
      if (landed) return;
      landed = true;
      writeProject([{ id: "theirs", type: "image", path: "assets/images/a.png" }]);
    };
    expect(await bring([source("a.png")], { progress })).toMatchObject({
      files: [{ path: "assets/images/a-2.png" }],
    });
    expect(assets().map((a) => a.path)).toEqual(["assets/images/a.png", "assets/images/a-2.png"]);
  });

  it("stops when another edit lists the new copy itself, and leaves it to that edit", async () => {
    const io: Partial<FileIo> = {
      link: async (a, b) => {
        await REAL_IO.link(a, b);
        writeProject([{ id: "theirs", type: "image", path: "assets/images/a.png" }]);
      },
    };
    expect(await bring([source("a.png")], { io })).toMatchObject({
      ok: false,
      refusal: { code: "import.changed" },
    });
    expect(names()).toEqual(["a.png"]);
    expect(await bring([join(from, "a.png")])).toMatchObject({ files: [{ asset: "theirs" }] });
  });

  it("follows a link to its file and copies the file", async () => {
    symlinkSync(source("real.png"), join(from, "link.png"));
    await bring([join(from, "link.png")]);
    expect(readFileSync(join(dir, "assets/images/link.png"))).toEqual(PNG);
  });

  it("brings in what it can and names each file it can't", async () => {
    const r = await bring([
      join(from, "gone.png"),
      source("notes.txt", Buffer.from("notes")),
      source("a.png"),
      from,
    ]);
    expect(r).toMatchObject({
      ok: true,
      files: [{ path: "assets/images/a.png" }],
      refused: [
        { refusal: { code: "import.notFound", message: expect.stringContaining("gone.png") } },
        { refusal: { code: "import.unsupported" } },
        { refusal: { code: "import.folder" } },
      ],
    });
  });

  it("words its refusals for agents too, and quotes the file's name", async () => {
    const files = [
      join(from, "gone.png"),
      from,
      source("empty.png", Buffer.alloc(0)),
      source("cut.png", PNG.subarray(0, 40)),
      source("notes.txt", Buffer.from("notes")),
      source("photo.heic", ftyp("heic")),
      source("song.aiff", Buffer.from("FORM\0\0\0\0AIFFCOMM")),
      source("film.mov", ftyp("qt  ")),
      source("fonts.ttc", Buffer.from("ttcf\0\x01\0\0")),
    ];
    const r = await bring(files);
    expect(r.refused.map((f) => f.file)).toEqual(files);
    for (const { file, refusal } of r.refused) {
      expect(refusal.message).toContain(basename(file));
      expect(agentWordProblems(refusal.message), refusal.message).toEqual([]);
    }
  });

  it("is a refusal when nothing came in", async () => {
    expect(await bring([join(from, "gone.png")])).toMatchObject({
      ok: false,
      refusal: { code: "import.notFound" },
    });
    expect(await bring([from, join(from, "gone.png")])).toMatchObject({
      ok: false,
      refusal: { code: "import.none" },
      refused: [{ file: from }, {}],
    });
    expect(await bring([])).toMatchObject({ ok: false, refusal: { code: "import.none" } });
  });

  it("refuses before copying when the project can't take an asset", async () => {
    writeFileSync(projectFile(), JSON.stringify({ ...project(), schemaVersion: 999 }));
    expect(await bring([source("a.png")])).toMatchObject({
      ok: false,
      refusal: { code: "import.project" },
    });
    expect(existsSync(join(dir, "assets"))).toBe(false);
  });

  it("never copies out of the project through a linked assets folder", async () => {
    mkdirSync(join(root, "elsewhere"));
    symlinkSync(join(root, "elsewhere"), join(dir, "assets"), "junction");
    expect(await bring([source("a.png")])).toMatchObject({
      ok: false,
      refusal: { code: "import.folderOutside" },
    });
    expect(readdirSync(join(root, "elsewhere"))).toEqual([]);
  });
});

describe("when something goes wrong", () => {
  /** Nothing came in, and nothing of the import is left. */
  async function leavesNothing(o: Partial<ImportOptions>, code: string) {
    const before = readFileSync(projectFile());
    put("assets/images/mine.png", "mine");
    const r = await bring([source("first.png"), source("second.png", BIG)], o);
    expect(r).toMatchObject({ ok: false, refusal: { code } });
    expect(names()).toEqual(["mine.png"]);
    expect(readFileSync(projectFile())).toEqual(before);
  }

  it("refuses before copying when the files don't fit, with what to free", async () => {
    const io = { freeBytes: async () => 1_000_000, mkdir: () => Promise.reject(fault("EIO")) };
    const r = await bring([source("big.png", BIG)], { io });
    expect(r).toMatchObject({ ok: false, refusal: { code: "import.diskFull" } });
    if (!r.ok) expect(r.refusal.message).toMatch(/^The disk is full\. Free 3 MB, then/);
  });

  it("needs room once for a file given twice", async () => {
    const io = { freeBytes: async () => BIG.length };
    const big = source("big.png", BIG);
    linkSync(big, join(from, "other.png"));
    const steps: number[] = [];
    const r = await bring([big, big, join(from, "other.png")], {
      io,
      progress: (done, total) => steps.push(done / total),
    });
    expect(r).toMatchObject({ ok: true, files: [{}, {}, {}] });
    expect(steps.at(-1)).toBe(1);
    expect(Math.max(...steps)).toBe(1);
  });

  it("removes its temporary copy where a file's id changes at its first write (FAT)", async () => {
    let written = 0;
    const cancel = new AbortController();
    const id = (s: FileStamp) => (written > 0 ? s : { ...s, ino: s.ino + 1n });
    const io = opened(
      (_, how) => how === "new",
      (file) => ({
        stamp: async () => id(await file.stamp()),
        append: async (piece) => {
          await file.append(piece);
          written += piece.length;
          cancel.abort();
        },
      }),
    );
    expect(await bring([source("big.png", BIG)], { io, signal: cancel.signal })).toMatchObject({
      refusal: { code: "import.canceled" },
    });
    expect(names()).toEqual([]);
  });

  it.each(["ENOSPC", "EDQUOT", "EIO"])("the disk fails with %s halfway", async (code) => {
    let bytes = 0;
    const io = opened(
      (_, how) => how === "new",
      (file) => ({
        append: async (piece) => {
          bytes += piece.length;
          if (bytes > 2.5 * 1024 * 1024) throw fault(code);
          await file.append(piece);
        },
      }),
    );
    await leavesNothing({ io }, code === "EIO" ? "import.disk" : "import.diskFull");
  });

  it.each(["sync", "close"] as const)("the last %s of the second copy fails", async (step) => {
    let copies = 0;
    const io = opened(
      (_, how) => how === "new",
      (file) => {
        const last = ++copies === 2;
        return {
          [step]: async () => {
            await file[step]().catch(() => {});
            if (last) throw fault("ENOSPC");
          },
        };
      },
    );
    await leavesNothing({ io }, "import.diskFull");
  });

  it.each(["mkdir", "open", "stamp", "readdir"] as const)(
    "the project's drive fails at %s",
    async (step) => {
      const inAssets = (p: string) => p.includes(join("project", "assets"));
      const io: Partial<FileIo> = {
        [step]: async (path: string, ...rest: never[]) => {
          if (inAssets(path)) throw fault("ENXIO");
          return (REAL_IO[step] as (p: string, ...r: never[]) => unknown)(path, ...rest);
        },
      };
      const r = await bring([source("a.png")], { io });
      expect(r).toMatchObject({ ok: false, refusal: { code: "import.disk" } });
      expect(assets()).toEqual([]);
      expect(names().filter((n) => !isTemp(n))).toEqual([]);
    },
  );

  it("skips a source whose drive goes halfway or that is in use, and brings in the rest", async () => {
    for (const code of ["ENXIO", "EBUSY"]) {
      const io = opened(
        (path) => path.endsWith("big.png") && path.startsWith(from),
        (file) => ({
          read: (into, at) =>
            at > 1024 * 1024 ? Promise.reject(fault(code)) : file.read(into, at),
        }),
      );
      const small = source(`${code}.png`, pngFile(3, 4, { fill: code === "EBUSY" ? 1 : 2 }));
      const r = await bring([source("big.png", BIG), small], { io });
      expect(r).toMatchObject({
        ok: true,
        files: [{ path: `assets/images/${code}.png` }],
        refused: [{ refusal: { code: "import.unreadable" } }],
      });
    }
    expect(names()).toEqual(["EBUSY.png", "ENXIO.png"]);
  });

  it("refuses a source that changes while it is copied", async () => {
    const big = source("big.png", BIG);
    let reads = 0;
    const io = opened(
      (path) => path === big,
      (file) => ({
        read: async (into, at) => {
          if (at > 0 && reads++ === 0) writeFileSync(big, Buffer.concat([BIG, PNG]));
          return file.read(into, at);
        },
      }),
    );
    expect(await bring([big], { io })).toMatchObject({
      ok: false,
      refusal: { code: "import.changed" },
    });
    expect(names()).toEqual([]);
  });

  it("cancels in the middle of a copy", async () => {
    const cancel = new AbortController();
    const progress = (done: number) => done > 1.5 * 1024 * 1024 && cancel.abort();
    await leavesNothing({ signal: cancel.signal, progress }, "import.canceled");
  });

  it("cancels while it reads a sound", async () => {
    const cancel = new AbortController();
    const io = opened(
      () => true,
      (file) => ({
        read: async (into, at) => {
          cancel.abort();
          return file.read(into, at);
        },
      }),
    );
    expect(await bring([source("a.wav", wavFile(9))], { io, signal: cancel.signal })).toMatchObject(
      { ok: false, refusal: { code: "import.canceled" } },
    );
  });

  it("the edit is refused", async () => {
    const refusal = { code: "test.no", message: say`No.` };
    await leavesNothing({ write: async () => refusal }, "test.no");
  });

  it("the write breaks: its copies go, unless the project lists them all the same", async () => {
    const broken = new Error("broken");
    const fails = () => Promise.reject(broken);
    await expect(bring([source("a.png")], { write: fails })).rejects.toBe(broken);
    expect(names()).toEqual([]);
    const lands = async (calls: OperationCall[]) => {
      await write(calls);
      throw broken;
    };
    await expect(bring([join(from, "a.png")], { write: lands })).rejects.toBe(broken);
    expect(assets()).toHaveLength(1);
    expect(names()).toEqual(["a.png"]);
  });

  it("keeps a copy that someone changed or replaced before the clean-up", async () => {
    const refusal = { code: "test.no", message: say`No.` };
    const a = join(dir, "assets/images/a.png");
    const b = join(dir, "assets/images/b.png");
    const files = [source("a.png"), source("b.png", BIG)];
    await bring(files, {
      write: async () => {
        writeFileSync(a, "edited");
        // the same bytes and time, but another file
        const time = new Date(1_700_000_000_000);
        writeFileSync(`${b}.new`, BIG);
        renameSync(`${b}.new`, b);
        utimesSync(b, time, time);
        return refusal;
      },
    });
    expect(readFileSync(a, "utf8")).toBe("edited");
    expect(readFileSync(b)).toEqual(BIG);
  });

  it("a failed clean-up leaves a whole copy, which the next import uses", async () => {
    const io: Partial<FileIo> = {
      unlink: (path) => (isTemp(path) ? REAL_IO.unlink(path) : Promise.reject(fault("EACCES"))),
    };
    const refusal = { code: "test.no", message: say`No.` };
    if (process.platform === "win32") return; // the retry there waits 2 s; same code
    expect(await bring([source("a.png")], { io, write: async () => refusal })).toMatchObject({
      refusal,
    });
    expect(names()).toEqual(["a.png"]);
    await bring([join(from, "a.png")]);
    expect(names()).toEqual(["a.png"]);
    expect(assets()).toHaveLength(1);
  });

  it("doesn't list a file that went before the write", async () => {
    const inside = put("in.png", PNG);
    const io: Partial<FileIo> = {
      mkdir: async (path, recursive) => {
        rmSync(inside);
        await REAL_IO.mkdir(path, recursive);
      },
    };
    expect(await bring([inside, source("b.png", BIG)], { io })).toMatchObject({
      ok: false,
      refusal: { code: "import.changed" },
    });
    expect(names()).toEqual([]);
  });
});

describe("publishing", () => {
  /** Drives without hard links: FAT, exFAT, some network drives. */
  const noLinks = (code: string): Partial<FileIo> => ({ link: () => Promise.reject(fault(code)) });

  it.each(["none", "changing"])("keeps an unidentifiable temporary file (id %s)", async (id) => {
    let n = 0n;
    let attempts = 0;
    const identify = (s: FileStamp) => ({ ...s, ino: id === "none" ? 0n : ++n });
    const io: Partial<FileIo> = {
      ...opened(
        (p) => isTemp(p),
        (file) => ({ stamp: async () => identify(await file.stamp()) }),
      ),
      stamp: async (p) => (isTemp(p) ? identify(await REAL_IO.stamp(p)) : REAL_IO.stamp(p)),
      async link() {
        attempts++;
        throw fault("ENOTSUP");
      },
    };
    const r = await bring([source("a.png")], { io });
    expect(r).toMatchObject({ ok: false, refusal: { code: "import.changed" } });
    expect(attempts).toBe(0);
    expect(names()).toHaveLength(1);
    expect(names().every(isTemp)).toBe(true);
    expect(assets()).toEqual([]);
  });

  it.each(["ENOTSUP", "EPERM", "EISDIR"])("works without hard links (%s)", async (code) => {
    put("assets/images/a.png", "theirs");
    expect(await bring([source("a.png")], { io: noLinks(code) })).toMatchObject({
      files: [{ path: "assets/images/a-2.png" }],
    });
    expect(names()).toEqual(["a-2.png", "a.png"]);
    expect(readFileSync(join(dir, "assets/images/a-2.png"))).toEqual(PNG);
    expect(readFileSync(join(dir, "assets/images/a.png"), "utf8")).toBe("theirs");
  });

  it("a file saved at the name in the last moment stays, with and without links", async () => {
    for (const links of [true, false]) {
      const name = links ? "linked.png" : "moved.png";
      const race = (path: string) => {
        if (basename(path) === name && !existsSync(path)) writeFileSync(path, "theirs");
      };
      const io: Partial<FileIo> = {
        link: async (a, b) => {
          if (!links) throw fault("ENOTSUP");
          race(b);
          await REAL_IO.link(a, b);
        },
        open: async (path, how) => {
          if (how === "new") race(path);
          return REAL_IO.open(path, how);
        },
      };
      const bytes = pngFile(5, 5, { fill: links ? 1 : 2 });
      const r = await bring([source(name, bytes)], { io });
      expect(r).toMatchObject({ files: [{ path: `assets/images/${name.replace(".", "-2.")}` }] });
      expect(readFileSync(join(dir, "assets/images", name), "utf8")).toBe("theirs");
    }
  });

  it("doesn't take a replacement for the claim it just wrote, even with the same text", async () => {
    const at = join(dir, "assets/images/a.png");
    let other: FileStamp | undefined;
    const io: Partial<FileIo> = {
      ...noLinks("ENOTSUP"),
      open(path, how) {
        if (how === "new" && path !== at && !isTemp(path))
          throw new Error("tried to claim a second name after losing the first");
        return REAL_IO.open(path, how);
      },
      async stamp(path) {
        if (path === at && !other && existsSync(at)) {
          writeFileSync(at + ".new", readFileSync(at));
          renameSync(at + ".new", at);
          other = await REAL_IO.stamp(at);
        }
        return REAL_IO.stamp(path);
      },
    };
    const r = await bring([source("a.png")], { io });
    expect(await REAL_IO.stamp(at)).toEqual(other);
    expect(r).toMatchObject({ ok: false, refusal: { code: "import.changed" } });
    expect(names()).toEqual(["a.png"]);
    expect(assets()).toEqual([]);
  });

  it.each(["append", "sync", "close"] as const)(
    "takes back only its own claim when %s fails",
    async (step) => {
      const at = join(dir, "assets/images/a.png");
      const io = {
        ...noLinks("ENOTSUP"),
        ...opened(
          (p, how) => p === at && how === "new",
          (file) => ({
            [step]: async () => {
              if (step === "append") await file.append(Buffer.from("Kinetic"));
              else await file[step]();
              throw fault("ENOSPC");
            },
          }),
        ),
      };
      expect(await bring([source("a.png")], { io })).toMatchObject({
        ok: false,
        refusal: { code: "import.diskFull" },
      });
      expect(names()).toEqual([]);
      expect(assets()).toEqual([]);
    },
  );

  it("without links, never moves over a file that took the claimed name's place", async () => {
    const at = join(dir, "assets/images/a.png");
    let tries = 0;
    const io: Partial<FileIo> = {
      ...noLinks("ENOTSUP"),
      rename: async () => {
        if (tries++ === 0) {
          rmSync(at);
          writeFileSync(at, "theirs");
        }
        throw fault("EBUSY");
      },
    };
    const r = await bring([source("a.png")], { io });
    expect(r).toMatchObject({ ok: false, refusal: { code: "import.changed" } });
    expect(tries).toBe(1);
    expect(readFileSync(at, "utf8")).toBe("theirs");
    expect(names()).toEqual(["a.png"]);
  });

  it.each(["claim", "copy"])("rechecks the %s on a busy rename", async (which) => {
    let tries = 0;
    let changed = "";
    let other = Buffer.alloc(0);
    const io: Partial<FileIo> = {
      ...noLinks("ENOTSUP"),
      async rename(temp, at) {
        if (++tries > 1) return REAL_IO.rename(temp, at);
        changed = which === "claim" ? at : temp;
        other = Buffer.alloc(readFileSync(changed).length, 7);
        if (which === "claim") writeFileSync(at, other);
        else replaceOpen(temp, other);
        throw fault("EBUSY");
      },
      // A coarse clock cannot distinguish the two writes.
      stamp: async (p) => ({ ...(await REAL_IO.stamp(p)), mtimeNs: 1n }),
      ...opened(
        () => true,
        (file) => ({ stamp: async () => ({ ...(await file.stamp()), mtimeNs: 1n }) }),
      ),
    };
    const r = await bring([source("a.png")], { io });
    if (which === "copy") expect(readFileSync(displaced())).toEqual(PNG);
    expect(r).toMatchObject({ ok: false, refusal: { code: "import.changed" } });
    expect(tries).toBe(1);
    expect(readFileSync(changed)).toEqual(other);
    expect(names()).toEqual([basename(changed)]);
    expect(assets()).toEqual([]);
  });

  it.each(["size", "identity", "ambiguous"])(
    "keeps another file after the fallback rename (%s)",
    async (change) => {
      const at = join(dir, "assets/images/a.png");
      const other = Buffer.alloc(change === "size" ? 7 : PNG.length, 7);
      const io: Partial<FileIo> = {
        ...noLinks("ENOTSUP"),
        ...opened(
          (p, how) => isTemp(p) && how === "new",
          (file, path) => ({
            async sync() {
              await file.sync();
              utimesSync(path, 100, 100);
            },
          }),
        ),
        async rename(temp, path) {
          await REAL_IO.rename(temp, path);
          replaceOpen(path, other);
          utimesSync(path, 100, 100);
          if (change === "ambiguous") throw fault("EIO");
        },
      };
      const r = await bring([source("a.png")], { io });
      expect(readFileSync(displaced())).toEqual(PNG);
      expect(readFileSync(at)).toEqual(other);
      expect(r).toMatchObject({
        ok: false,
        refusal: { code: change === "ambiguous" ? "import.disk" : "import.changed" },
      });
      expect(names()).toEqual(["a.png"]);
      expect(assets()).toEqual([]);
    },
  );

  it("follows a changed id on the same open file across a FAT rename", async () => {
    const at = join(dir, "assets/images/a.png");
    let moved = false;
    const after = (s: FileStamp) => (moved ? { ...s, ino: s.ino + 1n } : s);
    const io: Partial<FileIo> = {
      ...noLinks("EPERM"),
      async rename(temp, path) {
        await REAL_IO.rename(temp, path);
        moved = true;
      },
      stamp: async (p) => (p === at ? after(await REAL_IO.stamp(p)) : REAL_IO.stamp(p)),
      ...opened(
        (p) => isTemp(p),
        (file) => ({ stamp: async () => after(await file.stamp()) }),
      ),
    };
    expect(await bring([source("a.png")], { io })).toMatchObject({ ok: true });
    expect(moved).toBe(true);
    expect(readFileSync(at)).toEqual(PNG);
    expect(names()).toEqual(["a.png"]);
  });

  it("a link that was made but reported as failed is not made twice", async () => {
    const io: Partial<FileIo> = {
      link: async (a, b) => {
        linkSync(a, b);
        throw fault("EIO");
      },
    };
    await bring([source("a.png")], { io });
    expect(names()).toEqual(["a.png"]);
  });
});

describe("after a kill", () => {
  const temp = (pid: number) => `.kinetic-import.${pid}.1deadbeef.tmp`;
  const alive = (pid: number) => pid === 111;

  it("removes the temporary copies of dead processes only, and nothing that isn't one", async () => {
    const keep = [temp(111), ".kinetic-import.999.tmp", "x.kinetic-import.999.1deadbeef.tmp"];
    for (const name of [...keep, temp(999)]) put(`assets/images/${name}`, "half");
    mkdirSync(join(dir, "assets/images", temp(998)));
    await bring([source("a.png")], { alive });
    expect(names()).toEqual([...keep, temp(998), "a.png"].sort());
  });

  it("without hard links: takes back a name it had only claimed", async () => {
    const kill = {
      link: () => Promise.reject(fault("ENOTSUP")),
      rename: () => Promise.reject(fault("KILL")),
    };
    put("assets/images/other.png", "");
    await killedAt(() => kill);
    expect(names()).toHaveLength(3);
    expect(readFileSync(join(dir, "assets/images/a.png"), "utf8")).toMatch(/^Kinetic import/);
    expect(await bring([join(from, "a.png")])).toMatchObject({
      files: [{ path: "assets/images/a.png" }],
    });
    // an empty file of someone else's stays
    expect(names()).toEqual(["a.png", "other.png"]);
    expect(readFileSync(join(dir, "assets/images/a.png"))).toEqual(BIG);
  });

  it("keeps a file that replaces a stale claim while it is read", async () => {
    const mark = temp(999);
    put("assets/images/" + mark, "half");
    const claim = `Kinetic import in progress: ${mark}\n`;
    const at = put("assets/images/old.png", claim);
    const io = opened(
      (path) => path === at,
      (file) => ({
        async read(into, pos) {
          const n = await file.read(into, pos);
          replaceOpen(at, "theirs");
          return n;
        },
      }),
    );
    expect(await bring([source("a.png")], { alive, io })).toMatchObject({ ok: true });
    expect(readFileSync(displaced(), "utf8")).toBe(claim);
    expect(readFileSync(at, "utf8")).toBe("theirs");
    expect(names()).toEqual(["a.png", "old.png"]);
  });

  /** The disk stops answering at one step, as after a kill: nothing later happens. */
  async function killedAt(step: (io: FileIo) => Partial<FileIo>, writing?: true) {
    let dead = false;
    const gone = () => Promise.reject(fault("ENODEV"));
    const real = ioOf(step(REAL_IO));
    const io = Object.fromEntries(
      Object.entries(real).map(([name, fn]) => [
        name,
        async (...args: never[]) => {
          if (dead) return gone();
          try {
            return await (fn as (...a: never[]) => unknown)(...args);
          } catch (e) {
            if ((e as { code?: string }).code === "KILL") dead = true;
            throw e;
          }
        },
      ]),
    ) as unknown as FileIo;
    const stop = async () => {
      dead = true;
      return { code: "test.killed", message: say`Killed.` };
    };
    await bring([source("a.png", BIG)], { io, ...(writing ? { write: stop } : {}) });
  }

  it("between any two steps: the next import works and leaves one whole copy", async () => {
    const kills: [(io: FileIo) => Partial<FileIo>, true?][] = [
      [
        (io) => ({
          link: async (a, b) => {
            await io.link(a, b);
            throw fault("KILL");
          },
        }),
      ],
      [() => ({ link: () => Promise.reject(fault("KILL")) })],
      [
        () => ({
          open: async (path, how) => {
            const file = await REAL_IO.open(path, how);
            if (how === "new") {
              await file.append(PNG);
              await file.close();
              throw fault("KILL");
            }
            return file;
          },
        }),
      ],
      [() => ({}), true],
    ];
    for (const [step, writing] of kills) {
      await killedAt(step, writing);
      expect(assets()).toEqual([]);
      // whole, or marked as temporary: never half a file under a real name
      for (const n of names())
        if (!isTemp(n)) expect(readFileSync(join(dir, "assets/images", n))).toEqual(BIG);
      expect(await bring([join(from, "a.png")])).toMatchObject({ ok: true });
      expect(names()).toEqual(["a.png"]);
      rmSync(join(dir, "assets"), { recursive: true });
      writeProject();
    }
  });
});

describe("two imports at once", () => {
  it("one that fails never takes a file the other added", async () => {
    let fail = () => {};
    const held = new Promise<Refusal>((r) => {
      fail = () => r({ code: "test.no", message: say`No.` });
    });
    let ready = () => {};
    const copied = new Promise<void>((r) => {
      ready = r;
    });
    const first = bring([source("a.png")], {
      write: () => {
        ready();
        return held;
      },
    });
    await copied;
    expect(await bring([join(from, "a.png")])).toMatchObject({ ok: true });
    fail();
    expect(await first).toMatchObject({ ok: false });
    const [only] = assets();
    expect(assets()).toHaveLength(1);
    expect(readFileSync(join(dir, only?.path ?? ""))).toEqual(PNG);
    expect(names()).toEqual([basename(only?.path ?? "")]);
  });
});

describe("an asset that was there already", () => {
  it("is never answered with when another program took it away meanwhile", async () => {
    const [had, big] = [source("had.png", pngFile(5, 5)), source("big.png", BIG)];
    const first = await bring([had]);
    if (!first.ok) throw new Error("not imported");
    const r = await bring([had, big], { progress: () => writeProject() });
    expect(r).toMatchObject({ ok: false, refusal: { code: "import.changed" } });
    expect(assets()).toEqual([]);
    expect(names()).toEqual(["had.png"]);
    // the file is still there, and comes in anew
    expect(await bring([had, big])).toMatchObject({ ok: true, files: [{ already: false }, {}] });
  });
});

describe("a file that was asked about", () => {
  /** Imports `file` as the user allowed `place`; null: only inside the project. */
  const allowed = (file: string, place: string | null, o: Partial<ImportOptions> = {}) =>
    bring([file], { places: [place], ...o });
  /** Every path the import opens to read outside the project. */
  const watched = () => {
    const seen: string[] = [];
    const outside = (path: string) => !path.startsWith(dir);
    const io: Partial<FileIo> = {
      open: (path, how) => {
        if (outside(path)) seen.push(path);
        return REAL_IO.open(path, how);
      },
      realpath: (path) => {
        if (outside(path)) seen.push(path);
        return REAL_IO.realpath(path);
      },
    };
    return { seen, io };
  };

  it("comes in from the very place that was allowed", async () => {
    const file = source("photo.png");
    expect(await allowed(file, file)).toMatchObject({ ok: true, files: [{ file }] });
    const own = put("own.png", PNG);
    expect(await allowed(own, null)).toMatchObject({ ok: true });
  });

  it("is refused unopened where a link leads elsewhere, and the refusal names the real path", async () => {
    const real = source("private.png");
    const link = join(from, "link.png");
    symlinkSync(real, link);
    const linked = join(root, "linked");
    symlinkSync(from, linked, "dir");
    for (const file of [link, join(linked, "private.png")]) {
      const opened: string[] = [];
      const r = await allowed(file, file, {
        io: {
          open: (path, how) => {
            opened.push(path);
            return REAL_IO.open(path, how);
          },
        },
      });
      expect(r).toMatchObject({ ok: false, refusal: { code: "import.otherPlace" } });
      expect(r.ok ? "" : r.refusal.message).toContain(`"${real}"`);
      expect(opened).toEqual([]);
    }
    expect(names()).toEqual([]);
  });

  it("is never read from a folder that stands in for its own only while it opens", async () => {
    const [file, secret] = [source("a.png"), join(root, "secret")];
    const aside = `${from}-aside`;
    mkdirSync(secret);
    const at = new Date(1_700_000_000_000);
    // the same size and time as well: then only the file's id tells
    for (const other of [pngFile(99, 99), Buffer.concat([PNG]).fill(7, PNG.length - 4)])
      for (const place of [file, null]) {
        const mine = place === null ? put("a.png", PNG) : file;
        const home = dirname(mine);
        const away = place === null ? `${dir}-aside` : aside;
        writeFileSync(join(secret, "a.png"), other);
        for (const f of [mine, join(secret, "a.png")]) utimesSync(f, at, at);
        const r = await allowed(mine, place, {
          io: {
            open: async (path, how) => {
              if (path !== mine) return REAL_IO.open(path, how);
              renameSync(home, away);
              symlinkSync(secret, home, "dir");
              const opened = await REAL_IO.open(path, how);
              rmSync(home);
              renameSync(away, home);
              return opened;
            },
          },
        });
        expect(r).toMatchObject({ ok: false, refusal: { code: "import.changed" } });
        expect(names()).toEqual([]);
        expect(assets()).toEqual([]);
      }
  });

  it("isn't even opened once its folder leads elsewhere", async () => {
    const [file, secret, paths] = [source("a.png"), join(root, "secret"), [] as string[]];
    mkdirSync(secret);
    writeFileSync(join(secret, "a.png"), PNG);
    const r = await allowed(file, file, {
      io: {
        lstat: async (path) => {
          const entry = await REAL_IO.lstat(path);
          rmSync(from, { recursive: true });
          symlinkSync(secret, from, "dir");
          return entry;
        },
        open: (path, how) => {
          paths.push(path);
          return REAL_IO.open(path, how);
        },
      },
    });
    expect(r).toMatchObject({ refusal: { code: "import.otherPlace" } });
    expect(paths).toEqual([]);
  });

  it("comes in from a disk that gives a file no id, or another at each look", async () => {
    const file = source("a.png");
    let n = 0n;
    for (const ino of [() => 0n, () => ++n]) {
      const odd = (s: FileStamp) => ({ ...s, ino: ino() });
      const r = await allowed(file, file, {
        io: {
          ...opened(
            (p) => p === file,
            (f) => ({ stamp: async () => odd(await f.stamp()) }),
          ),
          stamp: async (p) => (p === file ? odd(await REAL_IO.stamp(p)) : REAL_IO.stamp(p)),
        },
      });
      expect(r).toMatchObject({ ok: true });
    }
  });

  it("is the same file however its accents are stored, but never another one", async () => {
    const [composed, apart] = ["Caf\u00e9.png", "Cafe\u0301.png"].map((n) => join(from, n)) as [
      string,
      string,
    ];
    writeFileSync(apart, PNG);
    const alike = (await REAL_IO.stamp(composed).catch(() => null)) !== null;
    expect(await allowed(apart, apart)).toMatchObject({ ok: true });
    // a disk that finds it by either name, whatever this one does
    const io: Partial<FileIo> = {
      realpath: async (p) => (p === composed ? apart : REAL_IO.realpath(p)),
      stamp: (p) => REAL_IO.stamp(p === composed ? apart : p),
    };
    expect(await allowed(composed, composed, { io })).toMatchObject({ ok: true });
    if (alike) return;
    // two names, two places: the one allowed is a link to the other
    symlinkSync(apart, composed);
    expect(await allowed(composed, composed)).toMatchObject({
      refusal: { code: "import.otherPlace" },
    });
  });

  it("is refused when its folder is swapped for a link before it opens, or before it is copied", async () => {
    const secret = join(root, "secret");
    mkdirSync(secret);
    // the same size and time, so only the place tells
    for (const turn of [1, 2]) {
      const file = source("a.png", PNG);
      writeFileSync(join(secret, "a.png"), Buffer.from(PNG).reverse());
      const at = new Date(1_700_000_000_000);
      utimesSync(file, at, at);
      utimesSync(join(secret, "a.png"), at, at);
      let opens = 0;
      const r = await allowed(file, file, {
        io: {
          open: (path, how) => {
            if (path === file && ++opens === turn) {
              renameSync(from, `${from}-moved`);
              symlinkSync(secret, from, "dir");
            }
            return REAL_IO.open(path, how);
          },
        },
      });
      expect(r, `swap ${turn}`).toMatchObject({
        ok: false,
        refusal: { code: "import.otherPlace" },
      });
      expect(names()).toEqual([]);
      expect(assets()).toEqual([]);
      rmSync(from);
      renameSync(`${from}-moved`, from);
    }
  });

  it("inside the project never leads out of it, and nothing outside is looked at", async () => {
    symlinkSync(source("photo.png"), join(dir, "in.png"));
    symlinkSync(join(from, "none.png"), join(dir, "gone.png"));
    const { seen, io } = watched();
    const said = [];
    for (const name of ["in.png", "gone.png"]) {
      const r = await allowed(join(dir, name), null, { io });
      expect(r).toMatchObject({ ok: false, refusal: { code: "path.outside" } });
      said.push(r.ok ? "" : r.refusal.message.replaceAll(name, ""));
    }
    expect(said[0]).toBe(said[1]);
    expect(said[0]).not.toContain(from);
    expect(seen).toEqual([]);
    // swapped after that look: nobody said yes to the other place, so it isn't named either
    const file = put("own/b.png", PNG);
    const r = await allowed(file, null, {
      io: {
        open: (path, how) => {
          if (path === file) {
            rmSync(join(dir, "own"), { recursive: true });
            source("b.png");
            symlinkSync(from, join(dir, "own"), "dir");
          }
          return REAL_IO.open(path, how);
        },
      },
    });
    expect(r).toMatchObject({ ok: false, refusal: { code: "path.outside" } });
    expect(JSON.stringify(r)).not.toContain(from);
  });
});

describe("importing into a draft", () => {
  const asset = { id: "a_1", type: "image", path: "assets/images/photo.png" };

  it("gives back the draft's own asset, and nothing is written", async () => {
    put(asset.path, PNG);
    const r = await bring([source("photo.png")], {
      drafted: async () => [asset],
      write: () => Promise.reject(new Error("nothing to write")),
    });
    expect(r).toMatchObject({ ok: true, files: [{ asset: "a_1", already: true }] });
    expect(names()).toEqual(["photo.png"]);
  });

  it("adds one only the project has: the draft doesn't know it", async () => {
    put(asset.path, PNG);
    writeProject([asset]);
    let calls: OperationCall[] = [];
    const r = await bring([source("photo.png")], {
      drafted: async () => [],
      write: async (given) => {
        calls = given;
        return null;
      },
    });
    expect(r).toMatchObject({ ok: true, files: [{ already: false, path: asset.path }] });
    expect(calls).toHaveLength(1);
    expect(names()).toEqual(["photo.png"]);
  });

  it("keeps a copy that the draft lists after a write that failed, and any while it can't tell", async () => {
    const no = { code: "test.no", message: say`No.` };
    for (const [after, left] of [
      [async (path: string) => [{ ...asset, path }], 1],
      [async () => null, 2],
      [async () => [], 2],
    ] as const) {
      let path: string | undefined;
      const r = await bring([source(`n${left}.png`, pngFile(30, 20 + names().length))], {
        drafted: async () => (path === undefined ? [] : after(path)),
        write: async (_, [file]) => {
          path = file?.path;
          return no;
        },
      });
      expect(r).toMatchObject({ ok: false, refusal: no });
      expect(names()).toHaveLength(left);
    }
  });

  it("copies nothing when the draft can't be read", async () => {
    const r = await bring([source("photo.png")], { drafted: async () => null });
    expect(r).toMatchObject({ ok: false, refusal: { code: "import.project" } });
    expect(names()).toEqual([]);
  });
});
