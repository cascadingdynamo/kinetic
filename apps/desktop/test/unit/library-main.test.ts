/**
 * The main process's read-only reader of the user's safe-zone library
 * (`<userData>/library/safe-zones/*.json`). Everything runs in a temp folder.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clonableOrError,
  isInside,
  listSafeZoneSets,
  readSafeZoneFile,
  SAFE_ZONES_FILE_MAX,
  SAFE_ZONES_FILES_MAX,
  safeZonesDir,
} from "../../src/main/library.js";

let root: string;
let lib: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "kinetic-library-"));
  lib = safeZonesDir(join(root, "userData"));
  mkdirSync(lib, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const SET = { kineticSafeZones: 1, label: "TV", screens: ["pixel-9"], regions: [] };
const put = (name: string, body: string | Buffer = JSON.stringify(SET)) =>
  writeFileSync(join(lib, name), body);
const errorOf = (r: { file: string; error?: string }[], file: string) =>
  r.find((e) => e.file === file)?.error;

/** Every path under `dir` with its size, mtime and content (links as their target). */
function tree(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      const s = lstatSync(p);
      out.push(`${p} ${s.size} ${s.mtimeMs} ${s.isSymbolicLink() ? "link" : ""}`);
      if (s.isDirectory()) walk(p);
      else if (s.isFile()) out.push(readFileSync(p, "base64"));
    }
  };
  walk(dir);
  return out;
}

describe("safeZonesDir", () => {
  it("is <userData>/library/safe-zones", () => {
    expect(safeZonesDir("/u")).toBe(join("/u", "library", "safe-zones"));
  });
});

