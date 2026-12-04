/**
 * The settings stores take every file step through the `FileIo` seam (issue #113): a test's io
 * then counts each one (`fakeTimeIo` holds fake time while it runs) and the slow-disk mode
 * (`KINETIC_SLOW_IO`) delays each one. A direct `fs`/`fsp` call in a store is a step neither sees.
 * Allowed: the seam's own real steps (`REAL_IO` and the writes it is built on), `syncFolder` (a
 * folder flush, best effort) and the synchronous end-of-session write (`writeJsonSync`, with its
 * `SyncIo`).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { STORE_FS_ALLOWED, STORE_MODULES, scanStoreFs } from "./store-fs-scan.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const src = (...lines: string[]) => lines.join("\n");

describe("scanStoreFs", () => {
  it("finds namespace calls, named-import calls and require'd calls of fs", () => {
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
});
