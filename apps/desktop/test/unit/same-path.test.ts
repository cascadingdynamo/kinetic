import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { samePath } from "../helpers/same-path.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kinetic-samepath-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("samePath", () => {
  it("is true for a folder and its real path", () => {
    expect(samePath(dir, realpathSync.native(dir))).toBe(true);
  });
  it("is true through a symlink", () => {
    const link = join(dir, "link");
    mkdirSync(join(dir, "real"));
    try {
      symlinkSync(join(dir, "real"), link, "dir");
    } catch {
      return; // no symlinks here (Windows without the right)
    }
    expect(samePath(link, join(dir, "real"))).toBe(true);
  });
  it("is false for two different folders", () => {
    mkdirSync(join(dir, "a"));
    mkdirSync(join(dir, "b"));
    expect(samePath(join(dir, "a"), join(dir, "b"))).toBe(false);
  });
});
