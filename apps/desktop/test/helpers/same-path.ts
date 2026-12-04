import { realpathSync } from "node:fs";

/**
 * Do `a` and `b` name the same place? Both go through `realpathSync.native` (a temp folder's
 * 8.3 short name on Windows, a symlinked /tmp or /var on macOS expand to the real one), and the
 * results are case-folded on Windows. Both paths must exist (it throws otherwise).
 */
export function samePath(a: string, b: string): boolean {
  const real = (p: string) => {
    const r = realpathSync.native(p);
    return process.platform === "win32" ? r.toLowerCase() : r;
  };
  return real(a) === real(b);
}
