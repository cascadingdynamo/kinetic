/**
 * Find File… (#62), main's side: the one import with `relink` (import-files.ts, moved-files.ts).
 * The file picked goes to an asset that is there, and other missing files that moved with it come
 * along. Real files in a temporary folder that stands for the user's home.
 */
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
import { basename, dirname, join, sep } from "node:path";
import { say } from "@kinetic/engine";
import type { OperationCall, Refusal } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type FileIo, type FileStamp, REAL_IO, slowIo } from "../../src/main/atomic-file.js";
import { type ImportOptions, importFiles } from "../../src/main/import-files.js";
import { movedAlong } from "../../src/main/moved-files.js";
import { applyProjectBatch } from "../../src/main/project-write.js";
import { agentWordProblems } from "../agent-words.js";
import { ftyp, pngFile, wavFile } from "../helpers/media-files.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { slowRelinkMs, slowWritesMs } from "../helpers/test-timeouts.js";
import { fakeTimeIo } from "./helpers/fake-time-io.js";

let home: string;
let dir: string;
let downloads: string;
const PNG = pngFile(30, 20);
const SECRET = pngFile(77, 77);
/** Enough of a font for its header. */
const FONT = Buffer.concat([Buffer.from([0, 1, 0, 0]), Buffer.alloc(60)]);

