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
import { randomBytes } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { type FileHandle, link, lstat, open, rename, rm } from "node:fs/promises";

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

/** What tells one file from another, kept by a rename: id, size, modified and created times. */
type Identity = Pick<BigIntStats, "dev" | "ino" | "size" | "mtimeNs" | "birthtimeNs">;
const identityOf = (st: BigIntStats): Identity => ({
  dev: st.dev,
  ino: st.ino,
  size: st.size,
  mtimeNs: st.mtimeNs,
  birthtimeNs: st.birthtimeNs,
});
// bigint stats: exact 64-bit file ids on Windows too, and nanosecond times. The times guard
// against a file id reused at once for a new file (ext4 does that).
const sameFile = (a: Identity, b: Identity) =>
  a.dev === b.dev &&
  a.ino === b.ino &&
  a.size === b.size &&
  a.mtimeNs === b.mtimeNs &&
  a.birthtimeNs === b.birthtimeNs;

/** `partialState`, plus which file was judged when it is "stale". */
async function inspect(
  partial: string,
  alive: (pid: number) => boolean,
  now: () => number,
): Promise<{ state: Exclude<PartialState, "stale"> } | { state: "stale"; judged: Identity }> {
  let st: BigIntStats;
  try {
    st = await lstat(partial, { bigint: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { state: "none" };
    throw e;
  }
  if (!st.isFile() || st.nlink !== 1n) return { state: "foreign" };
  // an older Kinetic left an empty one; it holds nothing a user could lose. A fresh one is an
  // export that has not written its mark yet; a time in the future (clock skew) is fresh too.
  if (st.size === 0n) {
    return now() - Number(st.mtimeMs) > EMPTY_PARTIAL_GRACE_MS
      ? { state: "stale", judged: identityOf(st) }
      : { state: "running" };
  }
  const fh = await open(partial, "r");
  let pid: number | null;
  let read: BigIntStats;
  try {
    read = await fh.stat({ bigint: true });
    pid = await markedPid(fh, Number(read.size));
  } finally {
    await fh.close();
  }
  // the file was swapped between the look and the read: something is writing it
  if (!sameFile(identityOf(st), identityOf(read))) return { state: "running" };
  if (pid === null) return { state: "foreign" };
  return pid !== process.pid && alive(pid)
    ? { state: "running" }
    : { state: "stale", judged: identityOf(read) };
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
  return (await inspect(partial, alive, now)).state;
}

export interface ClaimOptions {
  /** Whether a pid is running; tests pass a fake. */
  alive?: (pid: number) => boolean;
  /** Milliseconds since the epoch; tests pass a fake. */
  now?: () => number;
  /** Test seam: runs after a leftover is judged and before it is moved aside. */
  beforeTakeAside?: () => Promise<void>;
  /** Test seam: the rename used to move a leftover aside. */
  rename?: (from: string, to: string) => Promise<void>;
}

/** Errors a rename gives on Windows when another process has the file open. */
const IN_USE = new Set(["EBUSY", "EPERM", "EACCES"]);

/**
 * Removes the leftover at `partial` only if it is still the file judged left over. Another export
 * may have judged the same leftover, removed it and made its own file meanwhile; removing by name
 * would delete that one. So the file is first renamed aside (atomic: whatever is at the name now
 * moves), then compared with the judged one: the same is deleted; another export's is linked
 * back, and false is returned (treat as running). Also false when the file can't be moved
 * (on Windows, another process has it open).
 */
async function removeLeftover(
  partial: string,
  judged: Identity,
  move: (from: string, to: string) => Promise<void>,
): Promise<boolean> {
  const aside = `${partial}.${process.pid}-${randomBytes(6).toString("hex")}.stale`;
  try {
    await move(partial, aside);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? "";
    if (code === "ENOENT") return true; // already gone: the exclusive create decides who wins
    if (IN_USE.has(code)) return false;
    throw e;
  }
  if (sameFile(identityOf(await lstat(aside, { bigint: true })), judged)) {
    await rm(aside, { force: true });
    return true;
  }
  // another export's file: put it back without replacing anything made since
  try {
    await link(aside, partial);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") {
      // no hard links on this drive (FAT): rename back unless the name is taken again
      const taken = await lstat(partial).then(
        () => true,
        () => false,
      );
      if (!taken) {
        await rename(aside, partial);
        return false;
      }
    }
    // the name was taken again: that export's rename to <out> fails anyway, so drop its file
  }
  await rm(aside, { force: true });
  return false;
}

/**
 * Makes `<out>.partial` for a new export and returns it open: removes one a killed export left
 * (only the very file judged left over, see `removeLeftover`), then creates it afresh with an
 * exclusive create (never through a link, never over a file that appeared meanwhile, so of two
 * exports only one can win) holding this export's mark. The video is later written through this
 * same handle (`writeVideo`), never by opening the name again. Throws a `cannot write` error,
 * the CLI's wording for an export that can't start, when the file is someone else's or another
 * export to the same file is running.
 */
export async function claimPartial(
  out: string,
  opts: ClaimOptions = {},
): Promise<{ path: string; handle: FileHandle }> {
  const partial = `${out}.partial`;
  const running = () =>
    new Error(
      `cannot write ${out}: another export to this file is running. Wait for it to finish, or export to another file. If none is running, delete ${partial}.`,
    );
  const found = await inspect(partial, opts.alive ?? pidAlive, opts.now ?? Date.now);
  if (found.state === "foreign") {
    throw new Error(
      `cannot write ${out}: ${partial} already exists and isn't from an export. Move or rename it, then export again.`,
    );
  }
  if (found.state === "running") throw running();
  if (found.state === "stale") {
    await opts.beforeTakeAside?.();
    if (!(await removeLeftover(partial, found.judged, opts.rename ?? rename))) throw running();
  }
  let handle: FileHandle;
  try {
    handle = await open(partial, "wx");
  } catch (e) {
    // another export made its file since: it is running
    if ((e as NodeJS.ErrnoException).code === "EEXIST") throw running();
    throw e;
  }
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
