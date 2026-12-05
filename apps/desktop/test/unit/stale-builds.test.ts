/**
 * Before a create, main clears leftovers of earlier crashed creates in the chosen parent: hidden
 * `.<name>.creating-<random>` folders older than an hour, nothing else. Real temp folders.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ioOf, REAL_IO } from "../../src/main/atomic-file.js";
import { buildFolderName, isBuildFolderName } from "../../src/main/templates/create-project.js";
import { sweepStaleBuilds } from "../../src/main/templates/stale-builds.js";

let parent: string;
const NOW = Date.now();
const HOUR = 3_600_000;
const make = (name: string, ageMs: number, withFile = true) => {
  const dir = join(parent, name);
  mkdirSync(join(dir, "sub"), { recursive: true });
  if (withFile) writeFileSync(join(dir, "sub", "a.txt"), "x");
  const t = new Date(NOW - ageMs);
  utimesSync(dir, t, t);
  return dir;
};

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), "kinetic-stale-"));
});
afterEach(() => rmSync(parent, { recursive: true, force: true }));

describe("isBuildFolderName", () => {
  it("matches exactly what the create makes", () => {
    expect(isBuildFolderName(buildFolderName("My film", "abc123def456"))).toBe(true);
    expect(isBuildFolderName(".x.creating-0a1b")).toBe(true);
    expect(isBuildFolderName("My film")).toBe(false);
    expect(isBuildFolderName(".cache")).toBe(false);
    expect(isBuildFolderName("x.creating-abc")).toBe(false);
    expect(isBuildFolderName(".x.creating-")).toBe(false);
    expect(isBuildFolderName(".x.creating-zzz")).toBe(false);
  });
});

describe("sweepStaleBuilds", () => {
  it("removes an old matching folder with its contents, keeps a fresh one and other hidden folders", async () => {
    const old = make(buildFolderName("Old", "aaaaaaaaaaaa"), 2 * HOUR);
    const fresh = make(buildFolderName("Fresh", "bbbbbbbbbbbb"), 5 * 60_000);
    const other = make(".cache", 5 * HOUR);
    const plain = make("Untitled", 5 * HOUR);
    await sweepStaleBuilds(parent, REAL_IO, NOW, () => {});
    expect(existsSync(old)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
    expect(existsSync(other)).toBe(true);
    expect(existsSync(plain)).toBe(true);
  });

  it("keeps a matching name that is a file", async () => {
    const f = join(parent, buildFolderName("F", "cccccccccccc"));
    writeFileSync(f, "x");
    const t = new Date(NOW - 3 * HOUR);
    utimesSync(f, t, t);
    await sweepStaleBuilds(parent, REAL_IO, NOW, () => {});
    expect(existsSync(f)).toBe(true);
  });

  it("a folder that can't be removed is logged and doesn't stop the rest", async () => {
    const stuck = make(buildFolderName("Stuck", "dddddddddddd"), 2 * HOUR);
    const old = make(buildFolderName("Old", "eeeeeeeeeeee"), 2 * HOUR);
    const logged: string[] = [];
    const io = ioOf({
      rm: async (p) => {
        if (p.includes("Stuck")) throw new Error("busy");
        return REAL_IO.rm(p);
      },
    });
    await sweepStaleBuilds(parent, io, NOW, (m) => logged.push(m));
    expect(existsSync(stuck)).toBe(true);
    expect(existsSync(old)).toBe(false);
    expect(logged).toHaveLength(1);
  });

  it("a missing parent is fine", async () => {
    await expect(
      sweepStaleBuilds(join(parent, "nope"), REAL_IO, NOW, () => {}),
    ).resolves.toBeUndefined();
  });
});
