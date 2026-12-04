import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildLoadPayload } from "../../src/main/load-payload.js";
import { loadProjectFolder } from "../../src/main/project-folder.js";
import {
  ProjectSession,
  projectFsError,
  RELOAD_DEBOUNCE_MS,
} from "../../src/main/project-session.js";
import type { ProjectPayload } from "../../src/shared/bridge.js";
import { ipcMessage, isProjectError } from "../../src/shared/project-error.js";

// the real loader, which a test can wrap once (`vi.mocked(loadProjectFolder).mockImplementationOnce`)
// to act while a reload's read is in flight
vi.mock("../../src/main/project-folder.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/main/project-folder.js")>();
  return { ...real, loadProjectFolder: vi.fn(real.loadProjectFolder) };
});
const realLoad = (
  await vi.importActual<typeof import("../../src/main/project-folder.js")>(
    "../../src/main/project-folder.js",
  )
).loadProjectFolder;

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

/** `until`'s real-time bound: it only catches a hang (a watcher event or bundle that never comes). */
const UNTIL_BOUND_MS = 10_000;

// The tests wait on real watcher events and esbuild bundles. Their timeout sits above `until`'s
// bound, so a hang fails by name ("still waiting for …") rather than as vitest's bare timeout.
describe("ProjectSession watching", { timeout: UNTIL_BOUND_MS + 10_000 }, () => {
  const realSetTimeout = globalThis.setTimeout;
  const real = (ms: number) => new Promise<void>((r) => realSetTimeout(r, ms));
  const sessions: ProjectSession[] = [];

  async function openCopy(): Promise<{ dir: string; got: ProjectPayload[]; s: ProjectSession }> {
    const dir = join(temp(), "proj");
    cpSync(fx("ok"), dir, { recursive: true });
    const got: ProjectPayload[] = [];
    const s = await ProjectSession.open(dir, (p) => got.push(p));
    sessions.push(s);
    return { dir, got, s };
  }
  /**
   * Waits until `done()`: runs the session's (fake) timers `stepMs` at a time and lets its real
   * work happen between steps (file events, the existence check, the reload's reads and its
   * esbuild bundle, which under load can take far longer than any fixed pause). Fails by name.
   */
  async function until(
    what: string,
    done: () => boolean,
    stepMs = RELOAD_DEBOUNCE_MS,
    boundMs = UNTIL_BOUND_MS,
  ) {
    const deadline = Date.now() + boundMs; // real time (Date is not faked): a bound, not a pause
    while (!done()) {
      // timing-budget: a hang bound on real watcher events, inside the describe's timeout
      if (Date.now() > deadline) throw new Error(`still waiting for ${what}`);
      await vi.advanceTimersByTimeAsync(stepMs);
      await real(10); // poll interval
    }
  }
  /** The session has nothing more coming: no debounce or retry timer is pending. */
  const idle = () => vi.getTimerCount() === 0;
  const reloads = (got: ProjectPayload[]) => got.filter((p) => p.reason === "reload");

  it("until waits for an effect slower than any fixed pause, and fails by name", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let ready = false;
    realSetTimeout(() => {
      ready = true;
    }, 700); // the old helper gave a reload about 500 ms of real time
    await until("the slow effect", () => ready);
    expect(ready).toBe(true);
    await expect(until("never", () => false, RELOAD_DEBOUNCE_MS, 200)).rejects.toThrow(
      "still waiting for never",
    );
  });

  afterEach(() => {
    for (const s of sessions.splice(0)) s.close();
    vi.useRealTimers();
  });

  it("10 writes within 100 ms → exactly one reload", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { dir, got } = await openCopy();
    const file = join(dir, "project.json");
    for (let i = 0; i < 10; i++) {
      writeFileSync(file, readJson(dir, i));
      await real(5);
    }
    // (the writes' events were all read before the last real(5) ended: each was queued in the
    // kernel before that timer started, and the loop reads them while it waits for it)
    await until("a reload", () => reloads(got).length >= 1);
    expect(idle()).toBe(true); // nothing left to reload
    expect(reloads(got)).toHaveLength(1);
    expect(reloads(got)[0]?.changed).toEqual(["project.json"]);
    expect(reloads(got)[0]?.load).not.toBeNull();
  });

  it("half-written project.json then the complete one → final payload valid", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { dir, got } = await openCopy();
    const file = join(dir, "project.json");
    const full = readJson(dir, 7);
    writeFileSync(file, full.slice(0, 40));
    await until("the half-written reload", () => reloads(got).length === 1);
    expect(got.at(-1)?.load).toBeNull();
    expect(got.at(-1)?.problems.some((p) => p.code === "json-syntax")).toBe(true);
    writeFileSync(file, full);
    await until("the complete reload", () => reloads(got).length === 2);
    const last = got.at(-1);
    expect(last?.reason).toBe("reload");
    expect(last?.load).not.toBeNull();
    expect(last?.problems.filter((p) => p.severity === "error")).toEqual([]);
  });

  it("an editor's write-temp-then-rename save is one reload", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { dir, got } = await openCopy();
    writeFileSync(join(dir, "project.json.tmp"), readJson(dir, 9));
    renameSync(join(dir, "project.json.tmp"), join(dir, "project.json"));
    await until("a reload", () => reloads(got).length >= 1);
    expect(idle()).toBe(true);
    expect(reloads(got)).toHaveLength(1);
    expect(reloads(got)[0]?.changed).toContain("project.json");
  });

  it("a new component file is picked up", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { dir, got } = await openCopy();
    writeFileSync(
      join(dir, "components", "Extra.ts"),
      'import { defineComponent } from "kinetic";\nexport default defineComponent({ props: {}, render() {} });\n',
    );
    await until("a reload with Extra.ts", () =>
      reloads(got).some((p) => p.changed.includes("components/Extra.ts")),
    );
    await until("no more reloads pending", idle);
    const r = reloads(got);
    expect(r.at(-1)?.changed).toContain("components/Extra.ts");
    expect(r.at(-1)?.load?.componentCode).toContain("Extra");
  });

  it("folder deleted → one 'gone' payload, watcher closed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { dir, got, s } = await openCopy();
    rmSync(dir, { recursive: true, force: true });
    await until("'gone'", () => got.some((p) => p.reason === "gone"));
    expect(idle()).toBe(true);
    const gone = got.filter((p) => p.reason === "gone");
    expect(gone).toHaveLength(1);
    expect(gone[0]?.load).toBeNull();
    expect(got.at(-1)?.reason).toBe("gone");
    expect(s.isWatching).toBe(false);
  });

  it("folder renamed → 'gone' too", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { dir, got } = await openCopy();
    renameSync(dir, `${dir}-moved`);
    temps.push(`${dir}-moved`);
    await until("'gone'", () => got.some((p) => p.reason === "gone"));
    expect(idle()).toBe(true);
    expect(got.filter((p) => p.reason === "gone")).toHaveLength(1);
  });

  it("folder renamed with only the parent's watch left (as on Windows) → 'gone', both watches closed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { dir, got, s } = await openCopy();
    // Windows: the folder's own watch never hears of the folder's rename; only the parent's does
    s.closeFolderWatchForTest();
    expect(s.isWatching).toBe(true); // the parent's watch is still open
    renameSync(dir, `${dir}-moved`);
    temps.push(`${dir}-moved`);
    await until("'gone'", () => got.some((p) => p.reason === "gone"));
    expect(got.filter((p) => p.reason === "gone")).toHaveLength(1);
    expect(s.isWatching).toBe(false);
  });

  it("with only the parent's watch left, a write in the folder is not 'gone'", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { dir, got, s } = await openCopy();
    s.closeFolderWatchForTest();
    writeFileSync(join(dir, "project.json"), readJson(dir, 4));
    await new Promise((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(1000);
    expect(got.some((p) => p.reason === "gone")).toBe(false);
    s.close();
    expect(s.isWatching).toBe(false);
  });

  // chmod 0o000 makes nothing unreadable on Windows (nor for root)
  it.skipIf(!canChmod)(
    "a folder that cannot be watched: bounded retries, then one clear problem, no loop",
    async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const dir = join(temp(), "proj");
      cpSync(fx("ok"), dir, { recursive: true });
      const locked = join(dir, "components", "locked");
      mkdirSync(locked);
      chmodSync(locked, 0o000);
      try {
        const got: ProjectPayload[] = [];
        const s = await ProjectSession.open(dir, (p) => got.push(p));
        sessions.push(s);
        // each retry's existence check reads the real disk; 3000 ms covers the longest pause
        await until("the 'can't watch' problem", () => got.length > 1, 3000);
        const after = got.slice(1);
        expect(after).toHaveLength(1);
        expect(after[0]?.load).toBeNull();
        expect(after[0]?.problems.map((p) => p.message).join()).toContain(
          "Kinetic can't watch this folder for changes",
        );
        expect(s.isWatching).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        chmodSync(locked, 0o755);
      }
    },
  );

  // chmod 0o000 makes nothing unreadable on Windows (nor for root)
  it.skipIf(!canChmod)("a reload that throws is reported once and not retried", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const dir = join(temp(), "proj");
    cpSync(fx("ok"), dir, { recursive: true });
    mkdirSync(join(dir, "assets"));
    const asset = join(dir, "assets", "a.png");
    writeFileSync(asset, "x");
    const proj = JSON.parse(readFileSync(join(dir, "project.json"), "utf8"));
    proj.assets = [{ id: "a", type: "image", path: "assets/a.png" }];
    writeFileSync(join(dir, "project.json"), JSON.stringify(proj));
    const got: ProjectPayload[] = [];
    const s = await ProjectSession.open(dir, (p) => got.push(p));
    sessions.push(s);
    chmodSync(asset, 0o000);
    try {
      writeFileSync(join(dir, "project.json"), JSON.stringify({ ...proj, extra: 1 }));
      await until("the failed reload's report", () => reloads(got).length >= 1);
      // not retried: no timer left that could run it again
      const r = reloads(got);
      expect(r).toHaveLength(1);
      expect(r[0]?.load).toBeNull();
      expect(r[0]?.problems.some((p) => p.severity === "error")).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      chmodSync(asset, 0o644);
    }
  });

  it("the open payload counts no writes; each write the app makes is numbered and reloads", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { got, s } = await openCopy();
    expect(got[0]?.writes).toBe(0);
    expect(s.noteWrite()).toBe(1);
    expect(s.noteWrite()).toBe(2);
    // a reload follows a write even when the watcher hears nothing (no file changed here), so a
    // payload read before the write is always followed by one read after it
    await until("a reload after the writes", () => reloads(got).length >= 1);
    expect(reloads(got)).toHaveLength(1);
    expect(reloads(got)[0]?.writes).toBe(2);
    expect(reloads(got)[0]?.changed).toEqual(["project.json"]);
  });

  it("a write that ends while a reload reads: that payload counts as older, and another reload follows", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { got, s } = await openCopy();
    s.noteWrite(); // write 1 asks for a reload
    vi.mocked(loadProjectFolder).mockImplementationOnce(async (dir) => {
      const loaded = await realLoad(dir);
      s.noteWrite(); // write 2 ends after the read: the payload must not claim it
      return loaded;
    });
    await until("two reloads", () => reloads(got).length >= 2);
    expect(reloads(got).map((p) => p.writes)).toEqual([1, 2]);
  });

  it("a reload that fails after a write is tried once more, not again and again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { got, s } = await openCopy();
    vi.mocked(loadProjectFolder).mockRejectedValueOnce(new Error("busy"));
    s.noteWrite();
    await until("the retried reload", () => reloads(got).some((p) => p.load !== null));
    expect(reloads(got).map((p) => [p.load === null, p.writes])).toEqual([
      [true, undefined],
      [false, 1],
    ]);

    // failing twice: one retry, then nothing until the next change
    vi.mocked(loadProjectFolder)
      .mockRejectedValueOnce(new Error("busy"))
      .mockRejectedValueOnce(new Error("busy"));
    s.noteWrite();
    await until("two failed reloads", () => reloads(got).length >= 4);
    await until("nothing left to reload", idle);
    expect(
      reloads(got)
        .slice(2)
        .map((p) => p.load),
    ).toEqual([null, null]);
  });

  it("close stops the watching: no payload after close", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { dir, got, s } = await openCopy();
    s.close();
    writeFileSync(join(dir, "project.json"), readJson(dir, 3));
    // one turn of the event loop's poll phase: an open watcher would have had the event by now
    await new Promise((r) => setImmediate(r));
    // ...and its event would have scheduled the reload debounce. Checked before the timers run:
    // after them, a reload's real file reads could still be in flight, so `got` alone could miss it.
    expect(idle()).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.isWatching).toBe(false);
    expect(idle()).toBe(true);
    expect(got).toHaveLength(1);
  });
});

/** The project.json of the fixture with the first clip's size set to `n` (valid JSON). */
function readJson(dir: string, n: number): string {
  const text = readFileSync(join(dir, "project.json"), "utf8");
  return text.replace(/"size": \d+/, `"size": ${100 + n}`);
}
