import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REAL_IO } from "../../src/main/atomic-file.js";
import { buildLoadPayload } from "../../src/main/load-payload.js";
import { type BundleComponents, loadProjectFolder } from "../../src/main/project-folder.js";
import {
  ProjectSession,
  projectFsError,
  RELOAD_DEBOUNCE_MS,
  type SessionOptions,
} from "../../src/main/project-session.js";
import { applyProjectBatch } from "../../src/main/project-write.js";
import type { ProjectPayload } from "../../src/shared/bridge.js";
import { ipcMessage, isProjectError } from "../../src/shared/project-error.js";
import { type FakeTimeIo, fakeTimeIo } from "./helpers/fake-time-io.js";
import { type FakeWatch, fakeWatch } from "./helpers/fake-watch.js";

const fx = (name: string): string => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
const temps: string[] = [];
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});
function temp(): string {
  const d = mkdtempSync(join(tmpdir(), "kinetic-session-"));
  temps.push(d);
  return d;
}

const fsErr = (code: string, path?: string) =>
  Object.assign(new Error(`${code}: oops`), { code, ...(path ? { path } : {}) });
/** chmod does not stop root, and Windows has no POSIX modes. */
const canChmod = process.platform !== "win32" && process.getuid?.() !== 0;

describe("projectFsError: file-system errors on the user's own folder are project errors", () => {
  const dir = join(tmpdir(), "proj");
  it.each([
    [
      "EACCES",
      join(dir, "components", "A.ts"),
      "Kinetic can't read components/A.ts: permission denied",
    ],
    ["EPERM", dir, "Kinetic can't read this folder: permission denied"],
    ["ENOENT", join(dir, "logo.png"), "logo.png disappeared while the project was opening"],
    ["EISDIR", join(dir, "logo.png"), "logo.png is a folder, not a file"],
    ["ENOTDIR", join(dir, "components"), "components is a file, not a folder"],
    ["ELOOP", join(dir, "loop"), "loop is a link that points back to itself"],
  ])("%s", (code, path, words) => {
    const e = projectFsError(fsErr(code, path), dir);
    expect(isProjectError(e)).toBe(true);
    expect(ipcMessage(e)).toBe(words);
  });
  it("an error outside the folder, a system limit or a non-fs error is not the project's", () => {
    expect(projectFsError(fsErr("EACCES", join(tmpdir(), "elsewhere")), dir)).toBeNull();
    expect(projectFsError(fsErr("EMFILE", join(dir, "a")), dir)).toBeNull();
    expect(projectFsError(new TypeError("x is undefined"), dir)).toBeNull();
  });
});

