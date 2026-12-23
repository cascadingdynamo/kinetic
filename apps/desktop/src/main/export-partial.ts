/**
 * `<out>.partial`, the file an export writes before renaming it to `<out>`. A hard kill (SIGKILL,
 * Task Manager) can't be caught, so a later export to the same `<out>` removes the one left
 * behind; but only one an export marked as its own. Any other file of that name, a user's video
 * included, is never touched. Electron-free, so it is unit-testable.
 *
 * The mark is a line naming the export's process, `kinetic export in progress, pid N`. It is the
 * whole file until the first chunk, and stays at the end of the file after the video is
 * written (see `writeVideoChunk`) until `finish` cuts it off just before the rename, so until then
 * a killed or running export can be told apart from a user's file, and a running one
 * from a dead one.
 */
import { randomBytes } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { type FileHandle, link, lstat, open, readdir, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileNamed, type Sentence, say } from "@kinetic/engine";
import { FILE_NAME_MAX, fileNameFits } from "../shared/file-name.js";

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

/** What tells one file from another: id, size, modified and created times. */
type Identity = Pick<BigIntStats, "dev" | "ino" | "size" | "mtimeNs" | "birthtimeNs">;
const identityOf = (st: BigIntStats): Identity => ({
  dev: st.dev,
  ino: st.ino,
  size: st.size,
  mtimeNs: st.mtimeNs,
  birthtimeNs: st.birthtimeNs,
});
// bigint stats: exact 64-bit file ids on Windows too, and nanosecond times. The created time
// guards against a file id reused at once for a new file (ext4 does that).
const sameId = (a: Identity, b: Identity) =>
  a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs && a.size === b.size;
/** `sameId` for our own file while `finish` changes its length. */
const sameIdIgnoringSize = (a: Identity, b: Identity) =>
  a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs;
const sameFile = (a: Identity, b: Identity) => sameId(a, b) && a.mtimeNs === b.mtimeNs;
/**
 * What every rename keeps. On FAT and exFAT under Windows the file id comes from the directory
 * entry, so a rename changes it (and without statx the created time may be the change time):
 * there a file is recognized again by these plus what it holds.
 */
const samePlaceSizeTime = (a: Identity, b: Identity) =>
  a.dev === b.dev && a.size === b.size && a.mtimeNs === b.mtimeNs;

const stats = (path: string) => lstat(path, { bigint: true });
const exists = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  );
const codeOf = (e: unknown) => (e as NodeJS.ErrnoException).code ?? "";

