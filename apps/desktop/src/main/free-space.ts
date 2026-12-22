/**
 * How much room a drive has, for whatever writes a large file: exports and the update download.
 * Electron-free.
 */
import { statfs } from "node:fs/promises";

/** Free space such a write leaves, so that projects and settings can still be saved. */
export const RESERVE = 500e6;

/** The bytes free for this user on the drive of `folder`; undefined when the system doesn't say
    (an error, or a drive that gives no size or no sensible number), which is never a reason to stop.
    shortcut: macOS leaves out space it would free by itself; ask it for that if a Mac with room
    is refused. */
export async function freeBytes(folder: string): Promise<number | undefined> {
  const disk = await statfs(folder).catch(() => undefined);
  if (!disk?.blocks || !disk.bsize) return undefined;
  const free = disk.bavail * disk.bsize;
  return Number.isFinite(free) && free >= 0 ? free : undefined;
}

/** Whether a file error says that the drive, or the user's share of it, is full. */
export const isFull = (error: unknown): boolean =>
  ["ENOSPC", "EDQUOT"].includes((error as NodeJS.ErrnoException | undefined)?.code ?? "");