describe("ProjectSession", () => {
  it("sends only the version of a newer project to the page, without preferences or media", async () => {
    const dir = temp();
    const file = join(dir, "project.json");
    const bytes = Buffer.from(
      JSON.stringify({
        schemaVersion: 99,
        settings: { fps: [24, 1] },
        tracks: [null, { clips: [null, { name: { text: "Title" } }] }],
        prefs: { changed: { future: true } },
        assets: [null, { id: "music", type: "audio", path: "music.wav" }],
      }),
    );
    writeFileSync(file, bytes);
    writeFileSync(join(dir, "music.wav"), "audio");
    const got: ProjectPayload[] = [];
    const session = await ProjectSession.open(dir, (p) => got.push(p), {
      watch: fakeWatch().watch,
    });
    try {
      expect(got[0]?.load).toEqual({
        project: { schemaVersion: 99 },
        readOnly: "newer-version",
        componentCode: "",
        assets: [],
      });
      expect(got[0]?.prefs).toEqual({});
      expect(got[0]?.waveSources).toEqual({});
      expect(got[0]?.problems).toEqual([]);
      expect(readFileSync(file)).toEqual(bytes);
    } finally {
      session.close();
    }
  });

  it.skipIf(!canChmod)(
    "reports inaccessible audio without authorizing the unchecked file",
    async () => {
      const dir = temp();
      cpSync(fx("ok"), dir, { recursive: true });
      const folder = join(dir, "assets");
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "tone.wav"), "audio");
      const path = join(dir, "project.json");
      const json = JSON.parse(readFileSync(path, "utf8"));
      json.assets = [
        { id: "tone", type: "audio", path: "assets/tone.wav" },
        { id: "alias", type: "audio", path: "assets/tone.wav" },
        { id: "other", type: "audio", path: "assets/other.wav" },
      ];
      writeFileSync(path, JSON.stringify(json));
      const got: ProjectPayload[] = [];
      chmodSync(folder, 0o000);
      let session: ProjectSession | undefined;
      try {
        session = await ProjectSession.open(dir, (p) => got.push(p), { watch: fakeWatch().watch });
        expect(got[0]?.problems).toContainEqual(
          expect.objectContaining({
            code: "unreadable-asset-file",
            message: expect.stringContaining("permission denied"),
          }),
        );
        const source = got[0]?.waveSources?.tone;
        expect(source).toBeDefined();
        expect(got[0]?.waveSources?.alias).toBe(source);
        expect(got[0]?.waveSources?.other).toBeDefined();
        expect(got[0]?.waveSources?.other).not.toBe(source);
        expect(source).not.toContain("tone");
        chmodSync(folder, 0o755);
        expect(await session.waveformKey(source)).toEqual({ reason: "read" });
        expect(await session.audioBytes(source)).toBeNull();
      } finally {
        chmodSync(folder, 0o755);
        session?.close();
      }
    },
  );

  it.skipIf(!canChmod)("open on a folder Kinetic may not read is a project error", async () => {
    const dir = temp();
    cpSync(fx("ok"), dir, { recursive: true });
    chmodSync(dir, 0o000);
    try {
      const e = await ProjectSession.open(dir, () => {}).catch((x: unknown) => x);
      expect(isProjectError(e)).toBe(true);
      expect(ipcMessage(e)).toBe("Kinetic can't read this folder: permission denied");
    } finally {
      chmodSync(dir, 0o755);
    }
  });

  it.skipIf(!canChmod)(
    "open with an asset Kinetic may not read is a project error naming it",
    async () => {
      const dir = temp();
      cpSync(fx("ok"), dir, { recursive: true });
      writeFileSync(join(dir, "logo.png"), "png");
      const json = JSON.parse(readFileSync(join(dir, "project.json"), "utf8"));
      json.assets = [{ id: "logo", type: "image", path: "logo.png" }];
      writeFileSync(join(dir, "project.json"), JSON.stringify(json));
      chmodSync(join(dir, "logo.png"), 0o000);
      const e = await ProjectSession.open(dir, () => {}).catch((x: unknown) => x);
      expect(isProjectError(e)).toBe(true);
      expect(ipcMessage(e)).toBe("Kinetic can't read logo.png: permission denied");
    },
  );

  it("open sends one payload with reason 'open' and the folder name", async () => {
    const got: ProjectPayload[] = [];
    const s = await ProjectSession.open(fx("ok"), (p) => got.push(p));
    expect(got).toHaveLength(1);
    expect(got[0]?.reason).toBe("open");
    expect(got[0]?.name).toBe(basename(fx("ok")));
    expect(got[0]?.dir).toBe(fx("ok"));
    expect(got[0]?.load).not.toBeNull();
    expect(s.dir).toBe(fx("ok"));
    s.close();
  });

  it("open on a folder without project.json → ok:false, message 'No project.json in this folder'", async () => {
    await expect(ProjectSession.open(temp(), () => {})).rejects.toThrow(
      "No project.json in this folder",
    );
  });

  it("open on a missing folder says the folder is missing", async () => {
    await expect(ProjectSession.open(join(temp(), "nope"), () => {})).rejects.toThrow(
      "This folder doesn't exist",
    );
  });

  it("a project that cannot render still opens, with load null and its problems", async () => {
    const dir = temp();
    writeFileSync(join(dir, "project.json"), '{"schemaVersion": 1,');
    const got: ProjectPayload[] = [];
    await ProjectSession.open(dir, (p) => got.push(p));
    expect(got[0]?.load).toBeNull();
    expect(got[0]?.problems.some((p) => p.severity === "error")).toBe(true);
  });
});

