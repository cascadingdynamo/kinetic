import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  apiSurface,
  apiVersion,
  assertReleaseBump,
  compareSemver,
  fileAtTag,
  INDEX_PATH,
  lastReleaseTag,
  releaseCheck,
} from "../contract/api-surface.js";

const base = `export const KINETIC_API_VERSION = "0.1.0";
export interface ApiThing {
  id: string;
  run: () => void;
}
`;

describe("api surface", () => {
  it("apiSurface ignores comments and formatting", () => {
    const other = `/** doc */
export const KINETIC_API_VERSION = "0.1.0"; // note
export interface ApiThing { id: string;
  run: () => void;
}
`;
    const commas = `export const KINETIC_API_VERSION = "0.1.0";
export type T = {
  a: string,
  b: number,
};
`;
    const commas2 = `export const KINETIC_API_VERSION = "0.1.0";
export type T = { a: string, b: number };
`;
    expect(apiSurface(other)).toBe(apiSurface(base));
    expect(apiSurface(commas)).toBe(apiSurface(commas2));
  });

  it("apiSurface sees a renamed member, a new member and a changed type", () => {
    const s = apiSurface(base);
    expect(apiSurface(base.replace("run:", "go:"))).not.toBe(s);
    expect(apiSurface(base.replace("run:", "extra: number;\n  run:"))).not.toBe(s);
    expect(apiSurface(base.replace("id: string", "id: number"))).not.toBe(s);
  });

  it("apiSurface does not include the version value", () => {
    const next = base.replace("0.1.0", "0.2.0");
    expect(apiSurface(next)).toBe(apiSurface(base));
    expect(apiVersion(base)).toBe("0.1.0");
    expect(apiVersion(next)).toBe("0.2.0");
    expect(() => apiVersion("export type A = 1;")).toThrow();
  });

  it("compareSemver compares numerically", () => {
    expect(compareSemver("0.10.0", "0.9.0")).toBe(1);
    expect(compareSemver("0.1.0", "0.1.0")).toBe(0);
    expect(compareSemver("0.1.0", "0.2.0")).toBe(-1);
    expect(compareSemver("1.0.0", "0.99.99")).toBe(1);
  });

  it("with no release tag reachable the check fails and says to fetch tags", () => {
    const dir = mkdtempSync(join(tmpdir(), "api-surface-"));
    try {
      const git = (...a: string[]) => spawnSync("git", a, { cwd: dir, encoding: "utf8" });
      git("init");
      writeFileSync(join(dir, "f.txt"), "x");
      git("add", ".");
      git(
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "-m",
        "init",
      );
      expect(lastReleaseTag(dir)).toBeNull();
      expect(() => releaseCheck(dir)).toThrow(/fetch-depth: 0/);
      expect(() => releaseCheck(dir)).toThrow(/git fetch --tags/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("release bump check in a temp repo", () => {
  function repo(): { dir: string; git: (...a: string[]) => void; write: (src: string) => void } {
    const dir = mkdtempSync(join(tmpdir(), "api-release-"));
    const git = (...a: string[]) => {
      const r = spawnSync(
        "git",
        ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a],
        { cwd: dir, encoding: "utf8" },
      );
      if (r.status !== 0) throw new Error(r.stderr);
    };
    const write = (src: string) => {
      const f = join(dir, INDEX_PATH);
      mkdirSync(join(f, ".."), { recursive: true });
      writeFileSync(f, src);
    };
    git("init");
    return { dir, git, write };
  }
  const v = (ver: string, extra = "") =>
    `export const KINETIC_API_VERSION = "${ver}";\nexport interface A { id: string;${extra} }\n`;

  it("fails when the surface changed without a version bump", () => {
    const { dir, git, write } = repo();
    try {
      write(v("0.1.0"));
      git("add", ".");
      git("commit", "-m", "x");
      git("tag", "v0.1.0");
      write(v("0.1.0", " extra: number;"));
      expect(() => assertReleaseBump(dir)).toThrow(/bump KINETIC_API_VERSION above 0\.1\.0/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("passes when the surface changed with a bump, and when nothing changed", () => {
    const { dir, git, write } = repo();
    try {
      write(v("0.1.0"));
      git("add", ".");
      git("commit", "-m", "x");
      git("tag", "v0.1.0");
      expect(assertReleaseBump(dir)).toEqual({});
      write(v("0.2.0", " extra: number;"));
      expect(assertReleaseBump(dir)).toEqual({});
      write(v("0.0.9"));
      expect(() => assertReleaseBump(dir)).toThrow(/went down/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("skips only when the file is genuinely absent at the tag; a git error fails loudly", () => {
    const { dir, git, write } = repo();
    try {
      write("x");
      git("add", ".");
      git("commit", "-m", "x");
      git("tag", "v0.1.0");
      expect(fileAtTag(dir, "v0.1.0", "nope/missing.ts")).toBeNull();
      expect(() => fileAtTag(dir, "v9.9.9", INDEX_PATH)).toThrow(/ls-tree failed/);
      expect(() => fileAtTag(join(dir, "no-such-dir"), "v0.1.0", INDEX_PATH)).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
