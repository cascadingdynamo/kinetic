import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { onTestFinished } from "vitest";

export function tempRepo(files: Record<string, string>, git = false): string {
  const root = mkdtempSync(join(tmpdir(), "docs-test-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  if (git) {
    sh(root, "init", "--template=", "-q", "-b", "main");
    commit(root, files, "init");
  } else writeFiles(root, files);
  return root;
}

export function writeFiles(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
}

/** Environment for throwaway-repo git calls: no inherited GIT_* (hooks export GIT_DIR), no user config. */
export function isolatedGitEnv(home: string = tmpdir()): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith("GIT_")) delete env[k];
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_CONFIG_GLOBAL = "/dev/null";
  env.HOME = home;
  return env;
}

export function sh(root: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", env: isolatedGitEnv(root) });
}

export function commit(root: string, files: Record<string, string>, message: string): void {
  writeFiles(root, files);
  sh(root, "add", "-A");
  const user = ["-c", "user.email=t@example.invalid", "-c", "user.name=t"];
  sh(root, ...user, "-c", "commit.gpgsign=false", "commit", "-q", "-m", message);
}

export const DOC_MAP = JSON.stringify({
  areas: [
    { name: "engine", code: ["packages/engine/src/**"], docs: ["CLAUDE.md", "docs/guide/*.md"] },
    { name: "tooling", code: ["package.json"], docs: ["README.md"] },
  ],
});
