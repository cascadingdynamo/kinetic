// npm's `prepare` step: points git at the repo's hooks (.githooks). Plain node, not a shell
// line: npm runs scripts with cmd.exe on Windows, where `>/dev/null` and `|| true` fail, and the
// hooks were silently never installed there. Outside a git checkout it does nothing. Never fails
// an install.
import { spawnSync } from "node:child_process";

const git = (...args) => spawnSync("git", args, { stdio: ["ignore", "pipe", "pipe"] });
const inside = git("rev-parse", "--git-dir");
if (inside.status === 0) {
  const set = git("config", "core.hooksPath", ".githooks");
  if (set.status !== 0) {
    console.error(`could not install the git hooks: ${String(set.stderr).trim() || set.error}`);
  }
}
