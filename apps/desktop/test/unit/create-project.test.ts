/**
 * Making a new project folder from a template (main): never over a folder with something in it,
 * built in a hidden sibling and renamed into place, and nothing left behind when a step fails.
 * Real temp folders; failing steps through `ioOf`.
 */
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS } from "@kinetic/engine";
import {
  CURRENT_SCHEMA_VERSION,
  hasErrors,
  parseProjectText,
  validateProject,
} from "@kinetic/project";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type FileIo, ioOf, REAL_IO } from "../../src/main/atomic-file.js";
import { BUILD_MARKER, buildFolderName } from "../../src/main/templates/build-folder.js";
import { createProject, takenNames } from "../../src/main/templates/create-project.js";
import {
  DEV_RESOURCE_PATHS,
  resourceFolder,
  resourceRoot,
} from "../../src/main/templates/resource-dir.js";
import { registerBuiltInTemplates } from "../../src/shared/templates/index.js";
import { copyExample, EXAMPLE_SOURCE } from "../helpers/example.js";

const REPO = resolve(__dirname, "../../../..");
const noChmod = process.platform === "win32" || process.getuid?.() === 0;

let root: string;
/** The resource root the Example is copied from (a packaged layout: `<root>/templates/example`). */
let res: string;
let parent: string;

beforeAll(() => registerBuiltInTemplates());

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "kinetic-newproj-"));
  res = join(root, "res");
  const example = join(res, "templates", "example");
  copyExample(example); // never a dev checkout's own .kinetic
  // local state a dev checkout may hold: never copied into a new project
  mkdirSync(join(example, ".kinetic"));
  writeFileSync(join(example, ".kinetic", "local.json"), "{}");
  writeFileSync(join(example, "project.json.backup"), "old");
  parent = join(root, "Projects");
  mkdirSync(parent);
});

afterEach(() => {
  if (!noChmod && existsSync(parent)) chmodSync(parent, 0o755);
  rmSync(root, { recursive: true, force: true });
});

const blank = (over: Partial<{ name: string; width: number; height: number }> = {}) => ({
  templateId: "blank",
  width: 1920,
  height: 1080,
  name: "Untitled",
  parent,
  ...over,
});
const example = (over: Partial<{ name: string; width: number; height: number }> = {}) => ({
  templateId: "example",
  width: 720,
  height: 1280,
  name: "Example",
  parent,
  ...over,
});

const opts = (io: FileIo = REAL_IO) => ({ io, resourceRoot: res, packaged: true });

/** Names in `dir` that a failed create would leave (the hidden build folder). */
const leftovers = (dir: string) => readdirSync(dir).filter((n) => n.includes(".creating-"));

function loads(dir: string) {
  const text = readFileSync(join(dir, "project.json"), "utf8");
  const parsed = parseProjectText(text);
  if ("problem" in parsed) throw new Error(parsed.problem.message);
  return parsed.json as {
    schemaVersion: number;
    settings: { width: number; height: number; fps: number; durationFrames: number | "fit" };
    tracks: { kind: string; clips: unknown[] }[];
  };
}

/** An io that records every step with its first argument. */
function recording(over: Partial<FileIo> = {}) {
  const calls: { step: keyof FileIo; path: string; data?: unknown }[] = [];
  const base = ioOf(over);
  const io = Object.fromEntries(
    (Object.keys(REAL_IO) as (keyof FileIo)[]).map((k) => [
      k,
      (...args: unknown[]) => {
        calls.push({ step: k, path: String(args[0]), data: args[1] });
        return (base[k] as (...a: unknown[]) => unknown)(...args);
      },
    ]),
  ) as unknown as FileIo;
  return { io, calls };
}

