/**
 * Integration tests move a project's folder only through the harness (`app.moveFolder`): the
 * open's snapshot copies into `<project>/.kinetic/snapshots/` after the open has answered, and on
 * Windows a file open inside the folder makes a rename of it fail with EPERM (PR #304, Windows CI
 * run 47848052777: app-reload renamed the folder while the snapshot still copied). `moveFolder`
 * waits for the snapshots first. This scan refuses a bare `renameSync` / `rename` from node:fs in
 * the integration tests, so the next test that moves a folder can't miss the wait.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const INTEGRATION = join(ROOT, "apps", "desktop", "test", "integration");
/** The one place a folder is renamed: the harness, after the snapshot wait. */
const HARNESS = "app-harness.ts";

/** Each line of `text` that renames with node:fs, as `line: what`. */
function bareMoves(text: string): string[] {
  const out: string[] = [];
  text.split("\n").forEach((line, i) => {
    if (/\brenameSync\s*\(|\bfs\.rename\s*\(|(?<![\w.])rename\(/.test(line))
      out.push(`${i + 1}: a rename outside app.moveFolder (wait for the snapshots first)`);
  });
  return out;
}

describe("integration tests move a project folder only through app.moveFolder", () => {
  it("the scan catches each way to rename", () => {
    expect(bareMoves("    renameSync(dir, renamed);")).toHaveLength(1);
    expect(bareMoves("await rename(dir, other);")).toHaveLength(1);
    expect(bareMoves("await fs.rename(dir, other);")).toHaveLength(1);
    expect(bareMoves("await app.moveFolder(dir, renamed);")).toEqual([]);
    expect(bareMoves('const renamed = join(root, "renamed");')).toEqual([]);
    expect(bareMoves("it(\"saved before the rename (panel id 'problems')\", ...")).toEqual([]);
  });

  it("no integration test renames on its own", () => {
    const found = readdirSync(INTEGRATION)
      .filter((f) => f.endsWith(".ts") && f !== HARNESS)
      .flatMap((f) =>
        bareMoves(readFileSync(join(INTEGRATION, f), "utf8")).map(
          (m) => `${relative(ROOT, join(INTEGRATION, f))}:${m}`,
        ),
      );
    expect(found).toEqual([]);
  });
});