beforeEach(() => {
  home = realTempDir("kinetic-find-");
  dir = join(home, "projects/film");
  downloads = join(home, "Downloads");
  mkdirSync(dir, { recursive: true });
  mkdirSync(downloads);
  // what os.homedir() reads, here and on Windows
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  calls = [];
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

/** Writes a file at a full path, with the folders it needs. */
function put(at: string, bytes: Buffer | string = PNG): string {
  mkdirSync(dirname(at), { recursive: true });
  writeFileSync(at, bytes);
  return at;
}
type Asset = { id: string; type: "image" | "audio" | "font"; path: string };
/** The project's assets: ids and paths, all pictures unless the ending says a sound or a font. */
function lists(paths: Record<string, string>): void {
  const typeOf = (p: string) => (/wav$/.test(p) ? "audio" : /ttf$/.test(p) ? "font" : "image");
  const assets = Object.entries(paths).map(([id, path]) => ({ id, type: typeOf(path), path }));
  const settings = { width: 100, height: 100, fps: 30, durationFrames: 30, background: "#000000" };
  writeFileSync(
    join(dir, "project.json"),
    JSON.stringify({ schemaVersion: 3, name: "Film", settings, assets, tracks: [] }),
  );
}
const paths = (): Record<string, string> =>
  Object.fromEntries(
    (JSON.parse(readFileSync(join(dir, "project.json"), "utf8")).assets as Asset[]).map((a) => [
      a.id,
      a.path,
    ]),
  );
/** Every file in the project's assets folder. */
const copies = () =>
  existsSync(join(dir, "assets"))
    ? readdirSync(join(dir, "assets"), { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => e.name)
        .sort()
    : [];

let calls: { batch: OperationCall[]; undo: OperationCall[] }[] = [];
const write = async (batch: OperationCall[]): Promise<Refusal | null> => {
  const r = await applyProjectBatch(dir, batch);
  if ("problem" in r) return r.refusal ?? { code: "test.refused", message: r.reason };
  calls.push({ batch, undo: r.inverse });
  return null;
};
const never = () => Promise.reject(new Error("nothing to write"));
const fault = (code: string) => Object.assign(new Error(code), { code });
/** Finds `picked` for the asset, `logo` unless named. */
function find(picked: string, o: Partial<ImportOptions> = {}, asset = "logo", missing = true) {
  const assets = JSON.parse(readFileSync(join(dir, "project.json"), "utf8")).assets as Asset[];
  const shown = assets.find((a) => a.id === asset);
  const relink = {
    asset,
    sessionId: 1,
    type: shown?.type ?? "image",
    path: shown?.path ?? "assets/images/logo.png",
    missing,
  };
  return importFiles({ dir, files: [picked], relink, write, ...o });
}

/** The disk, with the folders of `other` on disks of their own. */
function drives(...other: string[]): Partial<FileIo> {
  const on = (path: string, stamp: FileStamp): FileStamp => {
    const n = other.findIndex((at) => path === at || path.startsWith(at + sep));
    return n < 0 ? stamp : { ...stamp, dev: BigInt(n + 1) };
  };
  return {
    stamp: async (path) => on(path, await REAL_IO.stamp(path)),
    open: async (path, how) => {
      const file = await REAL_IO.open(path, how);
      return { ...file, stamp: async () => on(path, await file.stamp()) };
    },
  };
}

/** Every place outside the project that is looked at, by the step that did. */
function watched() {
  const seen: string[] = [];
  const io = Object.fromEntries(
    Object.entries(REAL_IO).map(([step, fn]) => [
      step,
      (...args: unknown[]) => {
        const at = args[0];
        if (typeof at === "string" && at !== dir && !at.startsWith(dir + sep))
          seen.push(`${step} ${at}`);
        return (fn as (...a: unknown[]) => unknown)(...args);
      },
    ]),
  ) as unknown as FileIo;
  return { seen, io, at: (place: string) => seen.filter((s) => s.includes(place)) };
}

it.each([
  { missing: true, listed: 60 },
  { missing: true, listed: 7 },
  { missing: true, listed: 4 },
  { missing: false, listed: 4 },
  { missing: false, listed: 2 },
])(
  "fits the Assets window's disk budget with $listed assets (missing: $missing)",
  async ({ missing, listed }) => {
    const logo = { id: "logo", type: "image", path: "assets/images/logo.png" } as const;
    const rest = Array.from({ length: listed - 1 }, (_, i) => [`p${i}`, `assets/images/${i}.png`]);
    lists({ logo: logo.path, ...Object.fromEntries(rest) });
    if (!missing) put(join(dir, logo.path), pngFile(30, 20, { fill: 90 }));
    const pick = put(join(downloads, "new.png"), pngFile(20, 30, { fill: 200 }));
    const slow = 400;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    try {
      const ft = fakeTimeIo();
      const io = slowIo(ft.io, slow);
      const budget =
        slowRelinkMs(listed, missing ? "find" : "replace", slow) + slowWritesMs(1, slow);
      const work = find(
        pick,
        {
          io,
          write: async (batch, _files, choice) => {
            if (!choice) throw new Error("missing file choice");
            const relink = { files: [logo], choice, sessionId: 1 };
            const r = await applyProjectBatch(
              dir,
              batch,
              io,
              undefined,
              undefined,
              undefined,
              undefined,
              { relink },
            );
            if ("problem" in r) throw new Error(r.reason);
            return null;
          },
        },
        logo.id,
        missing,
      );
      expect(await ft.run(work, budget)).toMatchObject({ ok: true, files: [{ asset: logo.id }] });
      expect(paths().logo).toBe("assets/images/new.png");
    } finally {
      vi.useRealTimers();
    }
  },
);

describe("a project.json written by somebody else", () => {
  /** Finds the logo, picked as `picked`, and gives what became of the asset `spy`. */
  async function spied(o: { logo?: string; spy: string; picked?: string }) {
    lists({ logo: o.logo ?? "assets/images/logo.png", spy: o.spy });
    const before = paths();
    const eye = watched();
    const r = await find(put(o.picked ?? join(downloads, "logo.png")), { io: eye.io });
    expect(r).toMatchObject({ ok: true, files: [{ asset: "logo" }], refused: [] });
    expect(paths().spy).toBe(before.spy);
    const kept = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) =>
      e.isFile(),
    );
    for (const e of kept)
      expect(readFileSync(join(e.parentPath, e.name)).equals(SECRET), e.name).toBe(false);
    return eye;
  }

  it.each([
    ["up a folder", () => "assets/images/../../../../letters/scan.png"],
    ["a full path", () => join(home, "letters/scan.png")],
    ["a full path with the other slashes", () => "C:\\letters\\scan.png"],
    ["a drive", () => "C:/letters/scan.png"],
    ["the other slash", () => "assets/images/..\\..\\letters\\scan.png"],
  ])("can't name a file by %s", async (_, spy) => {
    put(join(home, "letters/scan.png"), SECRET);
    const eye = await spied({ spy: spy() });
    expect(eye.at("letters")).toEqual([]);
  });

  it("can't have a link followed, to a file or a folder: where it leads isn't even looked at", async () => {
    put(join(home, "letters/scan.png"), SECRET);
    symlinkSync(join(home, "letters/scan.png"), join(downloads, "scan.png"));
    symlinkSync(join(home, "letters"), join(downloads, "pics"), "junction");
    for (const spy of ["assets/images/scan.png", "assets/images/pics/scan.png"]) {
      const eye = await spied({ spy });
      expect(eye.at("letters")).toEqual([]);
      expect(eye.at("scan.png").filter((s) => !s.startsWith("readlink "))).toEqual([]);
    }
  });

  it("gets nothing from beside the file that a picked link leads to", async () => {
    put(join(home, "letters/scan.png"), SECRET);
    put(join(home, "letters/real.png"));
    const link = join(downloads, "linked.png");
    symlinkSync(join(home, "letters/real.png"), link);
    lists({ logo: "assets/images/logo.png", spy: "assets/images/scan.png" });
    const eye = watched();
    expect(await find(link, { io: eye.io })).toMatchObject({ files: [{ asset: "logo" }] });
    expect(paths().spy).toBe("assets/images/scan.png");
    expect(eye.at(join(downloads, "scan.png"))).not.toEqual([]);
    expect(eye.at(join("letters", "scan.png"))).toEqual([]);
  });

  it("can't climb past a folder with another name", async () => {
    put(join(home, "letters/scan.png"), SECRET);
    put(join(downloads, "letters/scan.png"), SECRET);
    // neither beside the folder it was picked in, nor below that: the project had it elsewhere
    const eye = await spied({ spy: "letters/scan.png" });
    expect(eye.at("letters")).toEqual([]);
    // one name fits, the next doesn't: "films" stands for the project's "media"
    put(join(home, "films/letters/scan.png"), SECRET);
    const further = await spied({
      logo: "media/images/logo.png",
      spy: "letters/scan.png",
      picked: join(home, "films/images/logo.png"),
    });
    expect(further.at("letters")).toEqual([]);
  });

  it("can't reach the user's home folder by the name of a folder in it", async () => {
    put(join(home, "Pictures/scan.png"), SECRET);
    const eye = await spied({ logo: "Downloads/logo.png", spy: "Pictures/scan.png" });
    expect(eye.at("Pictures")).toEqual([]);
    // what lay beside it still comes along
    lists({ logo: "Downloads/logo.png", a: "Downloads/a.png" });
    put(join(downloads, "a.png"), pngFile(3, 3));
    expect(await find(join(downloads, "logo.png"))).toMatchObject({ files: [{}, { asset: "a" }] });
    // nor with a file that lies in the home folder itself, or above it
    const loose = await spied({
      logo: "logo.png",
      spy: "Pictures/scan.png",
      picked: join(home, "logo.png"),
    });
    expect(loose.at("Pictures")).toEqual([]);
    vi.stubEnv("HOME", join(home, "me"));
    vi.stubEnv("USERPROFILE", join(home, "me"));
    mkdirSync(join(home, "me"));
    const above = await spied({
      logo: "logo.png",
      spy: "Pictures/scan.png",
      picked: join(home, "logo.png"),
    });
    expect(above.at("Pictures")).toEqual([]);
  });

  it("reaches nothing outside the project when the file picked lies in it, also behind a link", async () => {
    dir = join(downloads, "film");
    mkdirSync(dir);
    put(join(downloads, "tax/scan.png"), SECRET);
    const spy = "Downloads/tax/scan.png";
    const picked = join(dir, "images/logo.png");
    const eye = await spied({ logo: "Downloads/film/images/logo.png", spy, picked });
    expect(eye.at("tax")).toEqual([]);
    expect(paths().logo).toBe("images/logo.png");
    // a link that came with the project, to a folder beside it
    mkdirSync(join(downloads, "stuff"));
    symlinkSync(join(downloads, "stuff"), join(dir, "pics"), "junction");
    symlinkSync(dir, join(home, "shortcut"), "junction");
    for (const project of [dir, join(home, "shortcut")]) {
      const linked = join(project, "pics/logo.png");
      const o = { logo: "Downloads/stuff/logo.png", spy, picked: linked };
      expect((await spied(o)).at("tax")).toEqual([]);
    }
  });

  it.runIf(process.platform === "darwin")(
    "can't get further by the second path a Mac has for every folder",
    async () => {
      const second = (at: string) => join("/System/Volumes/Data", at);
      put(join(home, "Pictures/scan.png"), SECRET);
      const logo = "Downloads/logo.png";
      await spied({ logo, spy: "Pictures/scan.png", picked: second(join(home, logo)) });
      dir = join(downloads, "film");
      mkdirSync(dir);
      put(join(downloads, "tax/scan.png"), SECRET);
      const picked = second(join(dir, "images/logo.png"));
      const spy = "Downloads/tax/scan.png";
      await spied({ logo: "Downloads/film/images/logo.png", spy, picked });
      // nor from a folder at the top of the disk, which holds the home folder under that name
      vi.stubEnv("HOME", "/Users/me");
      const io: FileIo = {
        ...REAL_IO,
        realpath: async (at) => at,
        readlink: () => Promise.reject(fault("EINVAL")),
        stamp: async () => ({ ...(await REAL_IO.stamp(home)), ino: 0n }),
      };
      const found = { file: second("/Applications/logo.png"), path: "Applications/logo.png" };
      const scan = "Users/me/Pictures/scan.png";
      expect(await movedAlong(found, [scan], "/Users/me/film", io)).toEqual(new Map());
    },
  );

  it("can't reach another drive, beside the one picked from or inside it", async () => {
    vi.stubEnv("HOME", join(home, "me"));
    vi.stubEnv("USERPROFILE", join(home, "me"));
    const [usb, backup] = [join(home, "Volumes/USB"), join(home, "Volumes/Backup")];
    const inside = join(usb, "images/inside");
    for (const at of [backup, inside]) put(join(at, "scan.png"), SECRET);
    put(join(usb, "a.png"), pngFile(3, 3));
    const listed = {
      logo: "Volumes/USB/images/logo.png",
      spy: "Volumes/Backup/scan.png",
      spy2: "Volumes/USB/images/inside/scan.png",
      a: "Volumes/USB/a.png",
    };
    lists(listed);
    // "inside" first: it is on its own disk, not on the one around it
    const eye = watched();
    const io = { ...eye.io, ...drives(inside, usb, backup) };
    const r = await find(put(join(usb, "images/logo.png")), { io });
    // the climb ends at the drive itself: the other one isn't even looked at
    expect(eye.at("Backup")).toEqual([]);
    expect(r).toMatchObject({ ok: true, files: [{ asset: "logo" }, { asset: "a" }], refused: [] });
    expect(paths()).toMatchObject({ spy: listed.spy, spy2: listed.spy2 });
    expect(copies()).toEqual(["a.png", "logo.png"]);
  });

  it.each(["con.png", "NUL", "com1.wav", "aux/scan.png", "scan.png:hidden"])(
    "can't name a device or a part of a file (%s)",
    async (name) => {
      if (process.platform !== "win32") put(join(downloads, name), SECRET);
      const eye = await spied({ spy: `assets/images/${name}` });
      expect(eye.at(join(downloads, name.split("/")[0] ?? ""))).toEqual([]);
    },
  );

  it("can't name a file by a short name that Windows gives it", async () => {
    const [short, long] = ["SCAN~1.PNG", "scan of my passport.png"].map((n) => join(downloads, n));
    put(long as string, SECRET);
    lists({ logo: "assets/images/logo.png", spy: "assets/images/SCAN~1.PNG" });
    const realpath = (p: string) => REAL_IO.realpath(p === short ? (long as string) : p);
    const r = await find(put(join(downloads, "logo.png")), { io: { realpath } });
    expect(r).toMatchObject({ ok: true, files: [{ asset: "logo" }] });
    expect(paths().spy).toBe("assets/images/SCAN~1.PNG");
    expect(copies()).toEqual(["logo-2.png"]);
  });

  it("can't name a place in an archive", async () => {
    put(join(downloads, "pack.asar/scan.png"), SECRET);
    put(join(downloads, "own.asar"), SECRET);
    await spied({ spy: "assets/images/pack.asar/scan.png" });
    await spied({ spy: "assets/images/own.asar" });
  });

  it.each([
    ["scan.png", Buffer.from("a private letter")],
    ["scan.png", wavFile(1)],
    ["scan.png", FONT],
    ["scan.png", ftyp("qt  ")],
    ["scan.png", Buffer.alloc(0)],
    ["voice.wav", PNG],
    ["voice.wav", Buffer.from("a private letter")],
    ["type.ttf", PNG],
    ["type.ttf", Buffer.from("a private letter")],
  ])("gets no %s that isn't one", async (name, bytes) => {
    put(join(downloads, name), bytes);
    await spied({ spy: `assets/images/${name}` });
    expect(copies()).toEqual(["logo-2.png"]);
  });

  it("gets no file swapped in through a link once its place was looked at", async () => {
    lists({ logo: "assets/images/logo.png", spy: "assets/images/pics/scan.png" });
    put(join(home, "letters/scan.png"), SECRET);
    const pics = join(downloads, "pics");
    const scan = put(join(pics, "scan.png"));
    let swapped = false;
    const io: Partial<FileIo> = {
      open: (path, how) => {
        if (path === scan && !swapped) {
          swapped = true;
          renameSync(pics, `${pics}-aside`);
          symlinkSync(join(home, "letters"), pics, "junction");
        }
        return REAL_IO.open(path, how);
      },
    };
    expect(await find(put(join(downloads, "logo.png")), { io })).toMatchObject({
      ok: true,
      files: [{ asset: "logo" }],
      refused: [],
    });
    expect(swapped).toBe(true);
    expect(paths().spy).toBe("assets/images/pics/scan.png");
    expect(copies()).toEqual(["logo-2.png"]);
  });

  it("has nothing listed, and nothing looked at but the places that its paths name", async () => {
    lists({
      logo: "assets/images/logo.png",
      a: "assets/images/a.png",
      b: "assets/images/icons/b.png",
      sound: "assets/audio/voice.wav",
    });
    put(join(downloads, "a.png"), pngFile(3, 3));
    put(join(downloads, "tax/2026.png"), SECRET);
    const eye = watched();
    const picked = put(join(downloads, "logo.png"));
    expect(await find(picked, { io: eye.io })).toMatchObject({ files: [{}, { asset: "a" }] });
    const places = [picked, "a.png", "icons", "icons/b.png"].map((p) =>
      p === picked ? p : join(downloads, p),
    );
    // the folder it was picked in and those above, by themselves
    const allowed = [...places, downloads, "/System/Volumes/Data"];
    for (let at = home; ; at = dirname(at)) {
      allowed.push(at);
      if (at === dirname(at)) break;
    }
    expect(eye.seen.filter((s) => !allowed.includes(s.slice(s.indexOf(" ") + 1)))).toEqual([]);
    expect(eye.seen.filter((s) => s.startsWith("readdir"))).toEqual([]);
  });
});

describe("the other missing files", () => {
  const moved = () => join(home, "backup/old film");

  it("come along from a folder that was moved whole, as one change that one Undo takes back", async () => {
    lists({
      logo: "assets/images/logo.png",
      pic: "assets/images/more/pic.png",
      voice: "assets/audio/voice.wav",
      type: "fonts/type.ttf",
      lost: "assets/images/lost.png",
    });
    const before = readFileSync(join(dir, "project.json"), "utf8");
    put(join(moved(), "assets/images/more/pic.png"), pngFile(4, 4));
    put(join(moved(), "assets/audio/voice.wav"), wavFile(1));
    put(join(moved(), "fonts/type.ttf"), FONT);
    // the one picked may have another name
    const picked = put(join(moved(), "assets/images/new logo.png"));
    const found = {
      logo: "assets/images/new logo.png",
      pic: "assets/images/pic.png",
      // never the name a missing file has: an Undo would find another file there
      voice: "assets/audio/voice-2.wav",
      type: "assets/fonts/type.ttf",
    };
    for (const turn of ["first", "again, with the copies that the Undo left"]) {
      const r = await find(picked);
      expect(r, turn).toMatchObject({ ok: true, refused: [] });
      if (!r.ok) throw new Error("refused");
      expect(Object.fromEntries(r.files.map((f) => [f.asset, f.path]))).toEqual(found);
      expect(paths()).toEqual({ ...found, lost: "assets/images/lost.png" });
      expect(copies()).toEqual(["new logo.png", "pic.png", "type.ttf", "voice-2.wav"]);
      expect(calls).toHaveLength(1);
      const [{ batch, undo } = { batch: [], undo: [] }] = calls.splice(0);
      expect(new Set(batch.map((c) => c.type))).toEqual(new Set(["setAssetPath"]));
      await applyProjectBatch(dir, undo, {}, undefined, undefined, undefined, undefined, {
        step: "undo",
      });
      expect(readFileSync(join(dir, "project.json"), "utf8")).toBe(before);
    }
  });

  it("come only out of the asset's own old folder where no folder has its name", async () => {
    lists({
      logo: "assets/images/logo.png",
      a: "assets/images/a.png",
      deep: "assets/images/icons/deep.png",
      voice: "assets/audio/voice.wav",
      other: "assets/old/logo.png",
      top: "a.png",
    });
    put(join(downloads, "a.png"), pngFile(3, 3));
    put(join(downloads, "icons/deep.png"), pngFile(4, 4));
    put(join(downloads, "voice.wav"), wavFile(1));
    put(join(downloads, "audio/voice.wav"), wavFile(1));
    expect(await find(put(join(downloads, "logo.png")))).toMatchObject({
      files: [{ asset: "logo" }, { asset: "a" }, { asset: "deep" }],
    });
    // the same file name in another folder of the project is another file
    expect(paths()).toMatchObject({
      other: "assets/old/logo.png",
      voice: "assets/audio/voice.wav",
      top: "a.png",
    });
  });

  it("are looked for as far up as the folders' names match", async () => {
    lists({
      logo: "media/2024/images/logo.png",
      sound: "media/2024/sounds/a.wav",
      year: "media/2023/b.png",
      out: "assets/images/c.png",
    });
    const root = join(home, "disk/archive");
    put(join(root, "2024/sounds/a.wav"), wavFile(1));
    put(join(root, "2023/b.png"), pngFile(5, 5));
    put(join(root, "assets/images/c.png"), pngFile(6, 6));
    put(join(home, "disk/assets/images/c.png"), pngFile(6, 6));
    expect(await find(put(join(root, "2024/images/logo.png")))).toMatchObject({
      files: [{ asset: "logo" }, { asset: "sound" }, { asset: "year" }],
    });
    expect(paths().out).toBe("assets/images/c.png");
  });

  it("have their folders' names compared as the disk does it", async () => {
    lists({ logo: "assets/images/logo.png", voice: "assets/audio/voice.wav" });
    const picked = put(join(moved(), "Assets/Images/logo.png"));
    const voice = put(join(moved(), "Assets/Audio/Voice.WAV"), wavFile(1));
    const alike = existsSync(voice.toLowerCase().replace(moved().toLowerCase(), moved()));
    const r = await find(picked);
    expect(r).toMatchObject({ ok: true, files: alike ? [{}, { asset: "voice" }] : [{}] });
  });

  it("keep two assets of one missing file on one file", async () => {
    lists({ logo: "assets/images/logo.png", twin: "assets/images/logo.png" });
    expect(await find(put(join(downloads, "logo.png")))).toMatchObject({ files: [{}, {}] });
    expect(paths()).toEqual({ logo: "assets/images/logo-2.png", twin: "assets/images/logo-2.png" });
    expect(copies()).toEqual(["logo-2.png"]);
    // whatever the one picked is called
    lists({ logo: "assets/images/old.png", twin: "assets/images/old.png" });
    expect(await find(put(join(downloads, "new.png")))).toMatchObject({ files: [{}, {}] });
    expect(new Set(Object.values(paths())).size).toBe(1);
  });

  it("are the ones that are missing now: not one that is there, nor one the disk can't tell of", async () => {
    lists({
      logo: "assets/images/logo.png",
      there: "assets/images/there.png",
      locked: "assets/images/locked.png",
      a: "assets/images/a.png",
    });
    put(join(dir, "assets/images/there.png"), pngFile(8, 8));
    for (const name of ["there.png", "locked.png", "a.png"])
      put(join(downloads, name), pngFile(9, 9, { fill: name.length }));
    const eye = watched();
    const io: FileIo = {
      ...eye.io,
      stamp: (path) =>
        path === join(dir, "assets/images/locked.png")
          ? Promise.reject(fault("EACCES"))
          : REAL_IO.stamp(path),
    };
    expect(await find(put(join(downloads, "logo.png")), { io })).toMatchObject({
      files: [{ asset: "logo" }, { asset: "a" }],
    });
    for (const name of ["there.png", "locked.png"])
      expect(eye.at(name).filter((s) => s.startsWith("open"))).toEqual([]);
    expect(paths()).toMatchObject({
      there: "assets/images/there.png",
      locked: "assets/images/locked.png",
    });
  });
});

describe("an asset whose path was written by hand", () => {
  it.each(["./images/logo.png", "images//logo.png", "a/../logo.png", "images\\logo.png"])(
    "gets the file picked, and Undo gives its path back (%s)",
    async (path) => {
      lists({ logo: path, a: "images/a.png" });
      const before = readFileSync(join(dir, "project.json"), "utf8");
      for (const at of ["a.png", "images/a.png"]) put(join(downloads, at), pngFile(3, 3));
      const r = await find(put(join(downloads, "logo.png")));
      expect(r).toMatchObject({ ok: true, files: [{ asset: "logo" }], refused: [] });
      // such a path says nothing about where the others are
      expect(paths()).toEqual({ logo: r.ok && r.files[0]?.path, a: "images/a.png" });
      const undo = calls[0]?.undo ?? [];
      await applyProjectBatch(dir, undo, {}, undefined, undefined, undefined, undefined, {
        step: "undo",
      });
      expect(readFileSync(join(dir, "project.json"), "utf8")).toBe(before);
    },
  );

  it("is left alone when it leads out of the project: that is another fault", async () => {
    for (const path of ["../out/logo.png", join(home, "out/logo.png")]) {
      lists({ logo: path });
      const r = await find(put(join(downloads, "logo.png")), { write: never });
      expect(r).toEqual({ ok: true, files: [], refused: [] });
    }
  });
});

describe("the picked file", () => {
  /** Nothing changed, and nothing was copied: another file that would have been found neither. */
  async function refuses(o: Partial<ImportOptions>, picked: string, asset?: string) {
    const before = readFileSync(join(dir, "project.json"), "utf8");
    const had = copies();
    const r = await find(picked, o, asset);
    expect(calls).toEqual([]);
    expect(readFileSync(join(dir, "project.json"), "utf8")).toBe(before);
    expect(copies()).toEqual(had);
    if (r.ok) throw new Error("not refused");
    expect(r.refused).toHaveLength(1);
    expect(r.refused[0]?.refusal).toEqual(r.refusal);
    expect(r.refusal.message).toContain(basename(picked));
    expect(r.refusal.message).not.toContain("Downloads");
    expect(agentWordProblems(r.refusal.message)).toEqual([]);
    return r.refusal;
  }
  beforeEach(() => {
    lists({
      logo: "assets/images/logo.png",
      voice: "assets/audio/voice.wav",
      type: "assets/fonts/type.ttf",
      a: "assets/images/a.png",
    });
    put(join(downloads, "a.png"), pngFile(3, 3));
  });

  it("must be of the asset's kind, whatever its name says", async () => {
    const of = { image: PNG, audio: wavFile(1), font: FONT };
    const words = { image: "a picture", audio: "a sound", font: "a font" };
    for (const [asset, kind, name] of [
      ["logo", "image", "logo.png"],
      ["voice", "audio", "voice.wav"],
      ["type", "font", "type.ttf"],
    ] as const)
      for (const other of ["image", "audio", "font"] as const) {
        if (other === kind) continue;
        const { code, message } = await refuses({}, put(join(downloads, name), of[other]), asset);
        expect(code).toBe("import.otherKind");
        expect(message).toContain(`It is ${words[other]}, and`);
        expect(message).toContain(words[kind]);
      }
  });

  it("stops everything where it can't come in, with its own reason", async () => {
    const at = join(downloads, "logo.png");
    expect(await refuses({}, at)).toMatchObject({ code: "import.notFound" });
    put(at, "notes");
    expect(await refuses({}, at)).toMatchObject({ code: "import.unsupported" });
    put(at, PNG.subarray(0, 40));
    expect(await refuses({}, at)).toMatchObject({ code: "import.damaged" });
    put(at, PNG);
    // in use, or its drive pulled out: at once, and halfway
    for (const code of ["EBUSY", "ENXIO"])
      for (const turn of [1, 2]) {
        let opens = 0;
        const open: FileIo["open"] = (path, how) =>
          path === at && ++opens === turn ? Promise.reject(fault(code)) : REAL_IO.open(path, how);
        expect(await refuses({ io: { open } }, at)).toMatchObject({ code: "import.unreadable" });
      }
  });

  it("is used where it is when it lies in the project, and so are the others", async () => {
    const media = join(dir, "media");
    // the same bytes under another asset's name: the file picked is the one that counts
    put(join(dir, "assets/images/copy.png"), PNG);
    lists({
      logo: "assets/images/logo.png",
      a: "assets/images/a.png",
      copy: "assets/images/copy.png",
    });
    put(join(media, "a.png"), pngFile(3, 3));
    expect(await find(put(join(media, "logo.png")))).toMatchObject({ files: [{}, {}] });
    expect(paths()).toMatchObject({ logo: "media/logo.png", a: "media/a.png" });
    expect(copies()).toEqual(["copy.png"]);
  });

  it("is copied from where no asset may be", async () => {
    await find(put(join(dir, ".kinetic/cache/logo.png")));
    expect(paths().logo).toBe("assets/images/logo-2.png");
  });
});

describe("when files change during the import", () => {
  const own = () => join(dir, "assets/images/logo.png");
  const listed = { logo: "assets/images/logo.png", a: "assets/images/a.png" };
  let picked: string;
  let sibling: string;
  beforeEach(() => {
    lists(listed);
    picked = put(join(downloads, "logo.png"));
    sibling = put(join(downloads, "a.png"), pngFile(3, 3));
  });

  /** Only the file id distinguishes the two versions. */
  function swap(file: string) {
    const other = put(join(downloads, "other"), Buffer.alloc(readFileSync(file).length, 7));
    const time = new Date(1_700_000_000_000);
    for (const path of [file, other]) utimesSync(path, time, time);
    return () => renameSync(other, file);
  }

  function swapBeforeCopy(file: string) {
    const replace = swap(file);
    return (done: number, total: number) => {
      if (done === 0 && total > 0) replace();
    };
  }

  it.each([true, false])("refuses a swapped pick before copying (missing %s)", async (missing) => {
    if (!missing) put(own(), pngFile(9, 9));
    const before = copies();
    const r = await find(picked, { progress: swapBeforeCopy(picked) }, "logo", missing);
    expect(readFileSync(picked)).not.toEqual(PNG);
    expect(r).toMatchObject({ ok: false, refusal: { code: "import.changed" } });
    expect(calls).toEqual([]);
    expect(paths()).toEqual(listed);
    expect(copies()).toEqual(before);
  });

  it("leaves a swapped sibling missing and brings in the picked file", async () => {
    const r = await find(picked, { progress: swapBeforeCopy(sibling) });
    expect(r).toMatchObject({ ok: true, files: [{ asset: "logo" }], refused: [] });
    expect(paths()).toEqual({ ...listed, logo: "assets/images/logo-2.png" });
    expect(copies()).toEqual(["logo-2.png"]);
  });

  it("refuses the picked file before comparing its bytes with a spare copy", async () => {
    const spare = put(join(dir, "assets/images/logo-2.png"), Buffer.alloc(PNG.length, 7));
    const replace = swap(picked);
    const open: FileIo["open"] = (path, how) => {
      if (path === spare) replace();
      return REAL_IO.open(path, how);
    };
    const r = await find(picked, { io: { open } });
    expect(readFileSync(picked)).toEqual(readFileSync(spare));
    expect(r).toMatchObject({ ok: false, refusal: { code: "import.changed" } });
    expect(calls).toEqual([]);
    expect(paths()).toEqual(listed);
    expect(copies()).toEqual(["logo-2.png"]);
  });

  it.each(["pick", "own", "sibling"])(
    "checks the %s again after comparing bytes",
    async (which) => {
      const along = which === "sibling";
      const source = along ? sibling : picked;
      const other = put(along ? join(dir, "assets/images/a-2.png") : own(), readFileSync(source));
      const changed = which === "own" ? other : source;
      const before = copies();
      let opens = 0;
      const open: FileIo["open"] = async (path, how) => {
        const file = await REAL_IO.open(path, how);
        if (path !== changed || ++opens !== (changed === source ? 2 : 1)) return file;
        return {
          ...file,
          async read(into, at) {
            // An in-place edit can give a false mismatch as well as a false match.
            if (which === "own") writeFileSync(path, Buffer.alloc(PNG.length, 7));
            const n = await file.read(into, at);
            if (which !== "own") writeFileSync(path, "changed");
            utimesSync(path, 100, 100);
            return n;
          },
        };
      };
      const r = await find(picked, { io: { open } }, "logo", along);
      if (along) {
        expect(r).toMatchObject({ ok: true, files: [{ asset: "logo" }], refused: [] });
        expect(paths()).toEqual({ ...listed, logo: "assets/images/logo-2.png" });
      } else {
        expect(r).toMatchObject({ ok: false, refusal: { code: "import.changed" } });
        expect(paths()).toEqual(listed);
        expect(calls).toEqual([]);
        expect(copies()).toEqual(before);
      }
    },
  );

  it.each(["own", "listed", "spare"] as const)(
    "refuses a temporary swap while opening the %s file for comparison",
    async (which) => {
      const name = { own: listed.logo, listed: listed.a, spare: "assets/images/logo-2.png" };
      const different = Buffer.alloc(PNG.length, 7);
      const other = put(join(dir, name[which]), which === "own" ? PNG : different);
      const substitute = put(join(downloads, "other"), which === "own" ? different : PNG);
      for (const path of [other, substitute]) utimesSync(path, 100, 100);
      const before = copies();
      let reads = 0;
      const open: FileIo["open"] = async (path, how) => {
        if (path !== other) return REAL_IO.open(path, how);
        renameSync(path, path + ".aside");
        renameSync(substitute, path);
        try {
          const file = await REAL_IO.open(path, how);
          return {
            ...file,
            read(into, at) {
              reads++;
              return file.read(into, at);
            },
          };
        } finally {
          renameSync(path, substitute);
          renameSync(path + ".aside", path);
        }
      };
      const r = await find(picked, { io: { open } }, "logo", false);
      expect(r).toMatchObject({ ok: false, refusal: { code: "import.changed" } });
      expect(reads).toBe(0);
      expect(calls).toEqual([]);
      expect(paths()).toEqual(listed);
      expect(copies()).toEqual(before);
    },
  );

  const nothing = { ok: true, files: [], refused: [] };

  it("is left alone, and so are the others, when its file is back", async () => {
    put(own(), pngFile(9, 9));
    for (const file of [picked, own()]) expect(await find(file, { write: never })).toEqual(nothing);
    expect(copies()).toEqual(["logo.png"]);
  });

  it("reports the saved asset when the one on screen differs, without naming its folder in Output", async () => {
    const relink = {
      asset: "logo",
      type: "image",
      path: "unsaved.png",
      missing: true,
      sessionId: 1,
    } as const;
    const r = await find(picked, { relink, write: never });
    if (r.ok) throw new Error("A stale choice passed");
    expect(r.refusal.code).toBe("conflict.changedSince");
    expect(r.refusal.conflicts).toEqual([
      { path: ["assets", "logo"], now: { id: "logo", type: "image", path: listed.logo } },
    ]);
    expect(r.refusal.message).not.toContain("assets/images");
    expect(copies()).toEqual([]);
  });

  it("reports a missing asset without a current value", async () => {
    lists({ a: listed.a });
    const r = await find(picked, { write: never });
    if (r.ok) throw new Error("A missing asset passed");
    expect(r.refusal.code).toBe("conflict.changedSince");
    expect(r.refusal.conflicts).toStrictEqual([{ path: ["assets", "logo"] }]);
    expect(copies()).toEqual([]);
  });

  it.each([
    ["its file comes back", () => void put(own(), pngFile(9, 9)), ["logo.png"]],
    ["it is removed", () => lists({ a: listed.a }), []],
    ["it gets another path", () => lists({ ...listed, logo: "assets/images/else.png" }), []],
  ])("is left alone when %s while the new one is copied", async (_, happens, left) => {
    // at the first piece, and once every copy has its name
    for (const from of [0, 1]) {
      let at = 0;
      const progress = (done: number, total: number) => {
        if (from === 0 ? done > 0 : done === total) at++;
        if (at === (from === 0 ? 1 : 2)) happens();
      };
      expect(await find(picked, { progress, write: never })).toEqual(nothing);
      expect(at).toBeGreaterThan(from);
      expect(copies()).toEqual(left);
      rmSync(join(dir, "assets"), { recursive: true });
      lists(listed);
    }
  });

  it("is left alone when it is one of the others, and its copy goes", async () => {
    for (const happens of [
      () => void put(join(dir, listed.a), pngFile(9, 9)),
      () => lists({ logo: listed.logo }),
    ]) {
      const progress = (done: number, total: number) => {
        if (done === total) happens();
      };
      const r = await find(picked, { progress });
      expect(r).toMatchObject({ ok: true, files: [{ asset: "logo" }] });
      if (r.ok) expect(r.files).toHaveLength(1);
      expect(copies().filter((n) => n !== "a.png")).toEqual(["logo-2.png"]);
      rmSync(join(dir, "assets"), { recursive: true });
      lists(listed);
    }
  });

  it("stays as it is when another program changes its new file before the change is made", async () => {
    // one of the others: the rest comes in all the same
    const touch = (name: string) => (done: number, total: number) => {
      const at = join(dir, "assets/images", name);
      if (done === total && existsSync(at)) writeFileSync(at, "theirs");
    };
    const r = await find(picked, { progress: touch("a-2.png") });
    expect(r).toMatchObject({ ok: true, files: [{ asset: "logo" }], refused: [] });
    expect(paths()).toMatchObject({ logo: "assets/images/logo-2.png", a: listed.a });
    // the picked one: nothing changes
    lists(listed);
    rmSync(join(dir, "assets"), { recursive: true });
    expect(await find(picked, { progress: touch("logo-2.png"), write: never })).toMatchObject({
      ok: false,
      refusal: { code: "import.changed" },
    });
    // what somebody wrote into it is theirs
    expect(copies()).toEqual(["logo-2.png"]);
  });
});

describe("when something goes wrong", () => {
  /** Three pieces and a bit, so a copy has a middle. */
  const BIG = Buffer.concat([pngFile(30, 20, { alpha: true }), Buffer.alloc(3 * 1024 * 1024, 5)]);
  const listed = { logo: "assets/images/logo.png", big: "assets/images/big.png" };
  let picked: string;
  beforeEach(() => {
    lists(listed);
    picked = put(join(downloads, "logo.png"));
    put(join(downloads, "big.png"), BIG);
  });
  async function leavesNothing(o: Partial<ImportOptions>, code: string) {
    const r = await find(picked, o);
    expect(r).toMatchObject({ ok: false, refusal: { code }, refused: [] });
    expect(paths()).toEqual(listed);
    expect(copies()).toEqual([]);
    return r;
  }
  /** The disk with a step of its open files replaced, for the files `at` picks. */
  const opened = (at: (path: string) => boolean, step: "read" | "append", code: string) => {
    let bytes = 0;
    const open: FileIo["open"] = async (path, how) => {
      const file = await REAL_IO.open(path, how);
      if (!at(path)) return file;
      const fail = (n: number) => {
        bytes += n;
        return bytes > 1.5 * 1024 * 1024;
      };
      return {
        ...file,
        ...(step === "read"
          ? {
              read: async (into: Uint8Array, from: number) =>
                fail(into.length) ? Promise.reject(fault(code)) : file.read(into, from),
            }
          : {
              append: async (piece: Uint8Array) =>
                fail(piece.length) ? Promise.reject(fault(code)) : file.append(piece),
            }),
      };
    };
    return { open };
  };
  const inAssets = (p: string) => p.includes(join("film", "assets"));

  it("the disk has no room for all of them: refused before copying, with what is missing", async () => {
    const io = { freeBytes: async () => BIG.length };
    expect(await leavesNothing({ io }, "import.diskFull")).toMatchObject({ short: PNG.length });
  });

  it.each([
    ["the disk fills up halfway", "ENOSPC", "import.diskFull"],
    ["the project's drive is pulled out", "EIO", "import.disk"],
  ])("%s", async (_, code, refusal) => {
    await leavesNothing({ io: opened(inAssets, "append", code) }, refusal);
  });

  it.each(["ENXIO", "EBUSY"])(
    "the drive of one of the others goes, or it is in use (%s): it stays missing, unsaid",
    async (code) => {
      const io = opened((p) => p === join(downloads, "big.png"), "read", code);
      expect(await find(picked, { io })).toMatchObject({
        ok: true,
        files: [{ asset: "logo" }],
        refused: [],
      });
      expect(paths()).toEqual({ ...listed, logo: "assets/images/logo-2.png" });
      expect(copies()).toEqual(["logo-2.png"]);
    },
  );

  it.each<[string, () => Partial<FileIo> | undefined]>([
    [
      "leads out of the project",
      () => {
        mkdirSync(join(dir, "assets"));
        symlinkSync(downloads, join(dir, "assets/audio"), "junction");
        return undefined;
      },
    ],
    ["is a file", () => void put(join(dir, "assets/audio"), "theirs")],
    [
      "can't be made",
      () => ({
        mkdir: (path, deep) =>
          path.endsWith("audio") ? Promise.reject(fault("EACCES")) : REAL_IO.mkdir(path, deep),
      }),
    ],
    ...["EACCES", "EPERM", "EROFS"].map((code): [string, () => Partial<FileIo>] => [
      `is there but can't be written to (${code})`,
      () => {
        mkdirSync(join(dir, "assets/audio"), { recursive: true });
        return {
          open: (path, how) =>
            how === "new" && basename(dirname(path)) === "audio"
              ? Promise.reject(fault(code))
              : REAL_IO.open(path, how),
        };
      },
    ]),
  ])("the folder for one of the others %s: it stays missing, unsaid", async (_, happens) => {
    lists({ ...listed, big: "assets/images/voice.wav" });
    put(join(downloads, "voice.wav"), wavFile(1));
    const io = happens();
    expect(await find(picked, io ? { io } : {})).toMatchObject({
      ok: true,
      files: [{ asset: "logo" }],
      refused: [],
    });
    expect(paths()).toEqual({
      logo: "assets/images/logo-2.png",
      big: "assets/images/voice.wav",
    });
  });

  it("the picked file's own folder can't be used, or the disk is full at any step: nothing changes", async () => {
    const mkdir: FileIo["mkdir"] = (path, deep) =>
      path.endsWith("audio") ? Promise.reject(fault("ENOSPC")) : REAL_IO.mkdir(path, deep);
    lists({ ...listed, big: "assets/images/voice.wav" });
    put(join(downloads, "voice.wav"), wavFile(1));
    const full = await find(picked, { io: { mkdir } });
    expect(full).toMatchObject({ ok: false, refusal: { code: "import.diskFull" } });
    expect(copies()).toEqual([]);
    // its old path is elsewhere: one that leads out isn't a missing file
    const elsewhere = { logo: "images/logo.png" };
    lists(elsewhere);
    rmSync(join(dir, "assets"), { recursive: true });
    mkdirSync(join(dir, "assets"));
    symlinkSync(downloads, join(dir, "assets/images"), "junction");
    const out = await find(picked);
    expect(out).toMatchObject({
      ok: false,
      refusal: { code: "import.folderOutside" },
      refused: [],
    });
    expect(paths()).toEqual(elsewhere);
  });

  it("it is canceled, while it copies or before it has looked for the others", async () => {
    const halfway = new AbortController();
    const progress = (done: number) => done > 1.5 * 1024 * 1024 && halfway.abort();
    await leavesNothing({ signal: halfway.signal, progress }, "import.canceled");
    const early = new AbortController();
    const io: Partial<FileIo> = {
      readlink: (path) => {
        if (path.startsWith(downloads)) early.abort();
        return REAL_IO.readlink(path);
      },
    };
    await leavesNothing({ signal: early.signal, io }, "import.canceled");
  });

  it("the change is refused", async () => {
    const refusal = { code: "test.no", message: say`No.` };
    await leavesNothing({ write: async () => refusal }, "test.no");
  });

  it("the project can't be written: refused before anything is copied", async () => {
    const file = join(dir, "project.json");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace('"schemaVersion":3', '"schemaVersion":999'),
    );
    expect(await find(picked, { write: never })).toMatchObject({
      ok: false,
      refusal: { code: "import.project" },
    });
    expect(copies()).toEqual([]);
  });

  it("Kinetic is killed before the change is made: the whole copies are used the next time", async () => {
    const no = { code: "test.killed", message: say`Killed.` };
    const io: Partial<FileIo> = {
      unlink: (p) => (p.endsWith(".tmp") ? REAL_IO.unlink(p) : Promise.reject(fault("ENODEV"))),
    };
    if (process.platform === "win32") return; // the retry there waits 2 s; same code
    await find(picked, { io, write: async () => no });
    expect(copies()).toEqual(["big-2.png", "logo-2.png"]);
    expect(await find(picked)).toMatchObject({ ok: true, files: [{}, {}] });
    expect(copies()).toEqual(["big-2.png", "logo-2.png"]);
  });
});

