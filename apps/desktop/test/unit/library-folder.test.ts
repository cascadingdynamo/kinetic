/**
 * "Show Safe Zones Folder" in main (`main/library-folder.ts`): the library code's one write. It
 * makes the fixed folder (empty) if it is missing and opens it; it never writes a file. Everything
 * runs in a temp folder, with a fake file manager.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { safeZonesDir } from "../../src/main/library.js";
import { showSafeZonesFolder } from "../../src/main/library-folder.js";

let root: string;
let lib: string;
let opened: string[];
const open = async (dir: string) => {
  opened.push(dir);
  return "";
};
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "kinetic-library-folder-"));
  lib = safeZonesDir(join(root, "userData"));
  opened = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("showSafeZonesFolder", () => {
  it("makes a missing folder (and its parents), empty, then opens it", async () => {
    expect(existsSync(lib)).toBe(false);
    await showSafeZonesFolder(lib, open);
    expect(statSync(lib).isDirectory()).toBe(true);
    expect(readdirSync(lib)).toEqual([]);
    expect(opened).toEqual([lib]);
  });

  it("leaves a folder that exists, and every file in it, exactly as it was", async () => {
    mkdirSync(lib, { recursive: true });
    writeFileSync(join(lib, "tv.json"), "{}");
    const before = lstatSync(join(lib, "tv.json")).mtimeMs;
    await showSafeZonesFolder(lib, open);
    expect(readdirSync(lib)).toEqual(["tv.json"]);
    expect(readFileSync(join(lib, "tv.json"), "utf8")).toBe("{}");
    expect(lstatSync(join(lib, "tv.json")).mtimeMs).toBe(before);
    expect(opened).toEqual([lib]);
  });

  it("a file where the folder should be is left alone, with a plain reason", async () => {
    mkdirSync(join(lib, ".."), { recursive: true });
    writeFileSync(lib, "not a folder");
    await expect(showSafeZonesFolder(lib, open)).rejects.toThrow("It's a file, not a folder.");
    expect(readFileSync(lib, "utf8")).toBe("not a folder");
    expect(opened).toEqual([]);
  });

  it("says when the file manager doesn't open", async () => {
    await expect(showSafeZonesFolder(lib, async () => "No application")).rejects.toThrow(
      "The file manager didn't start (No application).",
    );
  });

  it("its code writes nothing but the folder: no file write, remove or rename call", () => {
    const src = readFileSync(new URL("../../src/main/library-folder.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(
      /\b(writeFile|appendFile|rm|rmdir|unlink|rename|copyFile|cp|symlink|truncate|chmod|utimes|createWriteStream|open)\s*\(/,
    );
    expect([...src.matchAll(/\bmkdir\s*\(/g)]).toHaveLength(1);
  });
});
