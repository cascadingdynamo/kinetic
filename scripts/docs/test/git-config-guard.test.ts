import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isolatedGitEnv, sh, tempRepo } from "./helpers.ts";

const HOOKS = join(__dirname, "../../../.githooks");
const GUARD = join(HOOKS, "git-config-guard.sh");

/** The expected identity, read from the one file that holds it. */
function expected(): { name: string; email: string } {
  const text = readFileSync(join(HOOKS, "expected-identity"), "utf8");
  const get = (k: string) => new RegExp(`^${k}=(.+)$`, "m").exec(text)?.[1] ?? "";
  return { name: get("name"), email: get("email") };
}

const repos: string[] = [];
afterEach(() => {
  for (const r of repos.splice(0)) rmSync(r, { recursive: true, force: true });
});

/** A throwaway repo with the given identity; returns the guard's exit code and output. */
function guard(config: Record<string, string>) {
  const root = tempRepo({ "a.txt": "a" }, true);
  repos.push(root);
  for (const [k, v] of Object.entries(config)) sh(root, "config", k, v);
  const r = spawnSync("sh", [GUARD], { cwd: root, encoding: "utf8", env: isolatedGitEnv(root) });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

describe("git-config guard (pre-commit)", () => {
  it("lets a commit through with the expected identity and a non-bare repo", () => {
    const id = expected();
    expect(id.name).not.toBe("");
    expect(id.email).toContain("@");
    expect(guard({ "user.name": id.name, "user.email": id.email }).code).toBe(0);
  });
  it("refuses when core.bare is true, and says how to fix it", () => {
    const id = expected();
    const r = guard({ "user.name": id.name, "user.email": id.email, "core.bare": "true" });
    expect(r.code).not.toBe(0);
    expect(r.out).toMatch(/core\.bare/);
    expect(r.out).toContain("git config core.bare false");
  });
  it("refuses a wrong user.name or user.email, and says how to fix it", () => {
    const id = expected();
    const name = guard({ "user.name": "t", "user.email": id.email });
    expect(name.code).not.toBe(0);
    expect(name.out).toContain(`git config user.name "${id.name}"`);
    const email = guard({ "user.name": id.name, "user.email": "t@example.invalid" });
    expect(email.code).not.toBe(0);
    expect(email.out).toContain(`git config user.email "${id.email}"`);
  });
  it("the pre-commit hook runs the guard before check:fast", () => {
    const hook = readFileSync(join(HOOKS, "pre-commit"), "utf8");
    const at = hook.indexOf("git-config-guard.sh");
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(hook.indexOf("exec npm run check:fast"));
    // a guard that fails must stop the hook
    expect(hook).toMatch(/git-config-guard\.sh"? \|\| exit 1/);
  });
  it("the guard script is executable by sh and has no syntax errors", () => {
    expect(() => execFileSync("sh", ["-n", GUARD])).not.toThrow();
  });
});
