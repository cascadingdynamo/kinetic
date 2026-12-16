/**
 * The `.kinetic` folder Kinetic keeps its own files in: a project's (local prefs, snapshots, the
 * write lock) and the user data folder's (its write lock). Never shared, and never written through
 * a link.
 */
import { lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { type FileIo, ioOf } from "./atomic-file.js";

export const LOCAL_DIR = ".kinetic";
export const LOCAL_FILE = "prefs.json";

/** What is at `path` without following a link: "missing", "dir", "file" or "link". */
export async function kindOf(
  io: Partial<FileIo>,
  path: string,
): Promise<"missing" | "dir" | "file" | "link"> {
  try {
    const s = await ioOf(io).lstat(path);
    if (s.isSymbolicLink()) return "link";
    return s.isDirectory() ? "dir" : "file";
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw e;
  }
}

/** `kindOf`, synchronously (for `flushSync`). */
function kindOfSync(path: string): "missing" | "dir" | "file" | "link" {
  try {
    const s = lstatSync(path);
    if (s.isSymbolicLink()) return "link";
    return s.isDirectory() ? "dir" : "file";
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw e;
  }
}

/** `ensureLocalFolder`, synchronously (for `flushSync`): false when `.kinetic` or its file is a link
    or a file in the way, or a step fails (nothing more to do while the session ends). */
export function ensureFolderSync(folder: string): boolean {
  try {
    const kind = kindOfSync(folder);
    if (kind === "link" || kind === "file") return false;
    if (kind === "missing") mkdirSync(folder);
    if (kindOfSync(folder) !== "dir") return false;
    if (kindOfSync(join(folder, LOCAL_FILE)) === "link") return false;
    try {
      writeFileSync(join(folder, ".gitignore"), "*\n", { flag: "wx" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    return true;
  } catch {
    return false;
  }
}

/** What is in the way of a folder Kinetic writes in (`.kinetic`, `.kinetic/snapshots`): its
    message names it ("`.kinetic` is a link"). */
export class NotAFolderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotAFolderError";
  }
}

/**
 * Makes `folder` (a plain folder, one level) if needed: rejects with `NotAFolderError` when a link or a
 * file is in its place, so nothing is ever written through a link a shared project brings. One
 * made meanwhile (another window) is fine.
 */
export async function ensurePlainFolder(io: Partial<FileIo>, folder: string): Promise<void> {
  const kind = await kindOf(io, folder);
  if (kind === "link" || kind === "file")
    throw new NotAFolderError(`${basename(folder)} is a ${kind}, not a folder`);
  if (kind === "dir") return;
  try {
    await ioOf(io).mkdir(folder, false);
  } catch (e) {
    // made meanwhile (another window, another instance): look at what is there now
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
  const now = await kindOf(io, folder);
  if (now !== "dir") throw new NotAFolderError(`${basename(folder)} is a ${now}, not a folder`);
}

/**
 * Makes `<project>/.kinetic` (`folder`) and its `.gitignore` (`*`: never shared, whatever the
 * project's own ignore file says) if needed; rejects with `NotAFolderError` when a link or a file is
 * in its place. Shared by the project-local prefs and the snapshots (`snapshots.ts`).
 */
export async function ensureLocalFolder(io: Partial<FileIo>, folder: string): Promise<void> {
  await ensurePlainFolder(io, folder);
  try {
    await ioOf(io).writeNew(join(folder, ".gitignore"), "*\n");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
}
