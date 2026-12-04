import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A new temp folder, by its real path (`realpathSync.native`): on Windows the temp folder can be
 * an 8.3 short name (`RUNNER~1`), and the app's writes realpath their target, so once a file
 * exists its paths come back long. A test io stub that matches paths against `join(dir, …)`
 * needs `dir` in the same form, or it misses every write after the first. (On macOS it expands
 * the /var symlink the same way.)
 */
export function realTempDir(prefix: string): string {
  return realpathSync.native(mkdtempSync(join(tmpdir(), prefix)));
}
