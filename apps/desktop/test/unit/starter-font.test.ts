/**
 * The starter font's copy into a project (`main/starter-font.ts`), on a real folder: the font and
 * its licence land in assets/fonts, nothing there is ever overwritten, and a disk that refuses
 * leaves the project as it was and says why.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type FileIo, ioOf } from "../../src/main/atomic-file.js";
import { copyStarterFont } from "../../src/main/starter-font.js";
import { resourceFolder, STARTER_FONT_RESOURCE } from "../../src/main/templates/resource-dir.js";

const SOURCE = resourceFolder(
  join(import.meta.dirname, "../../../.."),
  STARTER_FONT_RESOURCE,
  false,
);
const FONT = readFileSync(join(SOURCE, "Inter-Bold.ttf"));
const LICENCE = readFileSync(join(SOURCE, "LICENSE.txt"));

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-font-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const fonts = () => join(dir, "assets", "fonts");
const names = () => readdirSync(fonts()).sort();
const copy = (io: Partial<FileIo> = {}, open = () => true) =>
  copyStarterFont(dir, SOURCE, ioOf(io), open);
const failing = (code: string) => () =>
  Promise.reject(Object.assign(new Error(code), { code })) as Promise<never>;

describe("copyStarterFont", () => {
  it("copies the font and its licence into assets/fonts", async () => {
    expect(await copy()).toEqual({ path: "assets/fonts/Inter-Bold.ttf" });
    expect(names()).toEqual(["Inter-Bold.ttf", "Inter-LICENSE.txt"]);
    expect(readFileSync(join(fonts(), "Inter-Bold.ttf")).equals(FONT)).toBe(true);
    expect(readFileSync(join(fonts(), "Inter-LICENSE.txt")).equals(LICENCE)).toBe(true);
  });

  it("uses the copy an undone Add Text left", async () => {
    await copy();
    expect(await copy()).toEqual({ path: "assets/fonts/Inter-Bold.ttf" });
    expect(names()).toHaveLength(2);
  });

  it("takes the next free name beside another file, whatever its case, and leaves it alone", async () => {
    mkdirSync(fonts(), { recursive: true });
    writeFileSync(join(fonts(), "inter-bold.TTF"), "mine");
    writeFileSync(join(fonts(), "Inter-Bold-2.ttf"), "mine too");
    expect(await copy()).toEqual({ path: "assets/fonts/Inter-Bold-3.ttf" });
    expect(readFileSync(join(fonts(), "inter-bold.TTF"), "utf8")).toBe("mine");
    expect(readFileSync(join(fonts(), "Inter-Bold-2.ttf"), "utf8")).toBe("mine too");
  });

  it("gives the name as it is on disk when the same font is there in another case", async () => {
    mkdirSync(fonts(), { recursive: true });
    writeFileSync(join(fonts(), "INTER-BOLD.ttf"), FONT);
    expect(await copy()).toEqual({ path: "assets/fonts/INTER-BOLD.ttf" });
  });

  it("never writes over a file that takes the name during the copy", async () => {
    const io = ioOf({});
    const raced = await copy({
      async link(from, to) {
        if (to.endsWith("Inter-Bold.ttf")) writeFileSync(to, "saved meanwhile");
        await io.link(from, to);
      },
    });
    expect(raced).toEqual({ path: "assets/fonts/Inter-Bold-2.ttf" });
    expect(readFileSync(join(fonts(), "Inter-Bold.ttf"), "utf8")).toBe("saved meanwhile");
  });

  it("takes a font whose temporary name couldn't be removed as copied", async () => {
    const r = await copy({ unlink: failing("EACCES") });
    expect(r).toEqual({ path: "assets/fonts/Inter-Bold.ttf" });
  });

  // what Linux and Windows say when a link is asked for on a FAT or exFAT drive
  it.each(["EPERM", "EISDIR"])("copies on a drive without hard links: %s", async (code) => {
    expect(await copy({ link: failing(code) })).toEqual({ path: "assets/fonts/Inter-Bold.ttf" });
    expect(names()).toEqual(["Inter-Bold.ttf", "Inter-LICENSE.txt"]);
    expect(readFileSync(join(fonts(), "Inter-Bold.ttf")).equals(FONT)).toBe(true);
  });

  it.each([
    ["ENOSPC", "diskFull"],
    ["EDQUOT", "diskFull"],
    ["EROFS", "readOnly"],
    ["EACCES", "readOnly"],
    ["EPERM", "readOnly"],
    ["EIO", "failed"],
  ])("says why a write failed: %s", async (code, problem) => {
    expect(await copy({ writeNew: failing(code) })).toEqual({ problem, code });
    expect(names()).toEqual([]);
  });

  it("never writes through a link, or over a file, where the folder should be", async () => {
    const elsewhere = mkdtempSync(join(tmpdir(), "kinetic-font-out-"));
    try {
      symlinkSync(elsewhere, join(dir, "assets"), "junction");
      expect(await copy()).toEqual({ problem: "notFolder" });
      expect(readdirSync(elsewhere)).toEqual([]);
    } finally {
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it("makes no project folder again after it is gone", async () => {
    rmSync(dir, { recursive: true });
    expect(await copy()).toEqual({ problem: "failed", code: "ENOENT" });
    expect(existsSync(dir)).toBe(false);
  });

  it("puts nothing in place once the project has closed", async () => {
    let open = true;
    const io = ioOf({});
    const r = await copy(
      {
        async writeNew(path, data) {
          await io.writeNew(path, data);
          open = false;
        },
      },
      () => open,
    );
    expect(r).toEqual({ problem: "closed" });
    expect(names()).toEqual([]);
  });
});
