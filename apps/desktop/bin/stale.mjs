// Is the built app (dist/main.cjs) missing or older than the sources it is built from?
// Shared by `kinetic.mjs` (the CLI) and `launch-dev.mjs` (the menu launcher).
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

function newest(path) {
  if (!existsSync(path)) return 0;
  const s = statSync(path);
  if (!s.isDirectory()) return s.mtimeMs;
  let max = 0;
  for (const name of readdirSync(path)) max = Math.max(max, newest(join(path, name)));
  return max;
}

/** @param {string} desktopDir the apps/desktop folder */
export function isStale(desktopDir) {
  const repo = join(desktopDir, "..", "..");
  const main = join(desktopDir, "dist", "main.cjs");
  if (!existsSync(main)) return true;
  const built = statSync(main).mtimeMs;
  const sources = [
    join(desktopDir, "src"),
    join(desktopDir, "build.mjs"),
    join(repo, "packages", "engine", "src"),
    join(repo, "packages", "project", "src"),
  ];
  return sources.some((s) => newest(s) > built);
}
