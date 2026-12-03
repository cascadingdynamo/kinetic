// Is the built app (dist/main.cjs) missing, older than the sources it is built from, or built in
// another mode (a package build left by `npm run package`)?
// Shared by `kinetic.mjs` (the CLI) and `launch-dev.mjs` (the menu launcher); build.mjs writes the stamp.
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildMode } from "../build-defines.mjs";

/** dist/build-mode.json: the mode (build-defines.mjs, buildMode) of the last complete build. */
const STAMP = "build-mode.json";

function newest(path) {
  if (!existsSync(path)) return 0;
  const s = statSync(path);
  if (!s.isDirectory()) return s.mtimeMs;
  let max = 0;
  for (const name of readdirSync(path)) max = Math.max(max, newest(join(path, name)));
  return max;
}

const modeText = (env) => JSON.stringify(buildMode(env));

function stampedMode(desktopDir) {
  try {
    return readFileSync(join(desktopDir, "dist", STAMP), "utf8").trim();
  } catch {
    return undefined;
  }
}

/** Removes the stamp: build.mjs does it first, so a build cut off half way reads as stale. */
export function clearBuildStamp(desktopDir) {
  rmSync(join(desktopDir, "dist", STAMP), { force: true });
}

/** Records the mode a build made with `env` has; build.mjs calls it once every bundle is built. */
export function writeBuildStamp(desktopDir, env = process.env) {
  writeFileSync(join(desktopDir, "dist", STAMP), `${modeText(env)}\n`);
}

/** Is there a complete build in dist made in the mode a build with `env` would have? */
export function builtInMode(desktopDir, env = process.env) {
  return (
    existsSync(join(desktopDir, "dist", "main.cjs")) && stampedMode(desktopDir) === modeText(env)
  );
}

/**
 * @param {string} desktopDir the apps/desktop folder
 * @param {Record<string, string | undefined>} env the environment a build would run with now
 */
export function isStale(desktopDir, env = process.env) {
  const repo = join(desktopDir, "..", "..");
  const main = join(desktopDir, "dist", "main.cjs");
  if (!existsSync(main)) return true;
  // A package build (React's production build) is stale for a dev run, and the other way round.
  if (stampedMode(desktopDir) !== modeText(env)) return true;
  const built = statSync(main).mtimeMs;
  const sources = [
    join(desktopDir, "src"),
    join(desktopDir, "build.mjs"),
    join(desktopDir, "build-defines.mjs"),
    join(desktopDir, "build-locales.mjs"),
    join(repo, "packages", "engine", "src"),
    join(repo, "packages", "project", "src"),
  ];
  return sources.some((s) => newest(s) > built);
}