describe("buildLoadPayload", () => {
  it("returns null for a project.json error (here a syntax error)", async () => {
    const dir = temp();
    writeFileSync(join(dir, "project.json"), '{"schemaVersion": 1,');
    expect(await buildLoadPayload(await loadProjectFolder(dir))).toBeNull();
  });

  it("returns the project, component code and assets for a good project", async () => {
    const load = await buildLoadPayload(await loadProjectFolder(fx("ok")));
    expect(load?.componentCode).toEqual(expect.any(String));
    expect(load?.assets).toEqual([]);
  });
});

// The watching tests run on the session's seam (issue #129): fake time moves only while no file
// step is in flight (`fakeTimeIo`), the watches hear what the test says (`fakeWatch`), and the
// bundler lists the component files through the io instead of starting esbuild.
describe("ProjectSession watching", () => {
  const sessions: ProjectSession[] = [];
  let fw: FakeWatch;
  let ft: FakeTimeIo;
  /** What the next bundles do before they answer (`onBundle.push`), one per bundle. */
  let onBundle: (() => void | Promise<void>)[];

  const bundle: BundleComponents = async (dir) => {
    await onBundle.shift()?.();
    const names = await ft.io.readdir(join(dir, "components")).catch(() => [] as string[]);
    names.sort();
    return { code: names.join("\n"), files: names.map((f) => `components/${f}`), problems: [] };
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fw = fakeWatch();
    ft = fakeTimeIo();
    onBundle = [];
  });
  afterEach(() => {
    for (const s of sessions.splice(0)) s.close();
    vi.useRealTimers();
  });

  async function openAt(
    dir: string,
    more: SessionOptions = {},
  ): Promise<{ got: ProjectPayload[]; s: ProjectSession }> {
    const got: ProjectPayload[] = [];
    const s = await ProjectSession.open(dir, (p) => got.push(p), {
      io: ft.io,
      watch: fw.watch,
      bundle,
      ...more,
    });
    sessions.push(s);
    return { got, s };
  }
  async function openCopy(
    more?: SessionOptions,
  ): Promise<{ dir: string; got: ProjectPayload[]; s: ProjectSession }> {
    const dir = join(temp(), "proj");
    cpSync(fx("ok"), dir, { recursive: true });
    return { dir, ...(await openAt(dir, more)) };
  }
  /** The folder's own watch hears a change of `rel`. */
  const changed = (dir: string, rel: string | null) => fw.emit(dir, rel);
  /** Runs fake time (and the file steps between) until `done()`; fails by name if it never is. */
  async function until(what: string, done: () => boolean, ms = 60_000) {
    if (!(await ft.advanceUntil(done, ms))) throw new Error(`still waiting for ${what}`);
  }
  /** Nothing more is coming: no debounce or retry timer, no file step. */
  async function idle(): Promise<boolean> {
    await ft.settle();
    return vi.getTimerCount() === 0;
  }
  const reloads = (got: ProjectPayload[]) => got.filter((p) => p.reason === "reload");

  it("reads again when a file only a followed draft uses changes, until none is followed", async () => {
    const { dir, got, s } = await openCopy();
    changed(dir, "images/new.png");
    expect(await idle()).toBe(true);
    s.follow({ assets: [{ id: "new", type: "image", path: "./images/new.png" }] });
    changed(dir, "images/new.png");
    await until("the draft's image", () => reloads(got).length === 1);
    s.follow(null);
    changed(dir, "images/new.png");
    expect(await idle()).toBe(true);
    expect(reloads(got)).toHaveLength(1);
  });

  it("tells of the drafts folder's changes, together, and reads nothing of the project for them", async () => {
    let told = 0;
    const { dir, got } = await openCopy({ onDrafts: () => told++ });
    for (const rel of ["drafts", "drafts/a.json.tmp", "drafts/a.json"])
      changed(dir, join(".kinetic", rel));
    await until("the drafts", () => told > 0);
    expect(await idle()).toBe(true);
    expect(told).toBe(1);
    // an agent that writes all the time doesn't hold it back
    for (let i = 0; i < 4; i++) {
      changed(dir, join(".kinetic", "drafts", "a.json"));
      await ft.advance(RELOAD_DEBOUNCE_MS / 2);
    }
    expect(told).toBeGreaterThan(1);
    expect(await idle()).toBe(true);
    const before = told;
    changed(dir, join(".kinetic", "requests", "a.json"));
    changed(dir, join(".kinetic", "drafts-old"));
    expect(await idle()).toBe(true);
    expect(told).toBe(before);
    expect(reloads(got)).toEqual([]);
    // the OS doesn't say what changed
    changed(dir, null);
    await until("the drafts, looked at again", () => told === before + 1);
  });

  it("tells of the drafts once the folder is gone, also with a change of them still waiting", async () => {
    const said: string[] = [];
    const { dir, got } = await openCopy({
      onDrafts: () => said.push(got.at(-1)?.reason ?? "none"),
    });
    renameSync(dir, `${dir}-moved`);
    temps.push(`${dir}-moved`);
    changed(dir, join(".kinetic", "drafts"));
    fw.emit(dirname(dir), "proj");
    await until("'gone'", () => got.some((p) => p.reason === "gone"));
    expect(await idle()).toBe(true);
    expect(said).toEqual(["gone"]);
  });

  it("tells of no drafts once closed", async () => {
    let told = 0;
    const { dir, s } = await openCopy({ onDrafts: () => told++ });
    changed(dir, join(".kinetic", "drafts", "a.json"));
    s.close();
    expect(await idle()).toBe(true);
    expect(told).toBe(0);
  });

  it.each(["opening", "refreshing"])(
    "does not offer invalid timeline settings while %s a candidate for Open",
    async (when) => {
      const dir = temp();
      cpSync(fx("ok"), dir, { recursive: true });
      const path = join(dir, "project.json");
      const doc = JSON.parse(readFileSync(path, "utf8"));
      doc.settings.fps = 0;
      if (when === "opening") writeFileSync(path, JSON.stringify(doc));
      const { got } = await openAt(dir);
      if (when === "refreshing") {
        expect(got[0]?.load).not.toBeNull();
        writeFileSync(path, JSON.stringify(doc));
        changed(dir, "project.json");
        await until("invalid settings", () => got.length === 2);
      }
      expect(got.at(-1)?.load).toBeNull();
      expect(got.at(-1)?.problems).toContainEqual(
        expect.objectContaining({ severity: "error", code: "schema", file: "project.json" }),
      );
    },
  );

  it("reports unsafe fitted lengths even when the clip fields pass separately", async () => {
    const dir = temp();
    const doc = JSON.parse(readFileSync(join(fx("ok"), "project.json"), "utf8"));
    doc.settings.durationFrames = "fit";
    Object.assign(doc.tracks[0].clips[0], { from: 1, duration: Number.MAX_SAFE_INTEGER });
    doc.assets = [{ id: "gone", type: "image", path: "gone.png" }];
    writeFileSync(join(dir, "project.json"), JSON.stringify(doc));
    const { got } = await openAt(dir);
    expect(got[0]?.load).toBeNull();
    expect(got[0]?.problems).toContainEqual(
      expect.objectContaining({ severity: "error", code: "schema", file: "project.json" }),
    );
    expect(got[0]?.problems).toContainEqual(
      expect.objectContaining({ code: "missing-asset-file", path: ["assets", 0, "path"] }),
    );
  });

  it("keeps a rejected fit reload out of History and counts the next valid change once", async () => {
    const dir = temp();
    const path = join(dir, "project.json");
    const doc = JSON.parse(readFileSync(join(fx("ok"), "project.json"), "utf8"));
    doc.settings.durationFrames = "fit";
    const clip = doc.tracks[0].clips[0];
    Object.assign(clip, { from: 1, duration: 2, component: "Rect", props: {} });
    writeFileSync(path, JSON.stringify(doc));
    const { got } = await openAt(dir);
    for (const duration of [Number.MAX_SAFE_INTEGER, 3]) {
      clip.duration = duration;
      writeFileSync(path, JSON.stringify(doc));
      changed(dir, "project.json");
      await until("timeline reload", () => got.length === (duration === 3 ? 3 : 2));
    }
    expect(got[1]).toMatchObject({ load: null, writes: 0 });
    expect(got[2]).toMatchObject({ load: expect.any(Object), writes: 1 });
  });

  it("still opens a project whose clip needs repair (#259)", async () => {
    const dir = temp();
    cpSync(fx("ok"), dir, { recursive: true });
    const path = join(dir, "project.json");
    const doc = JSON.parse(readFileSync(path, "utf8"));
    doc.tracks[0].clips[0].duration = -1;
    writeFileSync(path, JSON.stringify(doc));
    const { got } = await openAt(dir);
    expect(got[0]?.load).not.toBeNull();
  });

  it("10 writes within 100 ms → exactly one reload", async () => {
    const { dir, got } = await openCopy();
    const file = join(dir, "project.json");
    for (let i = 0; i < 10; i++) {
      writeFileSync(file, readJson(dir, i));
      changed(dir, "project.json");
      await ft.advance(10);
    }
    await until("a reload", () => reloads(got).length >= 1);
    expect(await idle()).toBe(true); // nothing left to reload
    expect(reloads(got)).toHaveLength(1);
    expect(reloads(got)[0]?.changed).toEqual(["project.json"]);
    expect(reloads(got)[0]?.load).not.toBeNull();
  });

  it("half-written project.json then the complete one → final payload valid", async () => {
    const { dir, got } = await openCopy();
    const file = join(dir, "project.json");
    const full = readJson(dir, 7);
    writeFileSync(file, full.slice(0, 40));
    changed(dir, "project.json");
    await until("the half-written reload", () => reloads(got).length === 1);
    expect(got.at(-1)?.load).toBeNull();
    expect(got.at(-1)?.problems.some((p) => p.code === "json-syntax")).toBe(true);
    writeFileSync(file, full);
    changed(dir, "project.json");
    await until("the complete reload", () => reloads(got).length === 2);
    const last = got.at(-1);
    expect(last?.reason).toBe("reload");
    expect(last?.load).not.toBeNull();
    expect(last?.problems.filter((p) => p.severity === "error")).toEqual([]);
  });

  it("an editor's write-temp-then-rename save is one reload", async () => {
    const { dir, got } = await openCopy();
    writeFileSync(join(dir, "project.json.tmp"), readJson(dir, 9));
    changed(dir, "project.json.tmp");
    renameSync(join(dir, "project.json.tmp"), join(dir, "project.json"));
    changed(dir, "project.json.tmp");
    changed(dir, "project.json");
    await until("a reload", () => reloads(got).length >= 1);
    expect(await idle()).toBe(true);
    expect(reloads(got)).toHaveLength(1);
    expect(reloads(got)[0]?.changed).toEqual(["project.json"]);
  });

  it("a new component file is picked up", async () => {
    const { dir, got } = await openCopy();
    writeFileSync(
      join(dir, "components", "Extra.ts"),
      'import { defineComponent } from "kinetic";\nexport default defineComponent({ props: {}, render() {} });\n',
    );
    changed(dir, join("components", "Extra.ts"));
    await until("a reload with Extra.ts", () =>
      reloads(got).some((p) => p.changed.includes("components/Extra.ts")),
    );
    expect(await idle()).toBe(true);
    const r = reloads(got);
    expect(r.at(-1)?.changed).toEqual(["components/Extra.ts"]);
    expect(r.at(-1)?.load?.componentCode).toContain("Extra");
  });

  it("folder deleted → one 'gone' payload, watches closed", async () => {
    const { dir, got, s } = await openCopy();
    rmSync(dir, { recursive: true, force: true });
    changed(dir, null);
    fw.emit(dirname(dir), "proj");
    await until("'gone'", () => got.some((p) => p.reason === "gone"));
    expect(await idle()).toBe(true);
    const gone = got.filter((p) => p.reason === "gone");
    expect(gone).toHaveLength(1);
    expect(gone[0]?.load).toBeNull();
    expect(got.at(-1)?.reason).toBe("gone");
    expect(s.isWatching).toBe(false);
    expect(fw.open()).toEqual([]);
  });

  it("folder renamed, heard only by the parent's watch (as on Windows) → 'gone', both watches closed", async () => {
    const { dir, got, s } = await openCopy();
    renameSync(dir, `${dir}-moved`);
    temps.push(`${dir}-moved`);
    fw.emit(dirname(dir), "proj");
    await until("'gone'", () => got.some((p) => p.reason === "gone"));
    expect(got.filter((p) => p.reason === "gone")).toHaveLength(1);
    expect(s.isWatching).toBe(false);
    expect(fw.open()).toEqual([]);
  });

  it("the parent hearing of a write in the folder is not 'gone'", async () => {
    const { dir, got, s } = await openCopy();
    writeFileSync(join(dir, "project.json"), readJson(dir, 4));
    fw.emit(dirname(dir), "proj"); // the folder's modified time
    await ft.advance(1000);
    expect(got.some((p) => p.reason === "gone")).toBe(false);
    expect(s.isWatching).toBe(true);
  });

  it("a folder that cannot be watched: bounded retries, then one clear problem, no loop", async () => {
    const dir = join(temp(), "proj");
    cpSync(fx("ok"), dir, { recursive: true });
    fw.refuse((path) => (path === dir ? fsErr("EACCES", join(dir, "components")) : undefined));
    const { got, s } = await openAt(dir);
    await until("the 'can't watch' problem", () => got.length > 1);
    expect(await idle()).toBe(true);
    const after = got.slice(1);
    expect(after).toHaveLength(1);
    expect(after[0]?.load).toBeNull();
    expect(after[0]?.problems.map((p) => p.message).join()).toContain(
      "Kinetic can't watch this folder for changes",
    );
    expect(s.isWatching).toBe(false);
  });

  it("a watch that fails and starts again looks once more", async () => {
    const { dir, got } = await openCopy();
    fw.fail(dir, fsErr("EMFILE"));
    await until("the reload after the watch came back", () => reloads(got).length === 1);
    expect(await idle()).toBe(true);
    expect(fw.open()).toContain(dir);
  });

  it("a reload that throws is reported once and not retried", async () => {
    const { dir, got } = await openCopy();
    onBundle.push(() => {
      throw new Error("the bundler broke");
    });
    writeFileSync(join(dir, "project.json"), readJson(dir, 1));
    changed(dir, "project.json");
    await until("the failed reload's report", () => reloads(got).length >= 1);
    // not retried: no timer left that could run it again
    expect(await idle()).toBe(true);
    const r = reloads(got);
    expect(r).toHaveLength(1);
    expect(r[0]?.load).toBeNull();
    expect(r[0]?.problems.some((p) => p.severity === "error")).toBe(true);
  });

  it("the open payload counts no writes; each write the app makes is numbered and reloads", async () => {
    const { got, s } = await openCopy();
    expect(got[0]?.writes).toBe(0);
    expect(s.noteWrite()).toBe(1);
    expect(s.noteWrite()).toBe(2);
    // a reload follows a write even when the watcher hears nothing (no file changed here), so a
    // payload read before the write is always followed by one read after it
    await until("a reload after the writes", () => reloads(got).length >= 1);
    expect(await idle()).toBe(true);
    expect(reloads(got)).toHaveLength(1);
    expect(reloads(got)[0]?.writes).toBe(2);
    expect(reloads(got)[0]?.changed).toEqual(["project.json"]);
  });

  it("looks again when asked: a folder that comes back whole is only named itself", async () => {
    const { dir, got, s } = await openCopy();
    changed(dir, "images");
    expect(await idle()).toBe(true);
    expect(reloads(got)).toEqual([]);
    s.lookAgain();
    await until("the reload", () => reloads(got).length === 1);
    // nothing was written
    expect(reloads(got)[0]?.writes).toBe(0);
    s.close();
    s.lookAgain();
    expect(await idle()).toBe(true);
  });

  it.skipIf(process.platform === "win32").each(["before reload", "on EBUSY", "on ELOOP"])(
    "checks project.json again when it changes %s",
    async (when) => {
      const dir = join(temp(), "project");
      cpSync(fx("ok"), dir, { recursive: true });
      const file = join(dir, "project.json");
      const original = join(dirname(dir), "original.json");
      let linked = false;
      const replace = () => {
        renameSync(file, original);
        symlinkSync(original, file);
        linked = true;
      };
      const followed: string[] = [];
      let retry = false;
      ft = fakeTimeIo({
        realpath: (path) => {
          if (linked && (path === file || path === original)) followed.push("realpath");
          return REAL_IO.realpath(path);
        },
        async readFile(path, maxBytes) {
          if (path === file && retry) {
            retry = false;
            replace();
            throw fsErr(when === "on EBUSY" ? "EBUSY" : "ELOOP");
          }
          if (linked && (path === file || path === original)) followed.push("read");
          return REAL_IO.readFile(path, maxBytes);
        },
      });
      const { got } = await openAt(dir);
      if (when === "before reload") replace();
      else retry = true;
      changed(dir, "project.json");
      await until("the refused reload", () => reloads(got).length === 1);
      expect(linked).toBe(true);
      expect(followed).toEqual([]);
      expect(reloads(got)[0]).toMatchObject({ load: null, writes: 0 });
      expect(reloads(got)[0]?.problems[0]?.file).toBe("project.json");
    },
  );

  it("the app waits for a reload to finish reading project.json before writing (#458)", async () => {
    const { dir, got, s } = await openCopy();
    const read = ft.hold("readFile");
    changed(dir, "project.json");
    await ft.advanceWhileHeld(RELOAD_DEBOUNCE_MS);
    expect(read.waiting()).toBe(1);

    const id = "test.prefs.flag";
    const set = { type: "setProjectPref", payload: { id, value: true } };
    const write = applyProjectBatch(
      dir,
      [set],
      ft.io,
      undefined,
      undefined,
      undefined,
      s.writeWatch(),
    );
    await ft.settle();
    const waiting = read.waiting();
    read.release();
    const result = await ft.run(write);
    expect(waiting).toBe(1); // only the reload reached the read
    expect(result).toHaveProperty("inverse");
    await until("both reloads", () => reloads(got).length >= 2);
    expect(reloads(got).map((p) => [p.writes, p.prefs])).toEqual([
      [0, {}],
      [1, { [id]: true }],
    ]);
  });

  it("a write that ends while a reload reads: that payload counts as older, and another reload follows", async () => {
    const { got, s } = await openCopy();
    s.noteWrite(); // write 1 asks for a reload
    onBundle.push(() => {
      s.noteWrite(); // write 2 ends after project.json was read: the payload must not claim it
    });
    await until("two reloads", () => reloads(got).length >= 2);
    expect(reloads(got).map((p) => p.writes)).toEqual([1, 2]);
  });

  it("a reload that fails after a write is tried once more, not again and again", async () => {
    const { got, s } = await openCopy();
    const busy = () => {
      throw new Error("busy");
    };
    onBundle.push(busy);
    s.noteWrite();
    await until("the retried reload", () => reloads(got).some((p) => p.load !== null));
    expect(reloads(got).map((p) => [p.load === null, p.writes])).toEqual([
      [true, undefined],
      [false, 1],
    ]);

    // failing twice: one retry, then nothing until the next change
    onBundle.push(busy, busy);
    s.noteWrite();
    await until("two failed reloads", () => reloads(got).length >= 4);
    expect(await idle()).toBe(true);
    expect(
      reloads(got)
        .slice(2)
        .map((p) => p.load),
    ).toEqual([null, null]);
  });

  it("close stops the watching: no payload after close", async () => {
    const { dir, got, s } = await openCopy();
    s.close();
    expect(fw.open()).toEqual([]);
    writeFileSync(join(dir, "project.json"), readJson(dir, 3));
    changed(dir, "project.json"); // a closed watch hears nothing
    await ft.advance(1000);
    expect(s.isWatching).toBe(false);
    expect(await idle()).toBe(true);
    expect(got).toHaveLength(1);
  });
});

/** The project.json of the fixture with the first clip's size set to `n` (valid JSON). */
function readJson(dir: string, n: number): string {
  const text = readFileSync(join(dir, "project.json"), "utf8");
  return text.replace(/"size": \d+/, `"size": ${100 + n}`);
}
