/**
 * "Show Safe Zones Folder" in main (`main/library-folder.ts`): the library code's one write. It
 * makes the fixed folder (empty) if it is missing and opens it; it never writes a file. Everything
 * runs in a temp folder, with a fake file manager.
 */
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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
    expect(await showSafeZonesFolder(lib, open)).toBe(null);
    expect(statSync(lib).isDirectory()).toBe(true);
    expect(readdirSync(lib)).toEqual([]);
    expect(opened).toEqual([lib]);
  });

  it("leaves a folder that exists, and every file in it, exactly as it was", async () => {
    mkdirSync(lib, { recursive: true });
    writeFileSync(join(lib, "tv.json"), "{}");
    const before = lstatSync(join(lib, "tv.json")).mtimeMs;
    expect(await showSafeZonesFolder(lib, open)).toBe(null);
    expect(readdirSync(lib)).toEqual(["tv.json"]);
    expect(readFileSync(join(lib, "tv.json"), "utf8")).toBe("{}");
    expect(lstatSync(join(lib, "tv.json")).mtimeMs).toBe(before);
    expect(opened).toEqual([lib]);
  });

  it("a file where the folder should be is left alone; the reason names its path", async () => {
    mkdirSync(join(lib, ".."), { recursive: true });
    writeFileSync(lib, "not a folder");
    expect(await showSafeZonesFolder(lib, open)).toEqual({
      reason: `A file is in its place: ${lib}`,
      fix: "Move the file that is in the way, then try again.",
      step: { key: "moveFile" },
    });
    expect(readFileSync(lib, "utf8")).toBe("not a folder");
    expect(opened).toEqual([]);
  });

  it("a parent library folder that is a file: the reason names the parent, not the folder", async () => {
    const parent = dirname(lib);
    mkdirSync(dirname(parent), { recursive: true });
    writeFileSync(parent, "not a folder");
    expect(await showSafeZonesFolder(lib, open)).toEqual({
      reason: `Its parent folder is a file: ${parent}`,
      fix: "Move the file that is in the way, then try again.",
      step: { key: "moveFile" },
    });
    expect(readFileSync(parent, "utf8")).toBe("not a folder");
    expect(opened).toEqual([]);
  });

  it.skipIf(process.platform === "win32")(
    "a link that leads nowhere gets a plain reason, no error code",
    async () => {
      mkdirSync(dirname(lib), { recursive: true });
      symlinkSync(join(root, "gone"), lib);
      const failure = await showSafeZonesFolder(lib, open);
      expect(failure).toEqual({
        reason: `It's a link to a folder that doesn't exist: ${lib}`,
        fix: "Remove the link or make the folder it points to, then try again.",
        step: { key: "removeLink" },
      });
      expect(existsSync(join(root, "gone"))).toBe(false);
      expect(opened).toEqual([]);
    },
  );

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a parent Kinetic may not write to: permission denied, with the fix",
    async () => {
      const parent = dirname(lib);
      mkdirSync(parent, { recursive: true });
      chmodSync(parent, 0o500);
      try {
        expect(await showSafeZonesFolder(lib, open)).toEqual({
          reason: "Kinetic isn't allowed to make it (permission denied).",
          fix: `Allow writing to ${parent}, then try again.`,
          step: { key: "allowWriting", folder: parent },
        });
      } finally {
        chmodSync(parent, 0o700);
      }
    },
  );

  it("says when the file manager doesn't open, and how to open the folder yourself", async () => {
    expect(await showSafeZonesFolder(lib, async () => "No application")).toEqual({
      reason: "The file manager didn't start (No application).",
      fix: `Open the folder yourself: ${lib}`,
      step: { key: "openIt", folder: lib },
    });
  });

  it("its code writes nothing but the folder: no file write, remove or rename call", () => {
    const src = readFileSync(new URL("../../src/main/library-folder.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(
      /\b(writeFile|appendFile|rm|rmdir|unlink|rename|copyFile|cp|symlink|truncate|chmod|utimes|createWriteStream|open)\s*\(/,
    );
    expect([...src.matchAll(/\bmkdir\s*\(/g)]).toHaveLength(1);
  });
});
