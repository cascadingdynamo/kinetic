import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sh, tempRepo } from "./helpers.ts";

const GIT_VARS = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"];

describe("git environment isolation", () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const k of GIT_VARS) saved[k] = process.env[k];
  });
  afterEach(() => {
    for (const k of GIT_VARS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it("test repos never touch a repo named by an inherited GIT_DIR", () => {
    const decoy = tempRepo({ "a.txt": "a" }, true);
    const gitDir = join(decoy, ".git");
    const read = (...a: string[]) =>
      execFileSync("git", ["--git-dir", gitDir, ...a], { encoding: "utf8", env: cleanEnv() });
    const configBefore = readFileSync(join(gitDir, "config"), "utf8");
    const logBefore = read("log", "--all", "--oneline");

    process.env.GIT_DIR = gitDir;
    process.env.GIT_WORK_TREE = decoy;
    try {
      tempRepo({ "b.txt": "b" }, true);
    } finally {
      for (const k of GIT_VARS) delete process.env[k];
    }

    expect(readFileSync(join(gitDir, "config"), "utf8")).toBe(configBefore);
    expect(read("log", "--all", "--oneline")).toBe(logBefore);
    expect(sh(decoy, "config", "core.bare").trim()).toBe("false");
  });

  it("pre-commit hook unsets git location variables before running npm", () => {
    const hook = readFileSync(join(__dirname, "../../../.githooks/pre-commit"), "utf8");
    const unsetAt = hook.indexOf("unset GIT_DIR");
    expect(unsetAt).toBeGreaterThan(-1);
    expect(unsetAt).toBeLessThan(hook.indexOf("exec npm run"));
    expect(hook.indexOf("symbolic-ref")).toBeLessThan(unsetAt);
    for (const v of ["GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY"]) {
      expect(hook).toContain(v);
    }
  });
});

function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith("GIT_")) delete env[k];
  return env;
}
