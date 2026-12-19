/** Guard: `realpathSync` keeps a Windows short folder name (`RUNNER~1`) and the app's `realpath`
    doesn't, so a test that compares the two passes everywhere but on Windows. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { stripComments } from "./look-scan.js";

const TESTS = fileURLToPath(new URL("..", import.meta.url));
const API_SURFACE = join("contract", "api-surface.ts");
// The API script compares its own two names, with no temp folder involved.
const MAIN_CHECK =
  "return fold(realpathSync(import.meta.filename)) === fold(realpathSync(started));";

// shortcut: scans calls by name. Revisit if tests start aliasing realpathSync.
function usesShortPath(file: string, code: string) {
  if (!code.includes("realpathSync")) return false;
  const source = stripComments(code, "ts");
  return /\brealpathSync\s*\(/.test(file === API_SURFACE ? source.replace(MAIN_CHECK, "") : source);
}

it("finds qualified calls and paths passed through a variable", () => {
  const file = "example.test.ts";
  expect(usesShortPath(file, "realpathSync(tmpdir())")).toBe(true);
  expect(usesShortPath(file, "fs.realpathSync(fs.mkdtempSync(prefix))")).toBe(true);
  expect(usesShortPath(file, "const dir = join(base, 'project'); realpathSync(dir)")).toBe(true);
});

it("allows native paths and only the API script's entry-point check", () => {
  expect(usesShortPath(API_SURFACE, MAIN_CHECK)).toBe(false);
  expect(usesShortPath(API_SURFACE, `${MAIN_CHECK}\nrealpathSync(dir)`)).toBe(true);
  expect(usesShortPath("example.test.ts", MAIN_CHECK)).toBe(true);
  expect(usesShortPath("example.test.ts", "fs.realpathSync.native(dir)")).toBe(false);
  expect(usesShortPath("example.test.ts", "// realpathSync(dir)")).toBe(false);
});

it("a test that needs a temp folder's real path uses realTempDir", () => {
  const files = readdirSync(TESTS, { recursive: true, encoding: "utf8" }).filter(
    (f) => /\.tsx?$/.test(f) && f !== join("unit", "temp-dir-guard.test.ts"), // examples above
  );
  const wrong = files.filter((f) => usesShortPath(f, readFileSync(join(TESTS, f), "utf8")));
  expect(files.length).toBeGreaterThan(100);
  expect(
    wrong,
    "Use realTempDir for a new folder or realpathSync.native for an existing path.",
  ).toEqual([]);
});
