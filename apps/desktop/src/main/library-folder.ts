/**
 * "Show Safe Zones Folder": opens the user's safe-zone library folder in the file manager, making
 * it first if it is missing. This is the only place the library code writes anything, and all it
 * writes is that one empty folder (and its missing parents) at the fixed path main chose
 * (`safeZonesDir(userData)`); the page passes no path. It never writes, moves or removes a file.
 * Reading stays in `library.ts`, which writes nothing.
 */
import * as fsp from "node:fs/promises";
import { dirname } from "node:path";
import type { FolderFailure } from "../shared/bridge.js";

export type { FolderFailure };

const code = (e: unknown) => (e as NodeJS.ErrnoException | undefined)?.code;

/** Opens a folder in the file manager; resolves to "" or to a failure message (`shell.openPath`). */
export type OpenFolder = (dir: string) => Promise<string>;

const RETRY = "Move the file that is in the way, then try again.";

/** The nearest part of `dir`'s path that exists, and what it is (or null when none does). */
async function nearest(dir: string): Promise<{ path: string; link: boolean; dir: boolean } | null> {
  for (let p = dir; ; p = dirname(p)) {
    const st = await fsp.lstat(p).catch(() => null);
    if (st) {
      const target = st.isSymbolicLink() ? await fsp.stat(p).catch(() => null) : st;
      return { path: p, link: st.isSymbolicLink(), dir: target?.isDirectory() ?? false };
    }
    if (dirname(p) === p) return null;
  }
}

/** Why making `dir` failed, in plain words, from what is actually on disk. */
async function whyNot(dir: string, e: unknown): Promise<FolderFailure> {
  const c = code(e);
  if (c === "EACCES" || c === "EPERM")
    return {
      reason: "Kinetic isn't allowed to make it (permission denied).",
      fix: `Allow writing to ${dirname(dir)}, then try again.`,
      step: { key: "allowWriting", folder: dirname(dir) },
    };
  const at = await nearest(dir);
  if (at && !at.dir) {
    if (at.link)
      return {
        reason: `It's a link to a folder that doesn't exist: ${at.path}`,
        fix: "Remove the link or make the folder it points to, then try again.",
        step: { key: "removeLink" },
      };
    const step = { key: "moveFile" } as const;
    if (at.path === dir) return { reason: `A file is in its place: ${dir}`, fix: RETRY, step };
    return { reason: `Its parent folder is a file: ${at.path}`, fix: RETRY, step };
  }
  return {
    reason: `It couldn't be made (${c ? `error ${c}` : "unknown error"}).`,
    fix: `Make the folder yourself, then try again: ${dir}`,
    step: { key: "makeIt", folder: dir },
  };
}

/**
 * Makes `dir` if it is missing, then opens it with `reveal`. Resolves to null when it opened, or
 * to the failure in plain words: "Couldn't show the safe zones folder: <reason> <fix>".
 */
export async function showSafeZonesFolder(
  dir: string,
  reveal: OpenFolder,
): Promise<FolderFailure | null> {
  try {
    await fsp.mkdir(dir, { recursive: true });
    const st = await fsp.stat(dir);
    if (!st.isDirectory()) throw Object.assign(new Error("not a folder"), { code: "ENOTDIR" });
  } catch (e) {
    return whyNot(dir, e);
  }
  const failure = await reveal(dir);
  if (failure)
    return {
      reason: `The file manager didn't start (${failure}).`,
      fix: `Open the folder yourself: ${dir}`,
      step: { key: "openIt", folder: dir },
    };
  return null;
}
