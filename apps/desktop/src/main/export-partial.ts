/**
 * `<out>.partial`, the file an export writes before renaming it to `<out>`. A hard kill (SIGKILL,
 * Task Manager) can't be caught, so a later export to the same `<out>` removes the one left
 * behind; but only one an export marked as its own. Any other file of that name, a user's video
 * included, is never touched. Electron-free, so it is unit-testable.
 *
 * The mark is a line naming the export's process, `kinetic export in progress, pid N`. It is the
 * whole file while the export renders, and stays at the end of the file while the video is
 * written (see `writeVideo`), so at every moment a killed or running export can be told apart
 * from a user's file, and a running one from a dead one.
 */
import { type FileHandle, lstat, open, rm } from "node:fs/promises";

/** The mark's text before the pid. */
export const PARTIAL_TAG = "kinetic export in progress, pid ";
const markOf = (pid: number) => `${PARTIAL_TAG}${pid}\n`;
const MARK = new RegExp(`(?:^|\\n)${PARTIAL_TAG}(\\d+)\\n$`);
/** Longest possible mark, with its leading newline. */
const MARK_MAX = 1 + PARTIAL_TAG.length + 20 + 1;

/** True when `pid` is a running process (signal 0 checks without sending anything). */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * How old an empty `.partial` must be before it counts as left over. An export creates the file
 * and writes its mark a moment later, so another export to the same file started at the same
 * instant can find it empty; removing it then lets the two exports rename each other's files
 * (issue #90). A fresh empty one is treated as another export running. Seconds, not
 * milliseconds, because some drives keep coarse times (FAT and exFAT USB sticks: 2 s and 10 ms)
 * and a network drive's clock can differ a little from ours.
 */
export const EMPTY_PARTIAL_GRACE_MS = 10_000;

export type PartialState = "none" | "stale" | "running" | "foreign";

/** The pid in the mark of the file open as `fh` (`size` bytes), or null when it has none. */
async function markedPid(fh: FileHandle, size: number): Promise<number | null> {
  const len = Math.min(size, MARK_MAX);
  // only the end: a half-written video can be gigabytes
  const { bytesRead, buffer } = await fh.read(Buffer.alloc(len), 0, len, size - len);
  const tail = buffer.subarray(0, bytesRead).toString("latin1");
  const m = MARK.exec(tail);
  if (!m) return null;
  // the mark alone is the whole file, or it follows the video after a newline
  if (m.index === 0 && tail[0] !== "\n" && size !== tail.length) return null;
  return Number(m[1]);
}

/**
 * What is at `partial` now. Ours is a plain file (not a link, one name only) that ends with our
 * mark: "running" while that process runs (another export to the same file), else "stale". An
 * empty plain file is "stale" too once older than `EMPTY_PARTIAL_GRACE_MS` (older versions left
 * one; it holds no data), and "running" before that (an export about to write its mark).
 * Anything else, an unmarked video included, is "foreign".
 */
export async function partialState(
  partial: string,
  alive: (pid: number) => boolean = pidAlive,
  now: () => number = Date.now,
): Promise<PartialState> {
  let st: Awaited<ReturnType<typeof lstat>>;
  try {
    st = await lstat(partial);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "none";
    throw e;
  }
  if (!st.isFile() || st.nlink !== 1) return "foreign";
  // an older Kinetic left an empty one; it holds nothing a user could lose. A fresh one is an
  // export that has not written its mark yet; a time in the future (clock skew) is fresh too.
  if (st.size === 0) return now() - st.mtimeMs > EMPTY_PARTIAL_GRACE_MS ? "stale" : "running";
  const fh = await open(partial, "r");
  let pid: number | null;
  try {
    pid = await markedPid(fh, st.size);
  } finally {
    await fh.close();
  }
  if (pid === null) return "foreign";
  return pid !== process.pid && alive(pid) ? "running" : "stale";
}

/**
 * Makes `<out>.partial` for a new export and returns it open: removes one a killed export left,
 * then creates it afresh (never through a link, never over a file that appeared meanwhile)
 * holding this export's mark. The video is later written through this same handle
 * (`writeVideo`), never by opening the name again. Throws a `cannot write` error, the CLI's
 * wording for an export that can't start, when the file is someone else's or another export to
 * the same file is running.
 */
export async function claimPartial(
  out: string,
  alive: (pid: number) => boolean = pidAlive,
  now: () => number = Date.now,
): Promise<{ path: string; handle: FileHandle }> {
  const partial = `${out}.partial`;
  const state = await partialState(partial, alive, now);
  if (state === "foreign") {
    throw new Error(
      `cannot write ${out}: ${partial} already exists and isn't from an export. Move or rename it, then export again.`,
    );
  }
  if (state === "running") {
    throw new Error(
      `cannot write ${out}: another export to this file is running. Wait for it to finish, or export to another file. If none is running, delete ${partial}.`,
    );
  }
  if (state === "stale") await rm(partial, { force: true });
  const handle = await open(partial, "wx");
  try {
    await handle.write(markOf(process.pid), 0);
  } catch (e) {
    await handle.close();
    await rm(partial, { force: true });
    throw e;
  }
  return { path: partial, handle };
}

/**
 * Writes the finished video into the claimed file, keeping it marked as ours until the video is
 * complete: the mark goes after where the video will end, then the video over the start (which
 * replaces the first mark), then the file is cut to the video's length. A kill at any step leaves
 * a file that ends with the mark. Does not close the handle.
 */
export async function writeVideo(handle: FileHandle, video: Uint8Array): Promise<void> {
  await handle.write(`\n${markOf(process.pid)}`, video.length);
  await handle.write(video, 0, video.length, 0);
  await handle.truncate(video.length);
  await handle.sync();
}
