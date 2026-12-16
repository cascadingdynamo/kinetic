/**
 * The settings stores take every file step through the `FileIo` seam (issue #113): a test's io
 * then counts each one (`fakeTimeIo` holds fake time while it runs) and the slow-disk mode
 * (`KINETIC_SLOW_IO`) delays each one. A direct `fs`/`fsp` call in a store is a step neither sees.
 * Allowed: the seam's own real steps (`REAL_IO` and the writes it is built on), `syncFolder` (a
 * folder flush, best effort) and the synchronous end-of-session writes (`writeJsonSync`, with its
 * `SyncIo`, and `readSync`; local-folder's `ensureFolderSync` and `kindOfSync`).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { STORE_FS_ALLOWED, STORE_MODULES, scanStoreFs } from "./store-fs-scan.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const src = (...lines: string[]) => lines.join("\n");

describe("scanStoreFs", () => {
  it("finds namespace calls and named-import calls of fs", () => {
    const s = src(
      'import * as fsp from "node:fs/promises";',
      'import { readFileSync as read, constants } from "node:fs";',
      'import fs from "fs";',
      "export async function load(io: FileIo) {",
      "  await io.readFile(p);",
      "  await fsp.stat(p);", // 6
      "  read(p);", // 7
      "  fs.existsSync(p);", // 8
      "  const mode = constants.W_OK;",
      "  // fsp.rm(p)",
      '  const s = "fsp.rm(p)";',
      "}",
    );
    expect(scanStoreFs(s, [])).toEqual([
      { line: 6, call: "fsp.stat", fn: "load" },
      { line: 7, call: "read", fn: "load" },
      { line: 8, call: "fs.existsSync", fn: "load" },
    ]);
  });

  it("finds calls through require, a dynamic import and names destructured from either", () => {
    const s = src(
      'const fs = require("fs");',
      'const { statSync: st } = require("node:fs");',
      'import * as fsp from "node:fs/promises";',
      "export async function load() {",
      '  const dyn = await import("node:fs/promises");',
      "  const { readFile, rm: remove } = fsp;",
      "  fs.readFileSync(p);", // 7
      "  st(p);", // 8
      "  await dyn.lstat(p);", // 9
      "  await readFile(p);", // 10
      "  await remove(p);", // 11
      '  await (await import("fs/promises")).mkdir(p);', // 12
      '  require("fs").rmSync(p);', // 13
      '  const path = require("node:path");',
      "  path.join(p);",
      "}",
    );
    expect(scanStoreFs(s, []).map((c) => [c.line, c.call])).toEqual([
      [7, "fs.readFileSync"],
      [8, "st"],
      [9, "dyn.lstat"],
      [10, "readFile"],
      [11, "remove"],
      [12, "import(fs/promises)"],
      [13, "require(fs)"],
    ]);
  });

  it("allows a call inside an allowed function or const, and nothing outside it", () => {
    const s = src(
      'import * as fsp from "node:fs/promises";',
      "export async function syncFolder(dir: string) {",
      '  const fh = await fsp.open(dir, "r");',
      "}",
      "export const REAL_IO = {",
      "  rm: (p) => fsp.rm(p, { force: true }),",
      "};",
      "async function other() {",
      "  await fsp.rm(p);", // 9
      "}",
    );
    expect(scanStoreFs(s, ["syncFolder", "REAL_IO"])).toEqual([
      { line: 9, call: "fsp.rm", fn: "other" },
    ]);
  });
});

describe("the settings stores", () => {
  it.each(STORE_MODULES)("%s calls fs only through the io (or an allowed function)", (name) => {
    const s = readFileSync(join(ROOT, "apps/desktop/src/main", `${name}.ts`), "utf8");
    expect(scanStoreFs(s, STORE_FS_ALLOWED[name] ?? [])).toEqual([]);
  });

  it("mutation: a direct read planted in keyed-file is found", () => {
    const s = readFileSync(join(ROOT, "apps/desktop/src/main/keyed-file.ts"), "utf8");
    const planted = `import * as fsp from "node:fs/promises";\n${s}\nasync function planted() {\n  await fsp.readFile("x");\n}\n`;
    expect(scanStoreFs(planted, STORE_FS_ALLOWED["keyed-file"] ?? [])).toEqual([
      expect.objectContaining({ call: "fsp.readFile", fn: "planted" }),
    ]);
  });

  it.each([
    [
      "a require",
      'const fs = require("node:fs");\nasync function planted() {\n  fs.statSync("x");\n}',
    ],
    [
      "a dynamic import",
      'async function planted() {\n  const f = await import("node:fs/promises");\n  await f.stat("x");\n}',
    ],
    [
      "a name destructured from fsp",
      'import * as fsp from "node:fs/promises";\nconst { lstat } = fsp;\nasync function planted() {\n  await lstat("x");\n}',
    ],
  ])("mutation: a direct step through %s planted in project-local is found", (_how, code) => {
    const s = readFileSync(join(ROOT, "apps/desktop/src/main/project-local.ts"), "utf8");
    expect(scanStoreFs(`${s}\n${code}\n`, STORE_FS_ALLOWED["project-local"] ?? [])).toEqual([
      expect.objectContaining({ fn: "planted" }),
    ]);
  });

  it("mutation: kindOf's old direct lstat is found", () => {
    const s = readFileSync(join(ROOT, "apps/desktop/src/main/local-folder.ts"), "utf8");
    const planted = `import * as fsp from "node:fs/promises";\n${s.replace("ioOf(io).lstat(path)", "fsp.lstat(path)")}`;
    expect(scanStoreFs(planted, STORE_FS_ALLOWED["local-folder"] ?? [])).toEqual([
      expect.objectContaining({ call: "fsp.lstat", fn: "kindOf" }),
    ]);
  });
});
