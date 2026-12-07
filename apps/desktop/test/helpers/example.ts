import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The repo's example project, as it ships. Tests never open it in place: the app writes
 * `.kinetic/` (snapshots, local prefs) and may upgrade project.json, which would change the repo
 * and leak one test's state into the next. They open a copy (`copyExample`). A guard
 * (scripts/test/no-example-in-place.test.ts) refuses another way to reach it.
 */
export const EXAMPLE_SOURCE = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
  "examples",
  "hello-short",
);

/** Whether `src` (a path under the example) is in its `.kinetic` folder, which no copy takes:
    a run in place before this helper may have left snapshots there. */
const isKinetic = (src: string): boolean =>
  relative(EXAMPLE_SOURCE, src).split(sep).includes(".kinetic");

/**
 * Copies the example (without `.kinetic`) to `dest` (made if missing; its own folder name, so a
 * test may keep `hello-short`), or to a new temp folder named `hello-short` when none is given.
 * Returns the copy's folder. The caller removes it (for a temp one, its parent: `dirname`).
 */
export function copyExample(dest?: string): string {
  const to = dest ?? join(mkdtempSync(join(tmpdir(), "kinetic-example-")), "hello-short");
  cpSync(EXAMPLE_SOURCE, to, { recursive: true, filter: (src) => !isKinetic(src) });
  return to;
}

/** Removes a copy `copyExample()` made in its own temp folder. */
export function removeExampleCopy(copy: string): void {
  rmSync(dirname(copy), { recursive: true, force: true });
}
