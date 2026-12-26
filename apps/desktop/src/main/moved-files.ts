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
 * - For a file picked in the project it is never one above the project, whose neighbours are the
 *   user's own; and nothing on another disk is taken.
 */
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { isDeviceName, nameKey } from "../shared/file-name.js";
import type { FileIo } from "./atomic-file.js";
import { readlinkOnce, traceLinks } from "./way-out.js";

/** A Mac's disk by its second name, under which every folder of the user's has a second path. */
const MAC_DISK = "/System/Volumes/Data";

/** The real place of each of `missing` (paths that keep the asset rule) that is there now, by path.
    `found`: the file the user picked, and the path its asset has in the project. `project`: the
    project folder's real path. */
export async function movedAlong(
  found: { file: string; path: string },
  missing: readonly string[],
  project: string,
  io: FileIo,
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const places = new Map<string, string>();
  if (missing.length === 0) return places;
  const realOf = (at: string) => io.realpath(at).catch(() => at);
  const diskOf = async (at: string) => (await io.stamp(at).catch(() => null))?.dev;
  /** What folders are known by: their paths, and their ids where the disk gives one. */
  const marksOf = async (folders: string[]) => {
    const marks = folders.map(async (at) => {
      const stamp = await io.stamp(at).catch(() => null);
      return stamp?.ino ? [nameKey(at), `${stamp.dev} ${stamp.ino}`] : [nameKey(at)];
    });
    return new Set((await Promise.all(marks)).flat());
  };
  const isOneOf = async (folders: string[], those: Set<string>) =>
    [...(await marksOf(folders))].some((mark) => those.has(mark));

  const given = dirname(resolve(found.file));
  const around = await Promise.all(upFrom(given).map(realOf));
  let base = around[0] ?? given;
  const disk = await diskOf(base);
  if (disk === undefined) return places;
  const root = await marksOf([project]);
  // picked in the project, but a link there leads out of it
  const pickedInside = await isOneOf(around, root);
  if (pickedInside && !(await isOneOf(upFrom(base), root))) return places;
  const far = await marksOf([...upFrom(await realOf(homedir())), MAC_DISK]);

  const folders = found.path.split("/").slice(0, -1);
  for (let name = folders.at(-1); name !== undefined; name = folders.at(-1)) {
    const above = dirname(base);
    const [atRoot, tooFar, next] = await Promise.all([
      isOneOf([base], root),
      isOneOf([above], far),
      diskOf(above),
    ]);
    if (atRoot || tooFar || next !== disk || !(await isNamed(base, name, io))) break;
    folders.pop();
    base = above;
  }
  if (await isOneOf([base], far)) return places;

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
      if (nameKey(real) !== nameKey(at) || (await diskOf(dirname(real))) !== disk) continue;
      places.set(path, real);
    } catch {
      // not there, or the disk can't tell: it stays missing
    }
  }
  return places;
}

/** The folder `at` and every one above it. */
function upFrom(at: string): string[] {
  const above = dirname(at);
  return above === at ? [at] : [at, ...upFrom(above)];
}

/** Whether the folder `at` goes by `name` on its disk, which may tell no capitals or accents apart. */
async function isNamed(at: string, name: string, io: FileIo): Promise<boolean> {
  if (basename(at) === name) return true;
  if (nameKey(basename(at)) !== nameKey(name)) return false;
  return (await io.realpath(join(dirname(at), name)).catch(() => null)) === at;
}
