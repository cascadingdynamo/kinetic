/** Guard: `realpathSync` keeps a Windows short folder name (`RUNNER~1`) and the app's `realpath`
    doesn't, so a test that compares the two passes everywhere but on Windows. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const TESTS = fileURLToPath(new URL("..", import.meta.url));

it("a test that needs a temp folder's real path uses realTempDir", () => {
  const files = readdirSync(TESTS, { recursive: true, encoding: "utf8" });
  const wrong = files.filter(
    (f) =>
      f.endsWith(".ts") &&
      /realpathSync\(\s*(mkdtempSync|tmpdir)\b/.test(readFileSync(join(TESTS, f), "utf8")),
  );
  expect(files.length).toBeGreaterThan(100);
  expect(wrong).toEqual([]);
});
