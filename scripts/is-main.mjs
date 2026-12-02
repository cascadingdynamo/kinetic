// Whether a module is the script node was started with (`node scripts/x.mjs`), not an import.
// Shared by every repo script with a "run as main" block.
//
// Node gives the module its real path (links resolved) in import.meta.url but leaves
// process.argv[1] as typed. Comparing them as given fails when any folder on the typed path is a
// link (or, on Windows, when a drive letter or folder differs in case), and the script then does
// nothing and exits 0. So both sides compare as real paths, without case on Windows.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * True when `metaUrl` (the caller's import.meta.url) is the file `argv1` names. `argv1`,
 * `platform` and `realpath` default to this process's; tests replace them.
 */
export function isMain(
  metaUrl,
  { argv1 = process.argv[1], platform = process.platform, realpath = realpathSync } = {},
) {
  if (!argv1) return false;
  let self;
  let started;
  try {
    self = realpath(fileURLToPath(metaUrl));
    started = realpath(argv1);
  } catch {
    return false;
  }
  const fold = (p) => (platform === "win32" ? p.toLowerCase() : p);
  return fold(self) === fold(started);
}
