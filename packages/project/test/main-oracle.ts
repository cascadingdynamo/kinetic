/**
 * This package as main had it before the undo-order work (`ORACLE_COMMIT`), for tests that compare
 * an undo with main's own (operations, `undoReach`, `clashesWith`): taken from git into `dist`
 * (which no check reads) and imported, so it is main's code byte for byte, never a copy that can
 * drift. To compare with a later main, set `ORACLE_COMMIT` to that commit. Null when this clone
 * lacks the commit (a shallow one).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pid } from "node:process";
import { pathToFileURL } from "node:url";

export const ORACLE_COMMIT = "fd7405e403f32672c5e0ada2245831234de896fd";

type Project = typeof import("../src/index.js");

export async function mainProject(): Promise<Project | null> {
  const git = (args: string[]) =>
    execFileSync("git", args, { cwd: import.meta.dirname, maxBuffer: 1 << 28 });
  let root: string;
  try {
    root = git(["rev-parse", "--show-toplevel"]).toString().trim();
    git(["cat-file", "-e", `${ORACLE_COMMIT}^{commit}`]);
  } catch {
    return null;
  }
  const dir = join(root, "packages/project/dist/main-oracle", ORACLE_COMMIT);
  if (!existsSync(dir)) {
    // another test run may extract it at the same time: each into its own folder, then renamed
    const tmp = `${dir}.${pid}.${Date.now()}`;
    mkdirSync(tmp, { recursive: true });
    const tar = git(["-C", root, "archive", ORACLE_COMMIT, "packages/project/src"]);
    // cwd, not -C: Windows GNU tar reads "D:\..." as a remote host; -f - reads stdin on any tar
    execFileSync("tar", ["-xf", "-"], { input: tar, cwd: tmp });
    try {
      renameSync(tmp, dir);
    } catch {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  return (await import(pathToFileURL(join(dir, "packages/project/src/index.ts")).href)) as Project;
}