describe("listSafeZoneSets", () => {
  it("a valid file loads: its name and its parsed JSON", async () => {
    put("tv.json");
    expect(await listSafeZoneSets(lib)).toEqual([{ file: "tv.json", json: SET }]);
  });

  it("a missing folder gives an empty list and is not created", async () => {
    const gone = join(root, "nope", "safe-zones");
    expect(await listSafeZoneSets(gone)).toEqual([]);
    expect(existsSync(gone)).toBe(false);
    expect(existsSync(join(root, "nope"))).toBe(false);
  });

  it("reads only *.json directly in the folder (no subfolders, no other files, no hidden files)", async () => {
    put("a.json");
    put("notes.txt", "hello");
    put("b.json.bak");
    put(".hidden.json");
    mkdirSync(join(lib, "sub"));
    writeFileSync(join(lib, "sub", "deep.json"), JSON.stringify(SET));
    expect((await listSafeZoneSets(lib)).map((e) => e.file)).toEqual(["a.json"]);
  });

  it("an upper-case .JSON (as Windows may save it) is read too", async () => {
    put("TV.JSON");
    expect((await listSafeZoneSets(lib)).map((e) => e.file)).toEqual(["TV.JSON"]);
  });

  it("lists in name order", async () => {
    for (const n of ["c.json", "a.json", "b.json"]) put(n);
    expect((await listSafeZoneSets(lib)).map((e) => e.file)).toEqual([
      "a.json",
      "b.json",
      "c.json",
    ]);
  });

  // b.json and B.json are one file where names ignore case (Windows, macOS)
  it.skipIf(process.platform === "win32" || process.platform === "darwin")(
    "lists in name order ignoring case, with a stable tiebreak",
    async () => {
      for (const n of ["b.json", "B.json", "a.json", "C.json"]) put(n);
      expect((await listSafeZoneSets(lib)).map((e) => e.file)).toEqual([
        "a.json",
        "B.json",
        "b.json",
        "C.json",
      ]);
    },
  );

  it("a file over 256 KB is skipped with its reason", async () => {
    put("big.json", " ".repeat(SAFE_ZONES_FILE_MAX + 1));
    put("edge.json", JSON.stringify(SET).padEnd(SAFE_ZONES_FILE_MAX, " "));
    const r = await listSafeZoneSets(lib);
    expect(errorOf(r, "big.json")).toBe(
      "It's bigger than 256 KB, the most Kinetic reads from one safe-zone file.",
    );
    expect(r.find((e) => e.file === "edge.json")).toEqual({ file: "edge.json", json: SET });
  });

  it("a symlink pointing outside the folder is skipped with its reason", async () => {
    const outside = join(root, "secret.json");
    writeFileSync(outside, JSON.stringify(SET));
    symlinkSync(outside, join(lib, "link.json"));
    expect(await listSafeZoneSets(lib)).toEqual([
      { file: "link.json", error: "It's a link to a file outside the safe zones folder." },
    ]);
  });

  // Windows has no /dev/zero: the link would lead nowhere
  it.skipIf(process.platform === "win32")(
    "a symlink to /dev/zero or a folder outside is refused before anything is opened",
    async () => {
      symlinkSync("/dev/zero", join(lib, "zero.json"));
      symlinkSync(root, join(lib, "up.json"));
      const r = await listSafeZoneSets(lib);
      expect(errorOf(r, "zero.json")).toBe("It's a link to a file outside the safe zones folder.");
      expect(errorOf(r, "up.json")).toBe("It's a link to a file outside the safe zones folder.");
    },
  );

  it("a loop of links is skipped with its own reason", async () => {
    symlinkSync("b.json", join(lib, "a.json"));
    symlinkSync("a.json", join(lib, "b.json"));
    expect(await listSafeZoneSets(lib)).toEqual([
      { file: "a.json", error: "It's a link that leads back to itself." },
      { file: "b.json", error: "It's a link that leads back to itself." },
    ]);
  });

  it("a symlink to another file inside the folder is read", async () => {
    put("real.json");
    symlinkSync(join(lib, "real.json"), join(lib, "alias.json"));
    expect(await listSafeZoneSets(lib)).toEqual([
      { file: "alias.json", json: SET },
      { file: "real.json", json: SET },
    ]);
  });

  it("a link to nothing is skipped with its reason", async () => {
    symlinkSync(join(lib, "gone.txt"), join(lib, "dangling.json"));
    expect(await listSafeZoneSets(lib)).toEqual([
      { file: "dangling.json", error: "It's a link to a file that doesn't exist." },
    ]);
  });

  it("a library folder that is itself a link is followed (the files inside are read)", async () => {
    const real = join(root, "elsewhere");
    mkdirSync(real);
    writeFileSync(join(real, "tv.json"), JSON.stringify(SET));
    const linked = join(root, "linked-lib");
    symlinkSync(real, linked);
    expect(await listSafeZoneSets(linked)).toEqual([{ file: "tv.json", json: SET }]);
  });

  it("a folder named x.json is skipped with its reason", async () => {
    mkdirSync(join(lib, "x.json"));
    expect(await listSafeZoneSets(lib)).toEqual([
      { file: "x.json", error: "It's a folder, not a file." },
    ]);
  });

  it("invalid JSON is skipped with a plain reason and where the first mistake is", async () => {
    put("comma.json", '{\n  "label": "TV",\n}\n');
    put("cut.json", '{ "label": "TV"');
    put("empty.json", "  \n");
    put("words.json", "hello");
    const r = await listSafeZoneSets(lib);
    expect(errorOf(r, "comma.json")).toBe(
      "It isn't valid JSON: the first mistake is on line 3, column 1.",
    );
    expect(errorOf(r, "cut.json")).toBe(
      "It isn't valid JSON: the file ends too soon (a {, [ or quote is never closed).",
    );
    expect(errorOf(r, "empty.json")).toBe("The file is empty.");
    expect(errorOf(r, "words.json")).toMatch(/^It isn't valid JSON/);
    for (const e of r)
      expect("error" in e ? e.error : "").not.toMatch(/position|Unexpected|SyntaxError/);
  });

  it("a file nested deeper than 64 levels is that file's error; the good file next to it loads", async () => {
    put("deep.json", `${"[".repeat(20_000)}${"]".repeat(20_000)}`);
    put("deep-object.json", `${'{"a":'.repeat(65)}1${"}".repeat(65)}`);
    put("edge.json", `${"[".repeat(64)}${"]".repeat(64)}`);
    put("good.json");
    const r = await listSafeZoneSets(lib);
    expect(errorOf(r, "deep.json")).toBe("It's nested too deeply to be a safe-zone file.");
    expect(errorOf(r, "deep-object.json")).toBe("It's nested too deeply to be a safe-zone file.");
    expect(r.find((e) => e.file === "edge.json")).toMatchObject({ file: "edge.json" });
    expect(errorOf(r, "edge.json")).toBeUndefined();
    expect(r.find((e) => e.file === "good.json")).toEqual({ file: "good.json", json: SET });
  });

  it("a value that can't be cloned to the page becomes that one file's error", () => {
    const good = { file: "good.json", json: SET };
    expect(clonableOrError(good)).toBe(good);
    expect(clonableOrError({ file: "f.json", json: { f: () => 1 } })).toEqual({
      file: "f.json",
      error: "It holds values a safe-zone file can't contain.",
    });
    const bad = { file: "e.json", error: "The file is empty." };
    expect(clonableOrError(bad)).toBe(bad);
  });

  it("a schema failure is not the reader's business: the JSON is handed on as it is", async () => {
    put("odd.json", JSON.stringify({ hello: 1 }));
    expect(await listSafeZoneSets(lib)).toEqual([{ file: "odd.json", json: { hello: 1 } }]);
  });

  it("strips a leading UTF-8 byte order mark (older Windows Notepad saves one)", async () => {
    put(
      "bom.json",
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify(SET))]),
    );
    expect(await listSafeZoneSets(lib)).toEqual([{ file: "bom.json", json: SET }]);
  });

  it("a UTF-16 file (Notepad's 'Unicode') or one that isn't UTF-8 gets a reason that says how to fix it", async () => {
    put(
      "utf16.json",
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(JSON.stringify(SET), "utf16le")]),
    );
    put("latin1.json", Buffer.from('{"label": "Caf\xe9"}', "latin1"));
    put("utf16-no-bom.json", Buffer.from(JSON.stringify(SET), "utf16le"));
    const r = await listSafeZoneSets(lib);
    expect(errorOf(r, "utf16.json")).toBe(
      "It's saved as UTF-16. Save it as UTF-8 and Kinetic will read it.",
    );
    expect(errorOf(r, "utf16-no-bom.json")).toBe(
      "It's saved as UTF-16. Save it as UTF-8 and Kinetic will read it.",
    );
    expect(errorOf(r, "latin1.json")).toBe(
      "It isn't saved as UTF-8. Save it as UTF-8 and Kinetic will read it.",
    );
  });

  it("names with spaces or other scripts are read and kept as they are", async () => {
    put("My TV set.json");
    put("Шорты 9×16.json");
    put("caf\u00e9.json");
    expect((await listSafeZoneSets(lib)).map((e) => e.file).sort()).toEqual(
      ["My TV set.json", "caf\u00e9.json", "Шорты 9×16.json"].sort(),
    );
  });

  it("reads at most 200 files; the rest are named once, in one entry", async () => {
    const names = Array.from(
      { length: SAFE_ZONES_FILES_MAX + 5 },
      (_, i) => `set-${String(i).padStart(3, "0")}.json`,
    );
    for (const n of names) put(n);
    const r = await listSafeZoneSets(lib);
    expect(r).toHaveLength(SAFE_ZONES_FILES_MAX + 1);
    expect(r.slice(0, SAFE_ZONES_FILES_MAX).every((e) => "json" in e)).toBe(true);
    expect(r[SAFE_ZONES_FILES_MAX]).toEqual({
      file: names[SAFE_ZONES_FILES_MAX],
      error:
        "The folder holds 205 safe-zone files and Kinetic reads at most 200 (in name order), so this file and 4 more were skipped.",
    });
  });

  it("exactly 200 files are all read, with no extra entry", async () => {
    for (let i = 0; i < SAFE_ZONES_FILES_MAX; i++) put(`s${i}.json`);
    const r = await listSafeZoneSets(lib);
    expect(r).toHaveLength(SAFE_ZONES_FILES_MAX);
    expect(r.every((e) => "json" in e)).toBe(true);
  });

  it("nothing is ever written: the folder and its parent are byte for byte the same", async () => {
    put("a.json");
    put("bad.json", "{");
    put("big.json", " ".repeat(SAFE_ZONES_FILE_MAX + 10));
    mkdirSync(join(lib, "x.json"));
    symlinkSync(join(root, "nowhere"), join(lib, "dangling.json"));
    const before = tree(root);
    await listSafeZoneSets(lib);
    await listSafeZoneSets(join(root, "missing"));
    expect(tree(root)).toEqual(before);
  });

  it("the reader's code has no way to write: no write, create, remove or rename call", () => {
    const src = readFileSync(join(__dirname, "../../src/main/library.ts"), "utf8");
    expect(src).not.toMatch(
      /\b(writeFile|appendFile|mkdir|rm|rmdir|unlink|rename|copyFile|cp|symlink|truncate|chmod|utimes|createWriteStream)\s*\(/,
    );
    expect(src).not.toMatch(/O_(WRONLY|RDWR|CREAT|TRUNC|APPEND)/);
  });

  describe("a file that changes between listing and reading", () => {
    it("becomes a link to outside: refused", async () => {
      put("a.json");
      const outside = join(root, "secret.json");
      writeFileSync(outside, JSON.stringify(SET));
      const r = await listSafeZoneSets(lib, {
        afterList: async () => {
          unlinkSync(join(lib, "a.json"));
          symlinkSync(outside, join(lib, "a.json"));
        },
      });
      expect(r).toEqual([
        { file: "a.json", error: "It's a link to a file outside the safe zones folder." },
      ]);
    });

    it("grows past the cap: refused, and no more than the cap is read", async () => {
      put("a.json");
      const r = await listSafeZoneSets(lib, {
        afterList: async () => put("a.json", " ".repeat(SAFE_ZONES_FILE_MAX * 4)),
      });
      expect(errorOf(r, "a.json")).toMatch(/^It's bigger than 256 KB/);
    });

    it("is removed: left out with no entry (there is nothing to read)", async () => {
      put("a.json");
      put("b.json");
      const r = await listSafeZoneSets(lib, {
        afterList: async () => unlinkSync(join(lib, "a.json")),
      });
      expect(r).toEqual([{ file: "b.json", json: SET }]);
    });

    it("becomes a folder: refused with its reason", async () => {
      put("a.json");
      const r = await listSafeZoneSets(lib, {
        afterList: async () => {
          unlinkSync(join(lib, "a.json"));
          mkdirSync(join(lib, "a.json"));
        },
      });
      expect(r).toEqual([{ file: "a.json", error: "It's a folder, not a file." }]);
    });
  });

  it("a folder that can't be listed rejects with a plain message (not the system's)", async () => {
    put("plain-file");
    await expect(listSafeZoneSets(join(lib, "plain-file"))).rejects.toThrow(
      "It's a file, not a folder.",
    );
  });
});

