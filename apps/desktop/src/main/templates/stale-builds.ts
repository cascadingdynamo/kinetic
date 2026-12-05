/**
 * Clears what a crashed create left in a parent folder: hidden `.<name>.creating-<random>`
 * folders (`buildFolderName`) that are older than an hour. Run before each create. On Windows a
 * dot-prefixed folder is not hidden, so a leftover shows in Explorer; this sweep is the answer.
 * Everything goes through `FileIo`; a folder that can't be removed is logged and skipped, never
 * an error.
 */
import { join } from "node:path";
import type { FileIo } from "../atomic-file.js";
import { isBuildFolderName } from "./create-project.js";

/** A build folder younger than this may belong to a create that is still running. */
export const STALE_AFTER_MS = 60 * 60 * 1000;

/** Removes `dir` and everything in it (a link is removed, never followed), deepest first. */
async function removeTree(dir: string, io: FileIo): Promise<void> {
  for (const name of await io.readdir(dir)) {
    const path = join(dir, name);
    const st = await io.lstat(path);
    if (st.isDirectory() && !st.isSymbolicLink()) await removeTree(path, io);
    else await io.rm(path);
  }
  await io.rmdir(dir);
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
      await removeTree(path, io);
    } catch (e) {
      log(`Could not remove the leftover folder ${path}: ${e instanceof Error ? e.message : e}`);
    }
  }
}
