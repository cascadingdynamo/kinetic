/**
 * The "run as a script" check every repo script uses (scripts/is-main.mjs), and the package
 * scripts started through a linked path: they must run, not silently do nothing and exit 0.
 * Every run here is one that stops at its argument check, before it builds or deletes anything.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isMain } from "../is-main.mjs";

const root = join(import.meta.dirname, "../..");
const scratch = mkdtempSync(join(tmpdir(), "kinetic-is-main-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/**
 * Links a folder. Made inside the describes, never at module load: on Windows without Developer
 * Mode a "dir" symlink throws EPERM, which would fail the whole file. A junction needs no rights.
 */
const linkFolder = (target: string, path: string) =>
  symlinkSync(target, path, process.platform === "win32" ? "junction" : "dir");

/** A link to the repo's scripts folder: the route that used to make the scripts do nothing. */
const linked = join(scratch, "linked-scripts");

const node = (script: string, args: string[]) =>
  spawnSync(process.execPath, [join(linked, script), ...args], {
    cwd: scratch,
    encoding: "utf8",
    timeout: 60_000,
  });

describe("isMain", () => {
  const real = join(scratch, "real");
  const file = join(real, "tool.mjs");
  const viaLink = join(scratch, "via-link");
  const url = pathToFileURL(file).href;
  beforeAll(() => {
    mkdirSync(real);
    writeFileSync(file, "");
    linkFolder(real, viaLink);
  });

  it("is true for the script itself, also through a linked folder", () => {
    expect(isMain(url, { argv1: file })).toBe(true);
    expect(isMain(url, { argv1: join(viaLink, "tool.mjs") })).toBe(true);
  });

  it("is false for another script, a missing path or no argv[1]", () => {
    const other = join(real, "other.mjs");
    writeFileSync(other, "");
    expect(isMain(url, { argv1: other })).toBe(false);
    expect(isMain(url, { argv1: join(scratch, "nowhere.mjs") })).toBe(false);
    expect(isMain(url, { argv1: undefined })).toBe(false);
  });

  it("folds case on Windows only", () => {
    const same = (p: string) => p;
    const meta = "file:///C:/Repo/scripts/tool.mjs";
    const argv1 = "c:\\repo\\SCRIPTS\\tool.mjs";
    const win = { argv1, platform: "win32", realpath: same };
    // fileURLToPath of a C: URL only works on Windows; the helper compares the folded strings.
    if (process.platform === "win32") expect(isMain(meta, win)).toBe(true);
    // the path of file:///a/tool.mjs on this OS (on Windows it gains the current drive)
    const lowerPath = fileURLToPath(pathToFileURL("/a/tool.mjs").href);
    expect(
      isMain(pathToFileURL("/a/Tool.mjs").href, {
        argv1: lowerPath,
        realpath: same,
        platform: "linux",
      }),
    ).toBe(false);
    expect(
      isMain(pathToFileURL("/a/Tool.mjs").href, {
        argv1: lowerPath,
        realpath: same,
        platform: "win32",
      }),
    ).toBe(true);
  });
});

// Each test starts node; under a loaded machine that alone can take seconds.
describe.skipIf(process.platform === "win32")(
  "package scripts started through a link",
  { timeout: 60_000 },
  () => {
    beforeAll(() => linkFolder(join(root, "scripts"), linked));

    it("verify.mjs with no arguments prints its usage and fails", () => {
      const r = node("package/verify.mjs", []);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain("usage: node scripts/package/verify.mjs");
    });

    it("verify.mjs on a folder that does not exist fails and says so", () => {
      const r = node("package/verify.mjs", [join(scratch, "no-such-folder"), "--kind", "build"]);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(/problem: .*no-such-folder.* (does not exist|is not a folder)/);
      expect(r.stdout).not.toContain("ok:");
    });

    it("package.mjs refuses a flag without a value", () => {
      const r = node("package/package.mjs", ["--run"]);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain("--run needs a value");
    });

    it("stage.mjs refuses a flag without a value", () => {
      const r = node("package/stage.mjs", ["--out"]);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain("--out needs a value");
    });
  },
);