describe("an asset whose file is there (Replace File…)", () => {
  const replace = (picked: string, o: Partial<ImportOptions> = {}) =>
    find(picked, o, "logo", false);
  beforeEach(() => {
    lists({ logo: "assets/images/logo.png", lost: "assets/images/lost.png" });
    put(join(dir, "assets/images/logo.png"), pngFile(9, 9));
    put(join(downloads, "lost.png"), pngFile(3, 3));
  });

  it("gets the file by the same call, and nothing else is looked for", async () => {
    const eye = watched();
    expect(await replace(put(join(downloads, "logo.png")), { io: eye.io })).toMatchObject({
      ok: true,
      files: [{ asset: "logo" }],
    });
    expect(paths()).toEqual({ logo: "assets/images/logo-2.png", lost: "assets/images/lost.png" });
    expect(eye.at("lost.png")).toEqual([]);
  });

  it("changes nothing with its own file", async () => {
    const own = join(dir, "assets/images/logo.png");
    expect(await replace(own, { write: never })).toEqual({ ok: true, files: [], refused: [] });
    // picked elsewhere, also when an asset listed before it has the same bytes
    lists({ twin: "assets/images/twin.png", logo: "assets/images/logo.png" });
    put(join(dir, "assets/images/twin.png"), pngFile(9, 9));
    const same = put(join(downloads, "same.png"), pngFile(9, 9));
    expect(await replace(same, { write: never })).toEqual({ ok: true, files: [], refused: [] });
  });

  it.each(["same name", "hard link"])(
    "keeps its own file when the replacement outside the project matches a twin by %s",
    async (how) => {
      lists({ twin: "assets/images/twin.png", logo: "assets/images/logo.png" });
      const twin = put(join(dir, "assets/images/twin.png"), pngFile(9, 9));
      const picked = join(downloads, how === "same name" ? "twin.png" : "another.png");
      if (how === "same name") put(picked, pngFile(9, 9));
      else linkSync(twin, picked);
      expect(await replace(picked)).toEqual({ ok: true, files: [], refused: [] });
      expect(calls).toEqual([]);
      expect(paths().logo).toBe("assets/images/logo.png");
    },
  );

  it.each([
    ["original", "EIO"],
    ["original", "EOF"],
    ["original", "short read"],
    ["pick", "EIO"],
    ["pick", "EOF"],
    ["pick", "short read"],
  ])("leaves the asset alone when comparing the %s fails with %s", async (which, failure) => {
    const same = Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]);
    const original = put(join(dir, "assets/images/logo.png"), same);
    const picked = put(join(downloads, "same.png"), same);
    if (failure === "EIO") {
      lists({ logo: "assets/images/logo.png", twin: "assets/images/twin.png" });
      put(join(dir, "assets/images/twin.png"), same);
    }
    const before = paths();
    const had = copies();
    const broken = which === "pick" ? picked : original;
    let opens = 0;
    const open: FileIo["open"] = async (path, how) => {
      const file = await REAL_IO.open(path, how);
      // Fail only this comparison, after the header was read.
      if (path !== broken || ++opens !== (broken === picked ? 2 : 1)) return file;
      return {
        ...file,
        async read(into, at) {
          if (at + into.length < same.length) return file.read(into, at);
          if (failure === "EIO") throw fault("EIO");
          return failure === "EOF" ? 0 : file.read(into.subarray(0, same.length - at - 1), at);
        },
      };
    };
    const r = await replace(picked, { io: { open } });
    expect(paths()).toEqual(before);
    expect(copies()).toEqual(had);
    expect(calls).toEqual([]);
    expect(r).toMatchObject({ ok: false, refusal: { code: "import.unreadable" } });
  });

  it.each(["cannot open", "different bytes"])(
    "replaces an equal-sized original (%s)",
    async (why) => {
      const original = put(join(dir, "assets/images/logo.png"), Buffer.concat([PNG, Buffer.of(0)]));
      const bytes =
        why === "cannot open" ? readFileSync(original) : Buffer.concat([PNG, Buffer.of(1)]);
      const picked = put(join(downloads, "new.png"), bytes);
      const open: FileIo["open"] = (path, how) =>
        path === original && why === "cannot open"
          ? Promise.reject(fault("EACCES"))
          : REAL_IO.open(path, how);
      expect(await replace(picked, { io: { open } })).toMatchObject({
        ok: true,
        files: [{ asset: "logo" }],
      });
      expect(paths().logo).toBe("assets/images/new.png");
      expect(copies()).toEqual(["logo.png", "new.png"]);
    },
  );

  it("uses the identical twin itself when picked inside the project", async () => {
    lists({ twin: "assets/images/twin.png", logo: "assets/images/logo.png" });
    const twin = put(join(dir, "assets/images/twin.png"), pngFile(9, 9));
    expect(await replace(twin)).toMatchObject({ files: [{ asset: "logo" }] });
    expect(paths().logo).toBe("assets/images/twin.png");
  });

  it("leaves an asset's link within the project intact when it is picked again", async () => {
    const link = join(dir, "assets/images/linked.png");
    symlinkSync(join(dir, "assets/images/logo.png"), link);
    lists({ logo: "assets/images/linked.png" });
    expect(await replace(link)).toEqual({ ok: true, files: [], refused: [] });
    expect(paths().logo).toBe("assets/images/linked.png");
  });
});
