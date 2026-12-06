/**
 * Clears what a crashed create left in a parent folder: hidden `.<name>.creating-<random>`
 * folders (`buildFolderName`) that are older than an hour and hold the create's marker file
 * (`BUILD_MARKER`); a folder with the right name and no marker is not Kinetic's and is only
 * logged. Run by each create, after its request checks. On Windows a
 * dot-prefixed folder is not hidden, so a leftover shows in Explorer; this sweep is the answer.
 * Everything goes through `FileIo`; a folder that can't be removed is logged and skipped, never
 * an error.
 */
import { join } from "node:path";
import type { FileIo } from "../atomic-file.js";
import { BUILD_MARKER, isBuildFolderName } from "./build-folder.js";

/** A build folder younger than this may belong to a create that is still running. */
export const STALE_AFTER_MS = 60 * 60 * 1000;

/**
 * Removes `dir` and everything in it (a link is removed, never followed), deepest first. A build
 * folder's marker goes last, once everything else is gone and just before the folder itself: a
 * folder that could not be removed (something busy, a create still copying into it) keeps its
 * marker (put back when the folder itself would not go), so the next sweep still knows it is ours
 * and removes it.
 */
export async function removeTree(dir: string, io: FileIo, top = true): Promise<void> {
  let marker = false;
  for (const name of await io.readdir(dir)) {
    if (top && name === BUILD_MARKER) {
      marker = true;
      continue;
    }
    const path = join(dir, name);
    const st = await io.lstat(path);
    if (st.isDirectory() && !st.isSymbolicLink()) await removeTree(path, io, false);
    else await io.rm(path);
  }
  if (marker) await io.rm(join(dir, BUILD_MARKER));
  try {
    await io.rmdir(dir);
  } catch (e) {
    // still there (a create is still writing into it, a file is busy): it stays marked as ours
    if (marker) await io.writeFile(join(dir, BUILD_MARKER), "").catch(() => {});
    throw e;
  }
}

/** Whether `dir` holds the create's marker as a regular file. */
async function hasMarker(dir: string, io: FileIo): Promise<boolean> {
  try {
    const st = await io.lstat(join(dir, BUILD_MARKER));
    return st.isFile() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}

export async function sweepStaleBuilds(
  parent: string,
  io: FileIo,
  now: number,
  log: (message: string) => void,
): Promise<void> {
  let names: string[];
  try {
    names = await io.readdir(parent);
  } catch {
    return; // no such folder yet, or not readable: the create reports its own problem
  }
  for (const name of names) {
    if (!isBuildFolderName(name)) continue;
    const path = join(parent, name);
    try {
      const st = await io.lstat(path);
      if (!st.isDirectory() || st.isSymbolicLink()) continue;
      if (now - (await io.stat(path)).mtimeMs < STALE_AFTER_MS) continue;
      if (!(await hasMarker(path, io))) {
        log(`Left the folder ${path} alone: it looks like a build folder but has no marker`);
        continue;
      }
      await removeTree(path, io);
    } catch (e) {
      log(`Could not remove the leftover folder ${path}: ${e instanceof Error ? e.message : e}`);
    }
  }
}