/** `partialState`, plus which file was judged when it is "stale". */
async function inspect(
  partial: string,
  alive: (pid: number) => boolean,
  now: () => number,
): Promise<{ state: Exclude<PartialState, "stale"> } | { state: "stale"; judged: Identity }> {
  let st: BigIntStats;
  try {
    st = await stats(partial);
  } catch (e) {
    if (codeOf(e) === "ENOENT") return { state: "none" };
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

/** The pid in the mark of the file at `path`, or null when it has none or can't be read. */
async function pidOfFile(path: string): Promise<number | null> {
  try {
    const fh = await open(path, "r");
    try {
      return await markedPid(fh, Number((await fh.stat({ bigint: true })).size));
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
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
  /** Which rename errors mean "in use"; tests pass another platform. */
  platform?: NodeJS.Platform;
  /** Test seam: runs after a leftover is judged and before it is moved aside. */
  beforeTakeAside?: () => Promise<void>;
  /** Runs after the video is flushed, while the mark is still on: whether `<out>` is to be a new file, which
      then never replaces one made since (an error with code EEXIST), or may replace what is there
      (as without this), or is to be a new file under the first name that is free. What it throws
      stops the export. */
  beforeRename?: () => Promise<"new" | "replace" | Beside>;
  /** Test seams: the file calls used to move a file aside, put it back and delete it. */
  rename?: (from: string, to: string) => Promise<void>;
  link?: (existing: string, made: string) => Promise<void>;
  rm?: (path: string, o: { force: boolean }) => Promise<void>;
}
/** Gives a path to save the video at as a new file; asked again when that was taken meanwhile. */
export interface Beside {
  beside: () => Promise<string>;
}
type Fs = Required<Pick<ClaimOptions, "rename" | "link" | "rm">>;

/** `<out>.partial` claimed by this export. */
export interface ClaimedPartial {
  path: string;
  /** Open on our file; write the video through it (`writeVideoChunk`), never through the name. */
  handle: FileHandle;
  /** Check the bytes that will be published, excluding the mark, after beforeRename returns.
      Rename to `out` only if the name still holds our file. False when the file was touched after
      `sample` began: the video is saved all the same, but what `sample` read may not be it. */
  finish(
    out: string,
    signal?: AbortSignal,
    verify?: (length: number) => Promise<void>,
    /** Optional slow read while marked, before the last destination check. */
    sample?: (length: number) => Promise<void>,
  ): Promise<boolean>;
  /** Closes the file and removes it, only if the name still holds our file. Never throws. */
  discard(): Promise<void>;
}

/** The `.partial` names this process has claimed and not yet finished or discarded. */
const claimedHere = new Set<string>();

/** `<partial>.<pid>-<12 hex>.stale`, a file moved aside by the export with that pid. */
const asideName = (partial: string, pid = process.pid) =>
  `${partial}.${pid}-${randomBytes(6).toString("hex")}.stale`;
/** The largest process id any OS gives (Windows: 32 bits; Linux stops at 4194304). */
const LARGEST_PID = 4_294_967_295;
/** The most UTF-8 bytes an output name may take: the rest is for `.partial` and the aside's suffix. */
const OUT_NAME_MAX = FILE_NAME_MAX - asideName(".partial", LARGEST_PID).length;
const asidePid = (partial: string, name: string): number | null => {
  const base = basename(partial);
  if (!name.startsWith(`${base}.`)) return null;
  const m = /^(\d+)-[0-9a-f]{12}\.stale$/.exec(name.slice(base.length + 1));
  return m ? Number(m[1]) : null;
};

/** Deletes `path` if it can; a failed delete must not stop an export. */
async function dropFile(path: string, fs: Fs): Promise<void> {
  try {
    await fs.rm(path, { force: true });
  } catch {
    // best effort: a later export removes moved-aside files whose process is gone
  }
}

/** Removes files moved aside by exports whose process is gone (one killed while moving). */
async function dropOldAside(partial: string, alive: (pid: number) => boolean, fs: Fs) {
  let names: string[];
  try {
    names = await readdir(dirname(partial));
  } catch {
    return;
  }
  for (const name of names) {
    const pid = asidePid(partial, name);
    if (pid === null || pid === process.pid || alive(pid)) continue;
    const path = join(dirname(partial), name);
    if ((await stats(path).catch(() => null))?.isFile()) await dropFile(path, fs);
  }
}

/**
 * Removes the file at `partial` only if it is the one meant. Removing by name could delete a
 * file another export put there since the look (two exports judging one leftover at once, or a
 * user replacing ours), so the file is first renamed aside (atomic: whatever is at the name now
 * moves), then `isIt` decides: the one meant is deleted; anything else goes back, and false is
 * returned. True also when nothing is at the name. False, with the file left in place, when it
 * can't be moved because another process has it open (Windows).
 */
async function removeIfIt(
  partial: string,
  isIt: (aside: string) => Promise<boolean>,
  fs: Fs,
  platform: NodeJS.Platform,
): Promise<boolean> {
  const aside = asideName(partial);
  try {
    await fs.rename(partial, aside);
  } catch (e) {
    const code = codeOf(e);
    if (code === "ENOENT") return true;
    // on Windows a file another process has open can't be renamed; elsewhere these are real
    if (platform === "win32" && ["EBUSY", "EPERM", "EACCES"].includes(code)) return false;
    throw e;
  }
  if (await isIt(aside).catch(() => false)) {
    await dropFile(aside, fs);
    return true;
  }
  // someone else's file: put it back without replacing anything made at the name since
  try {
    await fs.link(aside, partial);
  } catch (e) {
    if (codeOf(e) !== "EEXIST") {
      // No hard links on this drive (FAT, exFAT): rename it back if the name is still free.
      // Node has no rename that refuses to replace (RENAME_NOREPLACE), so a file made at the
      // name between this check and the rename would be replaced; that window is microseconds.
      if (!(await exists(partial))) {
        await fs.rename(aside, partial).catch(() => {});
        return false;
      }
    }
    // A third export took the name meanwhile. The moved file's export can no longer save it:
    // its finish finds another file at the name and stops. So the moved file is dropped.
  }
  await dropFile(aside, fs);
  return false;
}

/**
 * Makes `<out>.partial` for a new export and returns it open: removes one a killed export left
 * (only the very file judged left over, see `removeIfIt`), then creates it afresh with an
 * exclusive create (never through a link, never over a file that appeared meanwhile, so of two
 * exports only one can win) holding this export's mark. The video is later written through the
 * returned handle (`writeVideoChunk`), never by opening the name again, and the file is renamed to
 * `<out>` or removed only through `finish` and `discard`, which check that the name still holds
 * our file. Throws a `cannot write` error, the CLI's wording for an export that can't start,
 * when the file is someone else's or another export to the same file is running.
 */
/** An export that can't write its file, in Kinetic's words: they start with `cannot write`.
    `taken`: only this name is in use, so another one works. */
export class CannotWriteError extends Error {
  constructor(
    readonly said: Sentence,
    readonly taken = false,
  ) {
    super(said);
  }
}

/** Whether an export can make `out`: the longest name it makes beside it, a moved-aside copy of the
    `.partial` (#257), must fit too. */
export const exportNameFits = (out: string): boolean =>
  fileNameFits(basename(asideName(`${out}.partial`, LARGEST_PID)));

export async function claimPartial(out: string, opts: ClaimOptions = {}): Promise<ClaimedPartial> {
  const partial = `${out}.partial`;
  if (!exportNameFits(out)) {
    throw new CannotWriteError(
      say`cannot write ${fileNamed(out)}: the name is too long. The export needs room for longer temporary names beside it, so the name may take at most ${OUT_NAME_MAX} bytes. Choose a shorter name.`,
    );
  }
  const alive = opts.alive ?? pidAlive;
  const platform = opts.platform ?? process.platform;
  const fs: Fs = {
    rename: opts.rename ?? rename,
    link: opts.link ?? link,
    rm: opts.rm ?? (async (p, o) => rm(p, o)),
  };
  const running = () =>
    new CannotWriteError(
      say`cannot write ${fileNamed(out)}: another export to this file is running. Wait for it to finish, or export to another file. If none is running, delete ${fileNamed(partial)}.`,
      true,
    );
  // its mark names this process, so the file alone can't tell it from a leftover. Reserved from
  // here on, so a second claim in this process that starts while this one runs is refused.
  if (claimedHere.has(partial)) throw running();
  claimedHere.add(partial);
  let handle: FileHandle;
  try {
    handle = await createPartial(out, partial, alive, platform, fs, opts, running);
  } catch (e) {
    claimedHere.delete(partial);
    throw e;
  }
  const claimed = ownFile(partial, handle, fs, platform, opts.beforeRename);
  try {
    await handle.write(markOf(process.pid), 0);
  } catch (e) {
    await claimed.discard();
    throw e;
  }
  return claimed;
}

/** Whether the file at `path` is a second name of the video at `saved`. */
async function isSecondName(path: string, saved: string): Promise<boolean> {
  const [a, b] = await Promise.all([path, saved].map((p) => stats(p).catch(() => null)));
  return !!a?.isFile() && a.nlink > 1n && !!b && sameId(identityOf(a), identityOf(b));
}

/**
 * Drops `<out>.partial` when it is a second name of the file at `<out>` (or `saved`): what a kill,
 * or a delete that failed, leaves of a new video (`publishNew`). The video stays. True when it was
 * one.
 */
export async function dropSecondName(
  out: string,
  /** The video's own name, when it was saved beside `out`. */
  saved = out,
  fs: Fs = { rename, link, rm },
  platform = process.platform,
): Promise<boolean> {
  const isVideo = (path: string) => isSecondName(path, saved);
  const partial = `${out}.partial`;
  return (await isVideo(partial)) && removeIfIt(partial, isVideo, fs, platform);
}

/** Whether a file moved aside is the leftover that was `judged`. */
const isLeftover =
  (judged: Identity, alive: (pid: number) => boolean, now: () => number) =>
  async (aside: string) => {
    const st = identityOf(await stats(aside));
    if (sameFile(st, judged)) return true;
    // a drive where the rename changed the id: judge what it holds again
    if (!samePlaceSizeTime(st, judged)) return false;
    return (await inspect(aside, alive, now)).state === "stale";
  };

/**
 * Removes what the export to `out` by the process `pid` left when it was killed: its `.partial`
 * with that process's mark, or the second name of the video it had saved (at `saved`). Nothing
 * else, and never one that a running export writes. True once nothing of that export is there: not
 * when it couldn't be removed, and a missing folder throws, as its drive may only be away.
 */
export async function removeLeftover(out: string, pid: number, saved = out): Promise<boolean> {
  const partial = `${out}.partial`;
  if (claimedHere.has(partial)) return false;
  if (await dropSecondName(out, saved)) return true;
  const found = await inspect(partial, pidAlive, Date.now);
  if (found.state === "none") return (await stat(dirname(partial))).isDirectory();
  if (found.state === "foreign") return !(await isSecondName(partial, saved));
  if ((await pidOfFile(partial)) !== pid) return true;
  if (found.state !== "stale") return false;
  const fs: Fs = { rename, link, rm };
  return removeIfIt(partial, isLeftover(found.judged, pidAlive, Date.now), fs, process.platform);
}

/** Removes a leftover at `partial` (only the very file judged) and creates ours exclusively. */
async function createPartial(
  out: string,
  partial: string,
  alive: (pid: number) => boolean,
  platform: NodeJS.Platform,
  fs: Fs,
  opts: ClaimOptions,
  running: () => Error,
): Promise<FileHandle> {
  await dropOldAside(partial, alive, fs);
  await dropSecondName(out, out, fs, platform);
  const now = opts.now ?? Date.now;
  const found = await inspect(partial, alive, now);
  if (found.state === "foreign") {
    throw new CannotWriteError(
      say`cannot write ${fileNamed(out)}: ${fileNamed(partial)} already exists and isn't from an export. Move or rename it, then export again.`,
      true,
    );
  }
  if (found.state === "running") throw running();
  if (found.state === "stale") {
    await opts.beforeTakeAside?.();
    if (!(await removeIfIt(partial, isLeftover(found.judged, alive, now), fs, platform)))
      throw running();
  }
  try {
    // read too: finish checks the mark before cutting it off
    return await open(partial, "wx+");
  } catch (e) {
    // another export made its file since: it is running
    if (codeOf(e) === "EEXIST") throw running();
    throw e;
  }
}

/** `finish` and `discard` for our claimed file. */
function ownFile(
  partial: string,
  handle: FileHandle,
  fs: Fs,
  platform: NodeJS.Platform,
  beforeRename: ClaimOptions["beforeRename"],
): ClaimedPartial {
  let open_ = true;
  /** Our file's identity when it was closed; while open, the handle's is read fresh. */
  let closedAs: Identity | null = null;
  let done = false;
  const close = async () => {
    if (!open_) return;
    open_ = false;
    closedAs = await handle
      .stat({ bigint: true })
      .then(identityOf)
      .catch(() => null);
    await handle.close().catch(() => {});
  };
  const ours = async (): Promise<Identity | null> =>
    open_ ? identityOf(await handle.stat({ bigint: true })) : closedAs;
  /** Whether `path` is our file. The modified time is left out: Windows may set it on close. */
  const isOurs = async (path: string, mine: Identity) => {
    const st = identityOf(await stats(path));
    if (sameId(st, mine)) return true;
    // a drive where a rename changes the id: our file ends with our own mark
    return st.dev === mine.dev && st.size === mine.size && (await pidOfFile(path)) === process.pid;
  };
  /** Gives our file the name `out`, only if nothing has it. */
  const publishNew = async (out: string, mine: Identity) => {
    const at = async (path: string) => {
      const st = await stats(path).catch((e) => {
        if (codeOf(e) === "ENOENT") return null;
        throw e;
      });
      return st && { ours: sameIdIgnoringSize(identityOf(st), mine) };
    };
    try {
      await fs.link(partial, out);
    } catch (e) {
      const there = await at(out);
      if (!there?.ours && (there || codeOf(e) === "EEXIST"))
        throw Object.assign(
          new CannotWriteError(
            say`cannot write ${fileNamed(out)}: a file of that name was made since`,
          ),
          { code: "EEXIST" },
        );
      // shortcut: no hard links on this drive (FAT, exFAT), and Node has no rename that refuses to
      // replace: a file made at the name between this look and the rename is replaced
      if (!there) return fs.rename(partial, out);
    }
    // the video is saved: should its second name stay, the next export to it removes that
    const isSecond = async (aside: string) => (await at(aside))?.ours === true;
    await removeIfIt(partial, isSecond, fs, platform).catch(() => {});
  };
  const publishBeside = async ({ beside }: Beside, free: string, mine: Identity) => {
    for (let to = free; ; to = await beside()) {
      try {
        return await publishNew(to, mine);
      } catch (e) {
        if (codeOf(e) !== "EEXIST") throw e;
      }
    }
  };
  return {
    path: partial,
    handle,
    async finish(out, signal, verify, sample) {
      // Flush the large write with the recovery mark on, before checking the destination.
      signal?.throwIfAborted();
      await handle.sync();
      signal?.throwIfAborted();
      const tail = Buffer.from(`\n${markOf(process.pid)}`);
      const sampled = sample && (await handle.stat({ bigint: true }));
      if (sample && sampled) {
        await sample(Number(sampled.size) - tail.length);
        signal?.throwIfAborted();
      }
      const as = await beforeRename?.();
      // looked for while the mark is on, so that a kill meanwhile leaves a file we know
      const free = typeof as === "object" ? await as.beside() : undefined;
      signal?.throwIfAborted();
      const mine = identityOf(await handle.stat({ bigint: true }));
      const checkName = async (size: bigint) => {
        const there = await stats(partial).catch(() => null);
        if (there && sameId(identityOf(there), { ...mine, size })) return there;
        throw new CannotWriteError(
          say`cannot write ${fileNamed(out)}: ${fileNamed(partial)} was removed or replaced by another file during the export, so the video was not saved. Export again.`,
        );
      };
      const length = Number(mine.size) - tail.length;
      await verify?.(length);
      const marked = await checkName(mine.size);
      const untouched =
        !sampled || (sameFile(sampled, marked) && sampled.ctimeNs === marked.ctimeNs);
      // The mark comes off only now, so until here our file is recognisable by what it holds
      // (needed on FAT and exFAT, where moving it aside changes its id). The file stays open
      // through the rename (Node opens files so that Windows allows it), so if the rename fails
      // (on Windows, <out> open in a player) the mark goes back and `discard` still knows it.
      if (length <= 0 || (await markedPid(handle, Number(mine.size))) !== process.pid) {
        throw new CannotWriteError(
          say`cannot write ${fileNamed(out)}: the video was not written to ${fileNamed(partial)}`,
        );
      }
      signal?.throwIfAborted();
      try {
        await handle.truncate(length);
        await handle.sync();
        await checkName(BigInt(length));
        signal?.throwIfAborted();
        if (typeof as === "object" && free !== undefined) await publishBeside(as, free, mine);
        else if (as === "new") await publishNew(out, mine);
        else await fs.rename(partial, out);
      } catch (e) {
        // only while the name still holds our file: a rename that reported failure but happened
        // (a network drive) would otherwise get the mark appended to the published video
        const still = await stats(partial).catch(() => null);
        // nor one that has its name by now and whose second name this is
        if (still?.nlink === 1n && sameIdIgnoringSize(identityOf(still), mine)) {
          await writeAll(handle, length, tail).catch(() => {});
        }
        throw e;
      }
      done = true;
      await close();
      claimedHere.delete(partial);
      return untouched;
    },
    async discard() {
      if (done) return;
      done = true;
      try {
        // Windows: closed first, as a file open here may refuse the rename. Its file ids carry a
        // reuse count, so a new file never gets ours. Elsewhere it stays open while compared, so
        // its id can't be given to another file (ext4 reuses ids at once).
        if (platform === "win32") await close();
        const mine = await ours().catch(() => null);
        if (mine) {
          await removeIfIt(partial, (aside) => isOurs(aside, mine), fs, platform).catch(() => {});
        }
      } finally {
        await close();
        claimedHere.delete(partial);
      }
    },
  };
}

/** A short write can succeed. Continue at the first missing byte, or fail if the drive stopped. */
async function writeAll(handle: FileHandle, position: number, bytes: Uint8Array): Promise<void> {
  for (let i = 0; i < bytes.length; ) {
    const { bytesWritten } = await handle.write(bytes, i, bytes.length - i, position + i);
    if (!bytesWritten) throw Object.assign(new Error("short write"), { code: "EIO" });
    i += bytesWritten;
  }
}

/** Extend the file with the recovery mark first, then write over the previous mark. The muxer
    may return to patch the header. Such writes must never move the mark back into the video. */
export async function writeVideoChunk(
  handle: FileHandle,
  position: number,
  bytes: Uint8Array,
  written: number,
): Promise<number> {
  const end = position + bytes.length;
  if (end > written) await writeAll(handle, end, Buffer.from(`\n${markOf(process.pid)}`));
  await writeAll(handle, position, bytes);
  return Math.max(end, written);
}
