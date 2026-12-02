// The language files for build.mjs, kept apart so a test can check the copy without a build.
import { copyFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

/**
 * Copies the `.json` language files from `from` (src/shared/strings/locales) into `to`
 * (dist/locales), after emptying `to`: a language removed from the source must not linger in
 * the build, or the app would keep offering it. Returns the names copied, sorted.
 */
export function copyLocales(from, to) {
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  const names = readdirSync(from, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".json"))
    .map((e) => e.name)
    .sort();
  for (const name of names) copyFileSync(join(from, name), join(to, name));
  return names;
}