describe("readSafeZoneFile refuses names that leave the folder", () => {
  it.each([
    "../x.json",
    "..\\x.json",
    "sub/x.json",
    "sub\\x.json",
    "/etc/x.json",
    "C:\\x.json",
    "x.json\0",
    "..",
    ".",
  ])("%j", async (name) => {
    put("x.json");
    const real = lib;
    expect(await readSafeZoneFile(real, name)).toEqual({
      file: name,
      error: "Its name points outside the safe zones folder.",
    });
  });

  it("a plain name inside is read", async () => {
    put("x.json");
    // readSafeZoneFile takes the folder's real path as listSafeZoneSets gets it (the native
    // realpath: on Windows the temp folder's path holds a short 8.3 name, which the native call
    // spells out in full and the JS one leaves as it is)
    expect(await readSafeZoneFile(realpathSync.native(lib), "x.json")).toEqual({
      file: "x.json",
      json: SET,
    });
  });
});

describe("isInside: realpath confinement, also with Windows paths", () => {
  it("POSIX", () => {
    const p = path.posix;
    expect(isInside("/u/lib", "/u/lib/a.json", p)).toBe(true);
    expect(isInside("/u/lib", "/u/lib/..a.json", p)).toBe(true);
    expect(isInside("/u/lib", "/u/lib/sub/a.json", p)).toBe(true);
    expect(isInside("/u/lib", "/u/lib", p)).toBe(false);
    expect(isInside("/u/lib", "/u/lib2/a.json", p)).toBe(false);
    expect(isInside("/u/lib", "/u/a.json", p)).toBe(false);
    expect(isInside("/u/lib", "/etc/passwd", p)).toBe(false);
    expect(isInside("/u/Lib", "/u/lib/a.json", p)).toBe(false);
  });

  it("Windows (path.win32)", () => {
    const w = path.win32;
    expect(isInside("C:\\Users\\A\\lib", "C:\\Users\\A\\lib\\a.json", w)).toBe(true);
    expect(isInside("C:\\Users\\A\\lib", "C:\\Users\\A\\lib\\..a.json", w)).toBe(true);
    // Windows paths ignore case: realpath gives one spelling, but a drive letter may differ.
    expect(isInside("C:\\Users\\A\\lib", "c:\\users\\a\\LIB\\a.json", w)).toBe(true);
    expect(isInside("C:\\Users\\A\\lib", "C:\\Users\\A\\lib", w)).toBe(false);
    expect(isInside("C:\\Users\\A\\lib", "C:\\Users\\A\\lib2\\a.json", w)).toBe(false);
    expect(isInside("C:\\Users\\A\\lib", "C:\\Users\\A\\a.json", w)).toBe(false);
    expect(isInside("C:\\Users\\A\\lib", "D:\\Users\\A\\lib\\a.json", w)).toBe(false);
    expect(isInside("C:\\Users\\A\\lib", "\\\\server\\share\\a.json", w)).toBe(false);
    expect(isInside("\\\\?\\C:\\Users\\A\\lib", "\\\\?\\C:\\Users\\A\\lib\\a.json", w)).toBe(true);
    expect(isInside("\\\\server\\share\\lib", "\\\\server\\share\\lib\\a.json", w)).toBe(true);
    expect(isInside("\\\\server\\share\\lib", "\\\\server\\other\\lib\\a.json", w)).toBe(false);
  });
});