describe("createProject: Blank", () => {
  it("makes <parent>/<name>/project.json, a valid current-format project at the size, 30 fps", async () => {
    const r = await createProject(blank({ width: 1280, height: 720 }), opts());
    expect(r).toEqual({ ok: true, dir: join(parent, "Untitled") });
    const json = loads(join(parent, "Untitled"));
    const v = validateProject(json, BUILTIN_COMPONENTS, BUILTIN_MODIFIERS);
    expect(hasErrors(v.problems)).toBe(false);
    expect(json.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(json.settings).toMatchObject({
      width: 1280,
      height: 720,
      fps: 30,
      durationFrames: "fit",
    });
    expect(json.tracks).toEqual([expect.objectContaining({ kind: "visual", clips: [] })]);
    expect(leftovers(parent)).toEqual([]);
  });

  it("makes a missing parent (Documents/Kinetic the first time)", async () => {
    const deep = join(root, "Documents", "Kinetic");
    const r = await createProject({ ...blank(), parent: deep }, opts());
    expect(r).toEqual({ ok: true, dir: join(deep, "Untitled") });
    expect(loads(join(deep, "Untitled")).settings.width).toBe(1920);
  });
});

describe("createProject: Review fixes (Task 2)", () => {
  const valid = (dir: string) => {
    const v = validateProject(loads(dir), BUILTIN_COMPONENTS, BUILTIN_MODIFIERS);
    return v.problems.filter((p) => p.severity === "error" && p.code !== "unknown-component");
  };

  it.each([
    [1920, 1080],
    [16, 7680],
    [7680, 16],
    [1080, 1080],
  ])("Blank and Example at %i x %i are valid projects", async (width, height) => {
    expect((await createProject(blank({ width, height, name: "B" }), opts())).ok).toBe(true);
    expect((await createProject(example({ width, height, name: "E" }), opts())).ok).toBe(true);
    expect(valid(join(parent, "B"))).toEqual([]);
    expect(valid(join(parent, "E"))).toEqual([]);
    expect(loads(join(parent, "E")).settings).toMatchObject({ width, height, fps: 30 });
  });

  it("the Example is set to 30 fps even when its source says otherwise", async () => {
    const file = join(res, "templates", "example", "project.json");
    const j = JSON.parse(readFileSync(file, "utf8"));
    j.settings.fps = 24;
    writeFileSync(file, JSON.stringify(j));
    expect((await createProject(example(), opts())).ok).toBe(true);
    expect(loads(join(parent, "Example")).settings.fps).toBe(30);
  });

  it("a template whose project.json is a folder fails with io, nothing left", async () => {
    const top = join(res, "templates", "example");
    rmSync(join(top, "project.json"));
    mkdirSync(join(top, "project.json"));
    const r = await createProject(example(), opts());
    expect(r).toMatchObject({ ok: false, reason: "io" });
    expect(readdirSync(parent)).toEqual([]);
  });

  it.each([
    ["name", { name: undefined }, "badName"],
    ["name number", { name: 5 }, "badName"],
    ["parent", { parent: 5 }, "io"],
    ["parent missing", { parent: undefined }, "io"],
    ["templateId", { templateId: undefined }, "noTemplate"],
  ])("a malformed %s is a refusal, not a throw", async (_l, over, reason) => {
    const r = await createProject({ ...blank(), ...over } as never, opts());
    expect(r).toMatchObject({ ok: false, reason });
  });
});

describe("createProject: Example", () => {
  it("copies the folder, at the requested size and the current format, without local state or backups", async () => {
    const r = await createProject(example(), opts());
    expect(r.ok).toBe(true);
    const dir = join(parent, "Example");
    const json = loads(dir);
    expect(json.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(json.settings).toMatchObject({ width: 720, height: 1280, fps: 30 });
    expect(existsSync(join(dir, "components", "TitleSlam.ts"))).toBe(true);
    expect(existsSync(join(dir, "components", "lib"))).toBe(true);
    expect(readdirSync(join(dir, "assets", "fonts")).length).toBeGreaterThan(0);
    expect(existsSync(join(dir, ".kinetic"))).toBe(false);
    expect(existsSync(join(dir, "project.json.backup"))).toBe(false);
    // the copied project is the same as the source apart from its size and format
    const src = readFileSync(join(res, "templates", "example", "components", "BarChart.ts"));
    expect(readFileSync(join(dir, "components", "BarChart.ts")).equals(src)).toBe(true);
    expect(leftovers(parent)).toEqual([]);
  });

  it("writes project.json once, already at the requested size and the current format", async () => {
    const { io, calls } = recording();
    const r = await createProject(example(), opts(io));
    expect(r.ok).toBe(true);
    const writes = calls.filter(
      (c) =>
        (c.step === "writeNew" || c.step === "writeFile") && basename(c.path) === "project.json",
    );
    expect(writes).toHaveLength(1);
    const text = String(writes[0]?.data);
    const json = JSON.parse(text) as { schemaVersion: number; settings: Record<string, number> };
    expect(json.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(json.settings).toMatchObject({ width: 720, height: 1280 });
  });

  it("a missing resource folder (the packaged Example absent) fails with io, nothing left", async () => {
    rmSync(join(res, "templates"), { recursive: true });
    const r = await createProject(example(), opts());
    expect(r).toMatchObject({ ok: false, reason: "io" });
    expect(readdirSync(parent)).toEqual([]);
  });

  it.skipIf(process.platform === "win32")(
    "a symlink in the resource folder fails with io, nothing left",
    async () => {
      symlinkSync(join(root, "elsewhere"), join(res, "templates", "example", "assets", "link"));
      const r = await createProject(example(), opts());
      expect(r).toMatchObject({
        ok: false,
        reason: "io",
        message: expect.stringContaining("link"),
      });
      expect(readdirSync(parent)).toEqual([]);
    },
  );

  it("a writeNew failing on the third file fails with io: no target, no build folder", async () => {
    let n = 0;
    const io = ioOf({
      writeNew: async (p, d) => {
        if (++n === 3) throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
        return REAL_IO.writeNew(p, d);
      },
    });
    const r = await createProject(example(), opts(io));
    expect(r).toEqual({ ok: false, reason: "io", message: "disk full" });
    expect(readdirSync(parent)).toEqual([]);
  });

  it("a failing rename removes the build folder and keeps an empty target the user had", async () => {
    mkdirSync(join(parent, "Example"));
    const io = ioOf({
      rename: async () => {
        throw Object.assign(new Error("no"), { code: "EXDEV" });
      },
    });
    const r = await createProject(example(), opts(io));
    expect(r).toMatchObject({ ok: false, reason: "io", message: "no" });
    expect(readdirSync(parent)).toEqual(["Example"]);
    expect(readdirSync(join(parent, "Example"))).toEqual([]);
  });
});

describe("createProject: the target and the parent", () => {
  it("refuses a target with a file in it and leaves the file as it was", async () => {
    mkdirSync(join(parent, "Untitled"));
    writeFileSync(join(parent, "Untitled", "notes.txt"), "mine");
    const r = await createProject(blank(), opts());
    expect(r).toMatchObject({ ok: false, reason: "taken" });
    expect(readdirSync(join(parent, "Untitled"))).toEqual(["notes.txt"]);
    expect(readFileSync(join(parent, "Untitled", "notes.txt"), "utf8")).toBe("mine");
    expect(leftovers(parent)).toEqual([]);
  });

  it("refuses a target that is a file", async () => {
    writeFileSync(join(parent, "Untitled"), "mine");
    const r = await createProject(blank(), opts());
    expect(r).toMatchObject({ ok: false, reason: "taken" });
    expect(readFileSync(join(parent, "Untitled"), "utf8")).toBe("mine");
  });

  it("uses an empty target folder", async () => {
    mkdirSync(join(parent, "Untitled"));
    const r = await createProject(blank(), opts());
    expect(r).toEqual({ ok: true, dir: join(parent, "Untitled") });
    expect(readdirSync(join(parent, "Untitled"))).toEqual(["project.json"]);
    expect(leftovers(parent)).toEqual([]);
  });

  it("a parent that is a file fails with io; the file stays, nothing is left", async () => {
    const file = join(root, "afile");
    writeFileSync(file, "mine");
    const r = await createProject({ ...blank(), parent: file }, opts());
    expect(r).toMatchObject({ ok: false, reason: "io" });
    expect(readFileSync(file, "utf8")).toBe("mine");
    expect(readdirSync(root).sort()).toEqual(["Projects", "afile", "res"]);
  });

  it.skipIf(noChmod)("a read-only parent fails with io, nothing left", async () => {
    chmodSync(parent, 0o555);
    const r = await createProject(blank(), opts());
    expect(r).toMatchObject({ ok: false, reason: "io" });
    expect(readdirSync(parent)).toEqual([]);
  });

  it("a relative parent fails with io before any disk step", async () => {
    const { io, calls } = recording();
    const r = await createProject({ ...blank(), parent: "relative/dir" }, opts(io));
    expect(r).toMatchObject({ ok: false, reason: "io" });
    expect(calls).toEqual([]);
  });
});

describe("createProject: refused before any disk step", () => {
  it.each([
    ["a bad name", blank({ name: "a:b" }), "badName"],
    ["a reserved name", blank({ name: "con" }), "badName"],
    // #215: 100 characters, but 300 bytes: no folder could hold it
    ["a name too long in bytes", blank({ name: "汉".repeat(100) }), "badName"],
    ["an odd width", blank({ width: 1081 }), "badSize"],
    ["a size too small", blank({ height: 8 }), "badSize"],
    ["a size too large", blank({ width: 7682 }), "badSize"],
    ["a fractional size", blank({ width: 100.5 }), "badSize"],
    ["an unknown template", { ...blank(), templateId: "acme.nope" }, "noTemplate"],
  ])("%s", async (_what, req, reason) => {
    const { io, calls } = recording();
    const r = await createProject(req, opts(io));
    expect(r).toMatchObject({ ok: false, reason });
    expect(calls).toEqual([]);
  });
});

describe("createProject: the build marker and the stale sweep (Task 3 fix round 1)", () => {
  const HOUR = 3_600_000;
  const stale = (name: string, marked: boolean) => {
    const dir = join(parent, name);
    mkdirSync(dir);
    writeFileSync(join(dir, "a.txt"), "x");
    if (marked) writeFileSync(join(dir, BUILD_MARKER), "");
    const t = new Date(Date.now() - 5 * HOUR);
    utimesSync(dir, t, t);
    return dir;
  };

  it("the first write in the build folder is the marker, and the finished project has none", async () => {
    const { io, calls } = recording();
    const r = await createProject(blank(), { ...opts(io), random: () => "0123456789ab" });
    expect(r).toMatchObject({ ok: true });
    const build = join(parent, buildFolderName("Untitled", "0123456789ab"));
    const writes = calls.filter((c) => c.step === "writeFile" || c.step === "writeNew");
    expect(writes[0]?.path).toBe(join(build, BUILD_MARKER));
    const dir = (r as { dir: string }).dir;
    expect(existsSync(join(dir, BUILD_MARKER))).toBe(false);
    expect(readdirSync(dir)).toContain("project.json");
  });

  it("the Example's finished project has no marker either", async () => {
    const r = await createProject(example(), opts());
    expect(existsSync(join((r as { dir: string }).dir, BUILD_MARKER))).toBe(false);
  });

  it("a failure removes the marker with the rest", async () => {
    const io = ioOf({ rename: async () => Promise.reject(new Error("no")) });
    const r = await createProject(blank(), opts(io));
    expect(r).toMatchObject({ ok: false, reason: "io" });
    expect(leftovers(parent)).toEqual([]);
  });

  it("a create clears an old marked build folder, and leaves an old unmarked one and a lookalike", async () => {
    const old = stale(buildFolderName("Old", "aaaaaaaaaaaa"), true);
    const unmarked = stale(buildFolderName("Mine", "bbbbbbbbbbbb"), false);
    const notes = stale(".notes.creating-2024", true);
    const r = await createProject(blank(), opts());
    expect(r).toMatchObject({ ok: true });
    expect(existsSync(old)).toBe(false);
    expect(existsSync(unmarked)).toBe(true);
    expect(existsSync(notes)).toBe(true);
  });

  it.each([
    ["a bad name", blank({ name: "a:b" })],
    ["an odd width", blank({ width: 1081 })],
    ["an unknown template", { ...blank(), templateId: "acme.nope" }],
  ])("%s sweeps nothing", async (_what, req) => {
    const old = stale(buildFolderName("Old", "aaaaaaaaaaaa"), true);
    const r = await createProject(req, opts());
    expect(r).toMatchObject({ ok: false });
    expect(existsSync(old)).toBe(true);
  });
});

describe("takenNames", () => {
  it("lists the folder and file names in the parent", async () => {
    mkdirSync(join(parent, "Untitled"));
    writeFileSync(join(parent, "Untitled", "project.json"), "{}");
    writeFileSync(join(parent, "notes.txt"), "");
    expect(await takenNames(parent, REAL_IO)).toEqual(new Set(["Untitled", "notes.txt"]));
  });

  it("leaves out an empty folder (a create uses it), keeps a folder with something in it", async () => {
    mkdirSync(join(parent, "Empty"));
    mkdirSync(join(parent, "Full"));
    writeFileSync(join(parent, "Full", "a.txt"), "");
    expect(await takenNames(parent, REAL_IO)).toEqual(new Set(["Full"]));
  });

  it("asks a subfolder only for its first entry, never for all of them", async () => {
    mkdirSync(join(parent, "Full"));
    for (const n of ["a", "b", "c"]) writeFileSync(join(parent, "Full", n), "");
    const readdir = vi.fn(REAL_IO.readdir);
    await takenNames(parent, ioOf({ readdir }));
    expect(readdir.mock.calls.map((c) => c[0])).toEqual([parent]);
  });

  it("gives an empty set for a parent that doesn't exist", async () => {
    expect(await takenNames(join(root, "nope"), REAL_IO)).toEqual(new Set());
  });
});

describe("resource folders", () => {
  it("packaged: the resources folder and the template's path", () => {
    const r = resourceRoot({ isPackaged: true, resourcesPath: "/opt/k/resources", repoRoot: "/r" });
    expect(r).toBe("/opt/k/resources");
    expect(resourceFolder(r, "templates/example", true)).toBe(
      join("/opt/k/resources", "templates", "example"),
    );
  });

  it("dev: the repo, through DEV_RESOURCE_PATHS", () => {
    const r = resourceRoot({ isPackaged: false, resourcesPath: "/x", repoRoot: REPO });
    expect(r).toBe(REPO);
    expect(join(REPO, DEV_RESOURCE_PATHS["templates/example"] as string)).toBe(EXAMPLE_SOURCE);
    const dir = resourceFolder(r, "templates/example", false);
    expect(dir).toBe(EXAMPLE_SOURCE);
    expect(existsSync(join(dir, "project.json"))).toBe(true);
  });

  it("dev: a path with no entry in the table throws", () => {
    expect(() => resourceFolder("/r", "templates/nope", false)).toThrow(/templates\/nope/);
  });

  it("dev: createProject copies the Example from the repo", async () => {
    const r = await createProject(example(), { io: REAL_IO, resourceRoot: REPO, packaged: false });
    expect(r.ok).toBe(true);
    expect(loads(join(parent, "Example")).settings).toMatchObject({ width: 720, height: 1280 });
  });
});
