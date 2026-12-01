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
import { ProjectSession, projectFsError } from "../../src/main/project-session.js";
import type { ProjectPayload } from "../../src/shared/bridge.js";
import { ipcMessage, isProjectError } from "../../src/shared/project-error.js";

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

describe("ProjectSession watching", () => {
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
  /** Lets real file events arrive, then runs the (fake) debounce and the reload. */
  async function settle(): Promise<void> {
    await real(80);
    await vi.advanceTimersByTimeAsync(400);
    for (let i = 0; i < 20; i++) await real(25); // the reload itself reads real files
    await vi.advanceTimersByTimeAsync(400);
  }
  const reloads = (got: ProjectPayload[]) => got.filter((p) => p.reason === "reload");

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
    await settle();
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
    await settle();
    expect(got.at(-1)?.load).toBeNull();
    expect(got.at(-1)?.problems.some((p) => p.code === "json-syntax")).toBe(true);
    writeFileSync(file, full);
    await settle();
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
    await settle();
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
    await settle();
    const r = reloads(got);
    expect(r.length).toBeGreaterThanOrEqual(1);
    expect(r.at(-1)?.changed).toContain("components/Extra.ts");
    expect(r.at(-1)?.load?.componentCode).toContain("Extra");
  });

  it("folder deleted → one 'gone' payload, watcher closed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { dir, got, s } = await openCopy();
    rmSync(dir, { recursive: true, force: true });
    await settle();
    await settle();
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
    await settle();
    expect(got.filter((p) => p.reason === "gone")).toHaveLength(1);
  });

  it("a folder that cannot be watched: bounded retries, then one clear problem, no loop", async () => {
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
      for (let i = 0; i < 8; i++) {
        await real(30); // the existence check reads the real disk
        await vi.advanceTimersByTimeAsync(3000);
      }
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
  });

  it("a reload that throws is reported once and not retried", async () => {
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
      await settle();
      for (let i = 0; i < 4; i++) {
        await real(30);
        await vi.advanceTimersByTimeAsync(3000);
      }
      const r = reloads(got);
      expect(r).toHaveLength(1);
      expect(r[0]?.load).toBeNull();
      expect(r[0]?.problems.some((p) => p.severity === "error")).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      chmodSync(asset, 0o644);
    }
  });

  it("close stops the watching: no payload after close", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { dir, got, s } = await openCopy();
    s.close();
    writeFileSync(join(dir, "project.json"), readJson(dir, 3));
    await settle();
    expect(got).toHaveLength(1);
  });
});

/** The project.json of the fixture with the first clip's size set to `n` (valid JSON). */
function readJson(dir: string, n: number): string {
  const text = readFileSync(join(dir, "project.json"), "utf8");
  return text.replace(/"size": \d+/, `"size": ${100 + n}`);
}
