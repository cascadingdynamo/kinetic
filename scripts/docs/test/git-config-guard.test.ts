import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isolatedGitEnv, sh, tempRepo } from "./helpers.ts";

const HOOKS = join(__dirname, "../../../.githooks");
const GUARD = join(HOOKS, "git-config-guard.sh");
const OWNER = { name: "Repo Owner", email: "owner@example.invalid" };

const repos: string[] = [];
afterEach(() => {
  for (const r of repos.splice(0)) rmSync(r, { recursive: true, force: true });
});

/**
 * Runs the guard in a throwaway repo. `local` is the repo's own config, `global` the user's
 * global config (kinetic.expectedName / kinetic.expectedEmail opt in), `env` extra variables.
 */
function guard(o: {
  local?: Record<string, string>;
  global?: Record<string, string>;
  env?: Record<string, string>;
}) {
  const root = tempRepo({ "a.txt": "a" }, true);
  repos.push(root);
  for (const [k, v] of Object.entries(o.local ?? {})) sh(root, "config", k, v);
  const globalFile = join(root, "global.gitconfig");
  writeFileSync(globalFile, "");
  const env = { ...isolatedGitEnv(root), GIT_CONFIG_GLOBAL: globalFile, ...o.env };
  for (const [k, v] of Object.entries(o.global ?? {}))
    execFileSync("git", ["config", "--global", k, v], { cwd: root, env });
  const r = spawnSync("sh", [GUARD], { cwd: root, encoding: "utf8", env });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

const expectOwner = { "kinetic.expectedName": OWNER.name, "kinetic.expectedEmail": OWNER.email };
const asOwner = { "user.name": OWNER.name, "user.email": OWNER.email };

describe("git-config guard (pre-commit)", () => {
  it("lets any contributor commit when no expected identity is set (the default)", () => {
    const r = guard({ local: { "user.name": "Someone", "user.email": "s@example.invalid" } });
    expect(r.code).toBe(0);
    expect(r.out).toBe("");
  });
  it("refuses when core.bare is true, for everyone, and says how to fix it", () => {
    const r = guard({
      local: { "user.name": "t", "user.email": "t@x.invalid", "core.bare": "true" },
    });
    expect(r.code).not.toBe(0);
    expect(r.out).toMatch(/core\.bare/);
    expect(r.out).toContain("git config core.bare false");
  });
  it("with an expected identity in the global config: passes when the commit matches", () => {
    expect(guard({ local: asOwner, global: expectOwner }).code).toBe(0);
  });
  it("refuses a commit whose name or email differs from the expected one", () => {
    const name = guard({ local: { ...asOwner, "user.name": "junk" }, global: expectOwner });
    expect(name.code).not.toBe(0);
    expect(name.out).toMatch(/kinetic\.expectedName/);
    const email = guard({
      local: { ...asOwner, "user.email": "j@x.invalid" },
      global: expectOwner,
    });
    expect(email.code).not.toBe(0);
    expect(email.out).toMatch(/kinetic\.expectedEmail/);
  });
  it("checks the identity the commit really uses (GIT_AUTHOR_* / GIT_COMMITTER_* override config)", () => {
    const author = guard({ local: asOwner, global: expectOwner, env: { GIT_AUTHOR_NAME: "junk" } });
    expect(author.code).not.toBe(0);
    expect(author.out).toMatch(/author/);
    const committer = guard({
      local: asOwner,
      global: expectOwner,
      env: { GIT_COMMITTER_EMAIL: "j@x.invalid" },
    });
    expect(committer.code).not.toBe(0);
    expect(committer.out).toMatch(/committer/);
  });
  it("reads the expectation only from the global config, never the repo's shared one", () => {
    const r = guard({
      local: { "user.name": "Someone", "user.email": "s@example.invalid", ...expectOwner },
    });
    expect(r.code).toBe(0);
  });
  it("the repo tracks no owner identity", () => {
    expect(existsSync(join(HOOKS, "expected-identity"))).toBe(false);
    expect(readFileSync(GUARD, "utf8")).not.toMatch(/cascad/);
  });
  it("the pre-commit hook runs the guard before check:fast", () => {
    const hook = readFileSync(join(HOOKS, "pre-commit"), "utf8");
    const at = hook.indexOf("git-config-guard.sh");
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(hook.indexOf("exec npm run check:fast"));
    // a guard that fails must stop the hook
    expect(hook).toMatch(/git-config-guard\.sh"? \|\| exit 1/);
  });
  it("the guard script has no syntax errors", () => {
    expect(() => execFileSync("sh", ["-n", GUARD])).not.toThrow();
  });
  it("hook files are checked out with LF line ends on every OS", () => {
    // what git applies, not the file's wording (scripts/test/line-endings.test.ts covers the rest)
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"]) delete env[k];
    const files = [".githooks/pre-commit", ".githooks/git-config-guard.sh", "scripts/x.sh"];
    const out = execFileSync("git", ["check-attr", "eol", "--", ...files], {
      cwd: join(__dirname, "../../.."),
      env,
      encoding: "utf8",
    });
    expect(out.trim().split("\n")).toEqual(files.map((f) => `${f}: eol: lf`));
  });
});
