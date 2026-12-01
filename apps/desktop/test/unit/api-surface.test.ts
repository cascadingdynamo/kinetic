import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  apiSurface,
  apiVersion,
  compareSemver,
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
