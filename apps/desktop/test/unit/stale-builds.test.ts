/**
 * Before a create, main clears leftovers of earlier crashed creates in the chosen parent: hidden
 * `.<name>.creating-<random>` folders older than an hour, nothing else. Real temp folders.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ioOf, REAL_IO } from "../../src/main/atomic-file.js";
import {
  BUILD_MARKER,
  buildFolderName,
  isBuildFolderName,
  randomPart,
} from "../../src/main/templates/build-folder.js";
import { removeTree, sweepStaleBuilds } from "../../src/main/templates/stale-builds.js";
import { projectNameProblem } from "../../src/shared/templates/index.js";

let parent: string;
const NOW = Date.now();
const HOUR = 3_600_000;
const make = (name: string, ageMs: number, marked = true) => {
  const dir = join(parent, name);
  mkdirSync(join(dir, "sub"), { recursive: true });
  writeFileSync(join(dir, "sub", "a.txt"), "x");
  if (marked) writeFileSync(join(dir, BUILD_MARKER), "");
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
    expect(isBuildFolderName(buildFolderName("x", randomPart()))).toBe(true);
    expect(isBuildFolderName(".x.creating-0a1b")).toBe(false); // not the random part's length
    expect(isBuildFolderName("My film")).toBe(false);
    expect(isBuildFolderName(".cache")).toBe(false);
    expect(isBuildFolderName("x.creating-abc")).toBe(false);
    expect(isBuildFolderName(".x.creating-")).toBe(false);
    expect(isBuildFolderName(".x.creating-zzz")).toBe(false);
    // a user's folder that happens to look close
    expect(isBuildFolderName(".notes.creating-2024")).toBe(false);
    expect(isBuildFolderName(".x.creating-0123456789AB")).toBe(false); // upper case
    expect(isBuildFolderName(".x.creating-0123456789abc")).toBe(false);
  });

  it("the name part is one a project can have", () => {
    expect(isBuildFolderName(".a/b.creating-0123456789ab")).toBe(false);
    expect(isBuildFolderName(".CON.creating-0123456789ab")).toBe(false);
    expect(isBuildFolderName(`.${"x".repeat(300)}.creating-0123456789ab`)).toBe(false);
  });

  it("still matches an older version's folder for a name over the byte rule (#215)", () => {
    // 90 CJK characters: refused for a new project now, but an older version could make its
    // build folder on Windows (NTFS counts UTF-16 units), so a killed create's folder is swept
    const name = "汉".repeat(90);
    expect(projectNameProblem(name)).toBe("tooLong");
    expect(isBuildFolderName(buildFolderName(name, "0123456789ab"))).toBe(true);
    expect(isBuildFolderName(buildFolderName("汉".repeat(101), "0123456789ab"))).toBe(false);
  });

  it("randomPart always has the length and alphabet the pattern accepts", () => {
    for (let i = 0; i < 50; i++)
      expect(isBuildFolderName(buildFolderName("x", randomPart()))).toBe(true);
  });
});

describe("removeTree: the marker goes last", () => {
  it("a folder that can't be removed keeps its marker, so the next sweep removes it", async () => {
    const dir = make(buildFolderName("Busy", "cccccccccccc"), 2 * HOUR);
    const failing = ioOf({
      rmdir: async (path: string) => {
        if (path === dir) throw new Error("busy");
        return REAL_IO.rmdir(path);
      },
    });
    await expect(removeTree(dir, failing)).rejects.toThrow("busy");
    expect(existsSync(join(dir, "sub"))).toBe(false);
    expect(existsSync(join(dir, BUILD_MARKER))).toBe(true);
    const t = new Date(NOW - 2 * HOUR);
    utimesSync(dir, t, t);
    await sweepStaleBuilds(parent, REAL_IO, NOW, () => {});
    expect(existsSync(dir)).toBe(false);
  });

  it("an item that can't be removed leaves the marker where it was", async () => {
    const dir = make(buildFolderName("Stuck", "dddddddddddd"), 2 * HOUR);
    const failing = ioOf({
      rm: async (path: string) => {
        if (path.endsWith("a.txt")) throw new Error("busy file");
        return REAL_IO.rm(path);
      },
    });
    await expect(removeTree(dir, failing)).rejects.toThrow("busy file");
    expect(existsSync(join(dir, BUILD_MARKER))).toBe(true);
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

  it("keeps a user's old folder named like a build folder: right-ish name, no marker", async () => {
    const notes = make(".notes.creating-2024", 5 * HOUR);
    const unmarked = make(buildFolderName("Notes", "aaaaaaaaaaaa"), 5 * HOUR, false);
    const logged: string[] = [];
    await sweepStaleBuilds(parent, REAL_IO, NOW, (m) => logged.push(m));
    expect(existsSync(notes)).toBe(true);
    expect(existsSync(unmarked)).toBe(true);
    expect(existsSync(join(unmarked, "sub", "a.txt"))).toBe(true);
    expect(logged).toHaveLength(1); // the unmarked one with a right name is logged
    expect(logged[0]).toContain(unmarked);
  });

  it("keeps a folder whose marker is a folder or a link", async () => {
    const dirMarker = make(buildFolderName("D", "aaaaaaaaaaaa"), 5 * HOUR, false);
    mkdirSync(join(dirMarker, BUILD_MARKER));
    await sweepStaleBuilds(parent, REAL_IO, NOW, () => {});
    expect(existsSync(dirMarker)).toBe(true);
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
