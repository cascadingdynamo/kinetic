/**
 * Project-local prefs (plan Task 10): `<project>/.kinetic/prefs.json` in the keyed-file format,
 * never shared: creating the folder also writes `.kinetic/.gitignore` (`*`). Reading never creates
 * anything, and a `.kinetic` that is a link or a file is never written through.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProjectLocalPrefs } from "../../src/main/project-local.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-project-local-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const local = (...p: string[]) => join(dir, ".kinetic", ...p);
const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));

describe("ProjectLocalPrefs", () => {
  it("loading a project without .kinetic creates nothing", async () => {
    const prefs = await ProjectLocalPrefs.load(dir);
    expect(prefs.values()).toEqual({});
    expect(existsSync(local())).toBe(false);
  });

  it("the first write creates .kinetic/prefs.json and a .gitignore of *", async () => {
    const prefs = await ProjectLocalPrefs.load(dir);
    await prefs.set("test.view.zoom", 2);
    expect(readJson(local("prefs.json"))).toEqual({
      version: 2,
      values: { "test.view.zoom": 2 },
    });
    expect(readFileSync(local(".gitignore"), "utf8")).toBe("*\n");
    expect(prefs.values()).toEqual({ "test.view.zoom": 2 });
  });

  it("keeps an unknown id and other fields, and removes a value set to undefined", async () => {
    mkdirSync(local());
    writeFileSync(
      local("prefs.json"),
      JSON.stringify({ version: 2, values: { "acme.a.b": [1], "test.x.y": 1 }, extra: true }),
    );
    const prefs = await ProjectLocalPrefs.load(dir);
    expect(prefs.values()).toEqual({ "acme.a.b": [1], "test.x.y": 1 });
    await prefs.set("test.x.y", undefined);
    expect(readJson(local("prefs.json"))).toEqual({
      version: 2,
      values: { "acme.a.b": [1] },
      extra: true,
    });
  });

  it("leaves a .gitignore the user wrote alone", async () => {
    mkdirSync(local());
    writeFileSync(local(".gitignore"), "prefs.json\n");
    const prefs = await ProjectLocalPrefs.load(dir);
    await prefs.set("test.view.zoom", 1);
    expect(readFileSync(local(".gitignore"), "utf8")).toBe("prefs.json\n");
  });

  it.skipIf(process.platform === "win32")(
    "never writes through a .kinetic that is a link to somewhere else",
    async () => {
      const elsewhere = join(dir, "elsewhere");
      mkdirSync(elsewhere);
      const proj = join(dir, "proj");
      mkdirSync(proj);
      symlinkSync(elsewhere, join(proj, ".kinetic"));
      const prefs = await ProjectLocalPrefs.load(proj);
      await expect(prefs.set("test.view.zoom", 1)).rejects.toThrow(/link/);
      expect(existsSync(join(elsewhere, "prefs.json"))).toBe(false);
      expect(existsSync(join(elsewhere, ".gitignore"))).toBe(false);
    },
  );

  it.skipIf(process.platform === "win32")(
    "never writes through a prefs.json that is a link",
    async () => {
      mkdirSync(local());
      const target = join(dir, "target.json");
      writeFileSync(target, JSON.stringify({ version: 2, values: {} }));
      symlinkSync(target, local("prefs.json"));
      const prefs = await ProjectLocalPrefs.load(dir);
      await expect(prefs.set("test.view.zoom", 1)).rejects.toThrow(/link/);
      expect(readJson(target)).toEqual({ version: 2, values: {} });
    },
  );

  it("a .kinetic that is a file: writes are refused, the file stays", async () => {
    writeFileSync(local(), "not a folder");
    const prefs = await ProjectLocalPrefs.load(dir);
    expect(prefs.values()).toEqual({});
    await expect(prefs.set("test.view.zoom", 1)).rejects.toThrow(/folder/);
    expect(readFileSync(local(), "utf8")).toBe("not a folder");
  });
});
