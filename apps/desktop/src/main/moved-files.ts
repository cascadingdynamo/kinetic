/**
 * Find File… (#62): where a project's other missing files are, once the user has found one.
 *
 * project.json may be somebody else's, so its paths get only as far as the file picked shows:
 * - The folders of that file's old path are compared with the ones it lies in now, from the right,
 *   as long as the names match. The folder above the last match stands for the same one of the old
 *   project; where none matches, the file's own folder stands for its old one.
 * - Another file may be only at the rest of its old path below that folder, and only if its old
 *   path lies in it. No folder is listed, no link followed, no archive or device looked at.
 * - That folder is never the user's home folder or one above it: a project that says it had
 *   "Downloads/a.png" and "Pictures/b.png" would reach the user's own pictures there.
 */
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { isDeviceName, nameKey } from "../shared/file-name.js";
import type { FileIo } from "./atomic-file.js";
import { isInside } from "./library.js";
import { readlinkOnce, traceLinks } from "./way-out.js";

/** The real place of each of `missing` (paths that keep the asset rule) that is there now, by path.
    `found`: the file the user picked, and the path its asset has in the project. */
export async function movedAlong(
  found: { file: string; path: string },
  missing: readonly string[],
  io: FileIo,
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const places = new Map<string, string>();
  let base = await io.realpath(dirname(resolve(found.file))).catch(() => null);
  if (base === null) return places;
  const home = nameKey(await io.realpath(homedir()).catch(() => homedir()));
  const tooFar = (at: string) => nameKey(at) === home || isInside(nameKey(at), home);

  const folders = found.path.split("/").slice(0, -1);
  for (let name = folders.at(-1); name !== undefined; name = folders.at(-1)) {
    const above = dirname(base);
    if (tooFar(above) || !(await isNamed(base, name, io))) break;
    folders.pop();
    base = above;
  }
  if (tooFar(base)) return places;

  const old = folders.map((name) => `${name}/`).join("");
  const links = { readlink: readlinkOnce((p) => io.readlink(p)) };
  for (const path of missing) {
    signal?.throwIfAborted();
    if (!path.startsWith(old)) continue;
    const rest = path.slice(old.length).split("/");
    // ":" names a hidden part of a file on Windows
    if (rest.some((name) => isDeviceName(name) || name.includes(":"))) continue;
    const at = join(base, ...rest);
    try {
      if ((await traceLinks(base, at, links)).path !== at) continue;
      const real = await io.realpath(at);
      if (nameKey(real) === nameKey(at)) places.set(path, real);
    } catch {
      // not there, or the disk can't tell: it stays missing
    }
  }
  return places;
}

/** Whether the folder `at` goes by `name` on its disk, which may tell no capitals or accents apart. */
async function isNamed(at: string, name: string, io: FileIo): Promise<boolean> {
  if (basename(at) === name) return true;
  if (nameKey(basename(at)) !== nameKey(name)) return false;
  return (await io.realpath(join(dirname(at), name)).catch(() => null)) === at;
}
