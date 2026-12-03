/**
 * `npm install` / `npm ci` point git at the repo's hooks (the `prepare` script). It used to be a
 * POSIX shell line (`>/dev/null`, `|| true`) that cmd.exe cannot run, so on Windows the hooks
 * were never installed and nothing said so (found by the Windows tooling CI job).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../..");
const SCRIPT = join(root, "scripts/install-hooks.mjs");
const scratch = mkdtempSync(join(tmpdir(), "kinetic-install-hooks-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

// a hook or a worktree may have set these; the throwaway repos must not see them
const env: NodeJS.ProcessEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: "1" };
for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"]) delete env[k];

const run = (cwd: string) =>
  spawnSync(process.execPath, [SCRIPT], { cwd, env, encoding: "utf8", shell: false });

describe("install-hooks (npm prepare)", () => {
  it("the prepare script runs it with node, so it works under cmd.exe too", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    expect(pkg.scripts.prepare).toBe("node scripts/install-hooks.mjs");
  });

  it("points core.hooksPath at .githooks in a git checkout", () => {
    const repo = join(scratch, "repo");
    execFileSync("git", ["init", "-q", repo], { env });
    const r = run(repo);
    expect(r.status).toBe(0);
    const path = execFileSync("git", ["config", "core.hooksPath"], { cwd: repo, env });
    expect(String(path).trim()).toBe(".githooks");
  });

  it("does nothing and succeeds outside a git checkout (an installed tarball)", () => {
    const plain = mkdtempSync(join(scratch, "plain-"));
    const r = run(plain);
    expect(r.status).toBe(0);
    expect(r.stderr).toBe("");
  });
});
