import { mkdirSync, rmSync } from "node:fs";
import { afterAll } from "vitest";
import { realTempDir } from "./real-temp-dir.js";

/**
 * One temp folder for a whole test file, by the same real path and empty at each call: the bundler
 * runs a process per project folder (ADR 0019), so tests that only need a project share its start.
 * Not for tests of the bundler's isolation, ending, crashes or limits: those keep their own folders.
 */
export function sharedTempDir(prefix: string): () => string {
  let dir: string | undefined;
  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  return () => {
    dir ??= realTempDir(prefix);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir);
    return dir;
  };
}
