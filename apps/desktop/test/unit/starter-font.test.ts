/**
 * The starter fonts (`main/starter-font.ts`): the list and its files, and the copy of one into a
 * project, on a real folder: the font and its licence land in assets/fonts, nothing there is ever
 * overwritten, and a disk that refuses leaves the project as it was and says why.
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
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type FileIo, ioOf } from "../../src/main/atomic-file.js";
import { hashOf } from "../../src/main/revision-of.js";
import { copyStarterFont, readStarterFonts } from "../../src/main/starter-font.js";
import { resourceFolder } from "../../src/main/templates/resource-dir.js";
import { STARTER_FONTS, type StarterFont } from "../../src/shared/starter-fonts.js";

const folderOf = (resource: string) =>
  resourceFolder(join(import.meta.dirname, "../../../.."), resource, false);
const bytesOf = (f: StarterFont) => readFileSync(join(folderOf(f.resource), f.font));
const [BOLD] = STARTER_FONTS;
const FONT = bytesOf(BOLD);
const LICENCE = readFileSync(join(folderOf(BOLD.resource), BOLD.licence));

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-font-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const fonts = () => join(dir, "assets", "fonts");
const names = () => readdirSync(fonts()).sort();
const copy = (io: Partial<FileIo> = {}, open = () => true, font: StarterFont = BOLD) =>
  copyStarterFont(dir, font, folderOf, ioOf(io), open);
const failing = (code: string) => () =>
  Promise.reject(Object.assign(new Error(code), { code })) as Promise<never>;

/** The font's name for a person, from its own name table: the family, and the style unless it is
    the only one here. */
function nameInside(font: Buffer): string {
  const records = Array.from({ length: font.readUInt16BE(4) }, (_, i) => 12 + 16 * i);
  const table = records.find((at) => font.toString("latin1", at, at + 4) === "name") as number;
  const at = font.readUInt32BE(table + 8);
  const strings = at + font.readUInt16BE(at + 4);
  const text = (id: number) => {
    for (let r = at + 6; r < strings; r += 12) {
      // the Windows names, in UTF-16
      if (font.readUInt16BE(r) !== 3 || font.readUInt16BE(r + 6) !== id) continue;
      const from = strings + font.readUInt16BE(r + 10);
      return Buffer.from(font.subarray(from, from + font.readUInt16BE(r + 8)))
        .swap16()
        .toString("utf16le");
    }
  };
  return text(1) === "Inter" ? `${text(1)} ${text(2)}` : String(text(1));
}

describe("the starter fonts", () => {
  it("are the approved six, each by the name in its file, Add Text's first", () => {
    expect(STARTER_FONTS.map((f) => f.name)).toEqual([
      "Inter Bold",
      "Inter Regular",
      "Anton",
      "DM Serif Display",
      "Pacifico",
      "Space Mono",
    ]);
    for (const f of STARTER_FONTS) expect(nameInside(bytesOf(f))).toBe(f.name);
  });

  it("reach the page with their bytes and those bytes' hash", async () => {
    const read = await readStarterFonts(folderOf, ioOf({}), expect.fail);
    expect(read.map((f) => [f.id, f.kind])).toEqual(STARTER_FONTS.map((f) => [f.name, "font"]));
    expect(Buffer.from(read[0]?.bytes ?? []).equals(FONT)).toBe(true);
    expect(read[0]?.contentHash).toBe(hashOf(FONT));
  });

  it("are offered without one that can't be read", async () => {
    const io = ioOf({});
    const unread: string[] = [];
    const read = await readStarterFonts(
      folderOf,
      ioOf({
        readFile: (path) =>
          path.includes("Anton") ? Promise.reject(new Error("gone")) : io.readFile(path),
      }),
      (font) => unread.push(font),
    );
    expect(unread).toEqual(["Anton"]);
    expect(read.map((f) => f.id)).not.toContain("Anton");
    expect(read).toHaveLength(5);
  });
});

describe("copyStarterFont", () => {
  it("puts each font beside its licence, one licence for both Inters", async () => {
    for (const f of STARTER_FONTS) expect(await copy({}, undefined, f)).toHaveProperty("path");
    expect(names()).toEqual([
      "Anton-OFL.txt",
      "Anton-Regular.ttf",
      "DMSerifDisplay-OFL.txt",
      "DMSerifDisplay-Regular.ttf",
      "Inter-Bold.ttf",
      "Inter-LICENSE.txt",
      "Inter-Regular.ttf",
      "Pacifico-OFL.txt",
      "Pacifico-Regular.ttf",
      "SpaceMono-OFL.txt",
      "SpaceMono-Regular.ttf",
    ]);
    for (const f of STARTER_FONTS)
      expect(readFileSync(join(fonts(), basename(f.font))).equals(bytesOf(f))).toBe(true);
  });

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
