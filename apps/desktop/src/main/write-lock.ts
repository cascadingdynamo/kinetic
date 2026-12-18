/**
 * The project's write lock between Kinetic processes (Task 22 review): `<project>/.kinetic/write.lock`.
 *
 * Every write of project.json (the app's and `kinetic apply`'s: both go through
 * `applyProjectBatch`) reads the file, makes the change and renames a new file over it. Within one
 * process `whileNoWrite` keeps those one at a time; between two processes nothing did, so one
 * rename could silently replace the other's change. Each write now holds this lock from its read
 * through its rename.
 *
 * The lock is a directory made exclusively. Its sole file, `<token>.json`, holds
 * `{ pid, token }` and, on Linux, `boot` (the kernel's boot id) and `ticks` (the process's start,
 * in raw clock ticks since that boot, from `/proc`): a random token, so only its owner removes
 * it, and the facts that tell a reused pid apart without a clock. It is a lease: its holder
 * touches the file (its mtime) every `HEARTBEAT_MS` while it holds it.
 *
 * A lock is stale, and removed, when:
 * - its process is gone, or it is this process's own but not held (a crash, and the pid came back);
 * - (Linux) it is from another boot, or the process with its pid started at other ticks (reused);
 * - without proof of a matching process start (Windows included, where pids come back soon),
 *   it has not been touched for `LEASE_MS`, or not since before the system started (`os.uptime`).
 * The last rule reads wall-clock times, which jump (an NTP step, a clock set by hand), so it also
 * needs the lock to have stayed exactly as it was (bytes and mtime) for `CONFIRM_MS` of this
 * process's monotonic clock while it watched: a live holder touches it within that, after any
 * jump. The wait itself runs on the monotonic clock too. A lock that is empty or unreadable is one
 * being written this instant: stale once older than `EMPTY_LOCK_GRACE_MS` and unchanged as above.
 * Otherwise the write waits, checking every `POLL_MS`, for at most `WAIT_MS`, then is refused:
 * another Kinetic is writing. An abort (`signal`: Ctrl+C in `kinetic apply`) ends the wait,
 * writing nothing.
 *
 * The settings files have the same lock (`KeyedFile`, #104): a project's `.kinetic/prefs.json` the
 * project's own, settings.json and machine.json one in the user data folder's `.kinetic`. A save
 * as the session ends can't wait on the event loop: `withWriteLockSync`.
 *
 * This process's own writes of one folder queue up before they take the lock, in the order asked:
 * polling for it, one could lose to the others for seconds. Those that follow each other for
 * `TURN_MS` pause once, so that another process, which polls, gets a turn.
 *
 * The lock is between the processes of one computer: two computers writing one project in a
 * shared network folder are not kept apart (pids, boots and clocks are each computer's own).
 *
 * A release or stale takeover unlinks only its token's file, then removes the empty directory.
 * A delayed unlink cannot delete a successor's file, and rmdir cannot remove a populated lock.
 * A legacy file has no owner-specific path. Wait for a live one. A stale legacy file must
 * be moved aside by the user because another old client might reclaim it before unlink.
 *
 * A file or link in place of `.kinetic` cannot hold a lock. Other setup failures refuse the
 * write: another process may be able to take the lock even if this one cannot.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { utimes } from "node:fs/promises";
import { uptime as osUptime } from "node:os";
import { join, resolve } from "node:path";
import { type Sentence, say } from "@kinetic/engine";
import { type FileIo, ioOf, readStoreFile, unlinkWithRetry } from "./atomic-file.js";
import { FileSizeChanged } from "./bounded-file.js";
import { pidAlive } from "./export-partial.js";
import { ensureFolderSync, ensureLocalFolder, kindOf, LOCAL_DIR } from "./local-folder.js";

export const WRITE_LOCK = "write.lock";
/** How long a write waits in all, including this process's folder queue. */
export const WAIT_MS = 10_000;
/** How long a synchronous write waits: Windows gives a session's end only so long. */
export const SYNC_WAIT_MS = 300;
/** How often a waiting write looks again. */
export const POLL_MS = 25;
/** Windows only: how long the lock may be denied before that counts as no permission. A folder that
    is being removed is denied until it is gone, so the lock just released can be too. */
export const DENIED_MS = 2_000;
/** How long this process's writes may follow each other before another process gets a turn. */
export const TURN_MS = 1_000;
/** How old an empty or unreadable lock must be before it counts as left over (as an export's
    `.partial`: seconds, for coarse file times). */
export const EMPTY_LOCK_GRACE_MS = 10_000;
/** How often a holder touches its lock. */
export const HEARTBEAT_MS = 2_000;
/** A lock not touched for this long is left over, whatever its pid. */
export const LEASE_MS = 2 * WAIT_MS;
/** How long a lock must stay exactly as it was, on the monotonic clock, before a wall-clock rule
    may call it left over: more than two heartbeats, for file times as coarse as 2 s (FAT). */
export const CONFIRM_MS = 5_000;

interface LockBody {
  pid: number;
  token: string;
  /** Linux: the boot the lock was taken in (`/proc/sys/kernel/random/boot_id`). */
  boot?: string;
  /** Linux: when its process started, in clock ticks since that boot (`/proc/<pid>/stat`). */
  ticks?: number;
}

export interface WriteLockSeam {
  io?: Partial<FileIo>;
  alive?: (pid: number) => boolean;
  /** When a process started, raw clock ticks since boot, when known (Linux); else undefined. */
  startOf?: (pid: number) => number | undefined;
  /** This boot's id, when known (Linux); else undefined. */
  bootId?: () => string | undefined;
  /** Seconds since the system started (`os.uptime`). */
  uptime?: () => number;
  /** Wall-clock time (ms), as file times are. */
  now?: () => number;
  /** A clock that never jumps (ms); `now` when a test gives only that. */
  monotonic?: () => number;
  pid?: number;
  waitMs?: number;
  pollMs?: number;
  leaseMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Sets a file's times (ms): the heartbeat. */
  touch?: (path: string, ms: number) => Promise<void>;
  /** Runs `fn` every `ms` until the returned stop is called (the heartbeat's timer). `fn` gives
      the beat's own promise (it never rejects), so a test awaits a beat instead of guessing. */
  every?: (ms: number, fn: () => Promise<void>) => () => void;
  /** Ends the wait (Ctrl+C): rejects with the signal's reason, having run nothing. */
  signal?: AbortSignal;
}

/** Another write held up this one through the whole wait. */
export class WriteLocked extends Error {
  /** The message as Kinetic's sentence. */
  readonly sentence: Sentence;
  constructor(
    readonly holder: number | null,
    readonly legacy = false,
  ) {
    const sentence = legacy
      ? say`An older Kinetic left a write lock. Stop other writes and move .kinetic/write.lock aside before retrying.`
      : holder === null
        ? say`another Kinetic is writing this project`
        : say`another Kinetic (process ${holder}) is writing this project`;
    super(sentence);
    this.sentence = sentence;
  }
}

/** Failure of the lock setup itself, distinct from errors thrown by the protected write. */
export class WriteLockFailed extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

/** Tokens of the locks this process holds now (a lock with our pid and no token here is stale). */
const held = new Set<string>();
/** Locks this process is making, holds or is removing: one with no token in it is its own. */
const ours = new Set<string>();
interface WriteQueue {
  /** The first writer has the turn. A stuck writer must not retain cancelled ones behind it. */
  writers: Set<() => void>;
  ended: number; // End of the last turn.
  since: number; // Start of the run of writes without a gap for another process to poll.
  pause?: ReturnType<typeof setTimeout>;
}
const queues = new Map<string, WriteQueue>();
/** Set inside a write, and in what it starts: a write there must not queue behind it. */
const inWrite = new AsyncLocalStorage<true>();

/** On Linux, when process `pid` started, in raw clock ticks since boot (else undefined). */
function linuxStartOf(pid: number): number | undefined {
  if (process.platform !== "linux") return undefined;
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const ticks = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]);
    return Number.isSafeInteger(ticks) ? ticks : undefined;
  } catch {
    return undefined;
  }
}

/** On Linux, this boot's id (else undefined). */
function linuxBootId(): string | undefined {
  if (process.platform !== "linux") return undefined;
  try {
    return readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim() || undefined;
  } catch {
    return undefined;
  }
}

function bodyOf(bytes: Buffer): LockBody | null {
  try {
    const v = JSON.parse(bytes.toString("utf8")) as Partial<LockBody>;
    if (typeof v.pid === "number" && typeof v.token === "string") return v as LockBody;
  } catch {
    // half-written: below
  }
  return null;
}

const aborted = (signal: AbortSignal): unknown =>
  signal.reason ?? new DOMException("The wait was stopped", "AbortError");

const firstWriter = (queue: WriteQueue) => queue.writers.values().next().value;

function giveTurn(queue: WriteQueue) {
  const first = firstWriter(queue);
  if (!first) return;
  const now = performance.now();
  if (now - queue.ended > POLL_MS) queue.since = now;
  else if (now - queue.since >= TURN_MS) {
    // The pause belongs to the folder. Its first writer may have stopped waiting by the end.
    queue.pause = setTimeout(() => {
      delete queue.pause;
      queue.since = performance.now();
      firstWriter(queue)?.();
    }, 2 * POLL_MS);
    return;
  }
  first();
}

/**
 * Runs `fn` holding `<projectDir>/.kinetic/write.lock`. The wait begins at the call and covers
 * this process's earlier writes of the folder and the lock on disk. A timeout rejects with
 * `WriteLocked` without running `fn`. Once started, the write has no time limit.
 */
export async function withWriteLock<T>(
  projectDir: string,
  fn: () => Promise<T>,
  o: WriteLockSeam = {},
): Promise<T> {
  const monotonic = o.monotonic ?? o.now ?? (() => performance.now());
  const waitMs = o.waitMs ?? WAIT_MS;
  const deadline = monotonic() + waitMs;
  const { signal } = o;
  // Both a successful claim and the no-folder fallback await I/O just before the write.
  const enter = () => {
    if (signal?.aborted) throw aborted(signal);
    if (waitMs > 0 && monotonic() >= deadline) throw new WriteLocked(null);
    return fn();
  };
  const run = () => takeLock(projectDir, enter, o, monotonic, deadline);
  if (inWrite.getStore()) return run();
  if (signal?.aborted) throw aborted(signal);
  const key = resolve(projectDir);
  const queue: WriteQueue = queues.get(key) ?? { writers: new Set(), ended: 0, since: 0 };
  queues.set(key, queue);
  const turn = Promise.withResolvers<void>();
  const first = queue.writers.size === 0;
  queue.writers.add(turn.resolve);
  try {
    if (first) giveTurn(queue);
    if (!first || queue.pause) {
      if (waitMs <= 0) throw new WriteLocked(null);
      const stop = () => turn.reject(signal && aborted(signal));
      const timer = setTimeout(() => turn.reject(new WriteLocked(null)), waitMs);
      signal?.addEventListener("abort", stop);
      try {
        await turn.promise;
        if (monotonic() >= deadline) throw new WriteLocked(null);
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stop);
      }
    }
    return await inWrite.run(true, run);
  } finally {
    const head = firstWriter(queue) === turn.resolve;
    queue.writers.delete(turn.resolve);
    if (head && !queue.pause) {
      queue.ended = performance.now();
      giveTurn(queue);
    } else if (!queue.writers.size) {
      clearTimeout(queue.pause);
      delete queue.pause;
    }
  }
}

async function takeLock<T>(
  projectDir: string,
  fn: () => Promise<T>,
  o: WriteLockSeam,
  monotonic: () => number,
  deadline: number,
): Promise<T> {
  const io = ioOf(o.io);
  const alive = o.alive ?? pidAlive;
  const startOf = o.startOf ?? linuxStartOf;
  const now = o.now ?? Date.now;
  const uptime = o.uptime ?? osUptime;
  const pid = o.pid ?? process.pid;
  const leaseMs = o.leaseMs ?? LEASE_MS;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const touch = o.touch ?? ((p: string, ms: number) => utimes(p, ms / 1000, ms / 1000));
  const every =
    o.every ??
    ((ms: number, fn: () => Promise<void>) => {
      const t = setInterval(() => void fn(), ms);
      t.unref();
      return () => clearInterval(t);
    });
  const signal = o.signal;
  if (signal?.aborted) throw aborted(signal);
  const folder = join(projectDir, LOCAL_DIR);
  const path = join(folder, WRITE_LOCK);
  const setupFailed = async (error: unknown) => {
    // A failed .gitignore write does not prove the lock is absent. Do not open a
    // second writer when we cannot tell whether another Kinetic owns the project.
    const unknown = () => {
      throw new WriteLocked(null);
    };
    const kind = await kindOf(io, folder).catch(unknown);
    if (kind === "dir" && (await kindOf(io, path).catch(unknown)) !== "missing")
      throw new WriteLocked(null);
    if (kind === "link" || kind === "file") return fn();
    throw new WriteLockFailed(error);
  };
  try {
    await ensureLocalFolder(io, folder);
  } catch (e) {
    return setupFailed(e);
  }
  const boot = (o.bootId ?? linuxBootId)();
  const ticks = startOf(pid);
  const plainDirectory = async () => {
    const [local, lock] = await Promise.allSettled([io.lstat(folder), io.lstat(path)]);
    if (local.status === "rejected") throw local.reason;
    if (!local.value.isDirectory()) return false;
    if (lock.status === "rejected") throw lock.reason;
    return lock.value.isDirectory();
  };

  /** The lock as last seen (bytes and mtime) and since when, on the monotonic clock. */
  let seen: { key: string; since: number } | undefined;
  /** Whether the lock has stayed exactly as it is for `CONFIRM_MS` while this write watched. */
  const unchanged = (bytes: Buffer, mtime: number): boolean => {
    const key = `${mtime}:${bytes.toString("hex")}`;
    if (seen?.key !== key) seen = { key, since: monotonic() };
    return monotonic() - seen.since >= CONFIRM_MS;
  };

  /** Whether the lock read as `bytes` is left over. */
  const stale = async (file: string, bytes: Buffer): Promise<boolean> => {
    const mtime = (await io.stat(file)).mtimeMs;
    const age = now() - mtime;
    const b = bodyOf(bytes);
    if (b === null) return age > EMPTY_LOCK_GRACE_MS && unchanged(bytes, mtime);
    if (b.pid === pid) return !held.has(b.token);
    if (!alive(b.pid)) return true;
    if (b.boot !== undefined && boot !== undefined) {
      if (b.boot !== boot) return true;
      const start = b.ticks === undefined ? undefined : startOf(b.pid);
      if (start !== undefined) return start !== b.ticks; // a match proves the holder is still alive
    }
    // not touched for the lease, or not since the system started
    const untouched = age > leaseMs || mtime < now() - uptime() * 1000 - 1000;
    return untouched && unchanged(bytes, mtime);
  };

  /** Removes a lock: its token's file `name`, then the folder. Windows can deny either for an
      instant, and still lists a file that is going away; an empty lock left behind would hold up
      every write until it counts as left over. Another token in it is never waited for. */
  const remove = async (name: string) => {
    let tries = 0;
    await unlinkWithRetry(io, join(path, name), async (file) => {
      try {
        await io.unlink(file);
      } catch (e) {
        // the try before removed it after all
        if (tries++ === 0 || (e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
    });
    await unlinkWithRetry(io, path, async () => {
      try {
        await io.rmdir(path);
      } catch (e) {
        const going =
          process.platform === "win32" &&
          (e as NodeJS.ErrnoException).code === "ENOTEMPTY" &&
          (await io.readdir(path)).every((n) => n === name);
        throw going ? Object.assign(new Error("the lock is going away"), { code: "EBUSY" }) : e;
      }
    });
  };

  let holder: number | null = null;
  const poll = async () => {
    const left = deadline - monotonic();
    if (left <= 0) throw new WriteLocked(holder);
    await sleep(Math.min(o.pollMs ?? POLL_MS, left));
    if (signal?.aborted) throw aborted(signal);
    if (monotonic() >= deadline) throw new WriteLocked(holder);
  };
  // A late rmdir can at worst take a new, still-empty directory. If we wrote our
  // token into a replacement, never enter while anyone else's token is present.
  let stopping = false;
  const claim = async () => {
    ours.add(resolve(path));
    try {
      await io.mkdir(path, false);
    } catch (e) {
      ours.delete(resolve(path));
      if ((e as NodeJS.ErrnoException).code === "EEXIST") return;
      throw e;
    }
    const token = randomBytes(8).toString("hex");
    const name = `${token}.json`;
    const owner = join(path, name);
    let verifiedAtStop = false;
    const mine = async () => {
      if (!(await plainDirectory()) || !(await io.lstat(owner)).isFile()) return false;
      // Only a token read begun after the write ended can authorize release.
      const final = stopping;
      const owned = bodyOf(await readStoreFile(io, owner))?.token === token;
      if (final && owned) verifiedAtStop = true;
      return owned;
    };
    const release = async () => {
      try {
        let own = verifiedAtStop;
        // Windows can deny the look at it for an instant, as it can the removal
        if (!own)
          await unlinkWithRetry(io, owner, async () => {
            own = await mine();
          });
        if (own) await remove(name);
      } catch {
        // Gone already or unreadable. A later write judges the lease.
      } finally {
        held.delete(token);
        ours.delete(resolve(path));
      }
    };
    held.add(token);
    try {
      if (!(await plainDirectory())) throw new WriteLocked(null);
      await io.writeNew(owner, JSON.stringify({ pid, token, boot, ticks }));
      const names = await io.readdir(path);
      if (names.length === 1 && names[0] === name)
        return {
          release,
          beat: async () => {
            if ((await mine()) && !stopping) await touch(owner, now());
          },
        };
    } catch (e) {
      // A close error can follow a fully written token. Verify it before cleanup.
      await release();
      await io.rmdir(path).catch(() => {});
      throw e;
    }
    await release();
  };

  // Return true to retry immediately. A foreign entry is never removed.
  const reap = async (): Promise<boolean> => {
    const st = await io.lstat(path);
    if (st.isSymbolicLink() || !(await io.lstat(folder)).isDirectory()) return false;
    if (st.isFile()) {
      const bytes = await readStoreFile(io, path);
      holder = bodyOf(bytes)?.pid ?? null;
      if (await stale(path, bytes)) throw new WriteLocked(holder, true);
      return false;
    }
    if (!st.isDirectory()) return false;
    const names = await io.readdir(path);
    if (names.length === 0) {
      if (!(await stale(path, Buffer.alloc(0)))) return false;
      await io.rmdir(path);
    } else {
      const entry = names[0];
      if (!entry || !/^[0-9a-f]{16}\.json$/.test(entry)) return false;
      const file = join(path, entry);
      if (!(await io.lstat(file)).isFile()) return false;
      const bytes = await readStoreFile(io, file);
      const b = bodyOf(bytes);
      if (bytes.length && (!b || entry !== `${b.token}.json`)) return false;
      holder = b?.pid ?? null;
      if (!(await stale(file, bytes))) return false;
      if (!(await plainDirectory())) return false;
      if (!(await readStoreFile(io, file)).equals(bytes) || !(await stale(file, bytes)))
        return false;
      await remove(entry);
    }
    return true;
  };

  let lease: Awaited<ReturnType<typeof claim>>;
  let reclaimed = false;
  let deniedSince: number | undefined;
  for (;;) {
    if (signal?.aborted) throw aborted(signal);
    holder = null;
    try {
      lease = await claim();
      if (lease) break;
      const removed = await reap().catch((e) => {
        if (!(e instanceof FileSizeChanged)) throw e;
        // A writer may still be filling the token. Start any stale check over.
        seen = undefined;
        holder = null;
        return false;
      });
      if (removed) {
        // Give even a zero-wait caller one immediate try after freeing a stale lock.
        if (reclaimed && monotonic() >= deadline) throw new WriteLocked(holder);
        reclaimed = true;
        continue;
      }
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR" || code === "EISDIR") {
        if (monotonic() < deadline) continue;
        throw new WriteLocked(holder);
      }
      if (code === "EROFS") return setupFailed(e);
      if (code === "EACCES" || code === "EPERM") {
        deniedSince ??= monotonic();
        const lasts = monotonic() - deniedSince >= DENIED_MS;
        if (process.platform !== "win32" || lasts) return setupFailed(e);
        await poll();
        continue;
      }
      if (e instanceof WriteLocked) throw e;
      if (code !== "EBUSY" && code !== "ENOTEMPTY") throw new WriteLockFailed(e);
    }
    deniedSince = undefined;
    await poll();
  }
  // Wait for the last heartbeat before release, including slow touches.
  const { beat, release } = lease;
  let beating: Promise<void> | null = null;
  const stop = every(HEARTBEAT_MS, () => {
    beating ??= beat()
      .catch(() => {})
      .finally(() => {
        beating = null;
      });
    return beating;
  });
  try {
    return await fn();
  } finally {
    stopping = true;
    stop();
    await beating;
    await release();
  }
}

const sleepSync = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** True when this process holds the lock at `path` (a write of its own is under way). */
function heldHere(path: string): boolean {
  try {
    const names = readdirSync(path);
    if (names.length > 0) return names.some((name) => held.has(name.replace(/\.json$/, "")));
    if (!ours.has(resolve(path))) return false;
    // another process that made it this instant names it within the pause; this one can't
    sleepSync(POLL_MS);
    return readdirSync(path).length === 0;
  } catch {
    return false;
  }
}

/**
 * `withWriteLock` for the moment the process is about to end, when nothing async would run: waits
 * at most `waitMs`, then answers undefined, having run nothing. It never judges another process's
 * lock left over (the next async write does). While this process's own write holds the lock `fn`
 * runs at once: that write can't go on until it returns.
 */
export function withWriteLockSync<T>(
  projectDir: string,
  fn: () => T,
  waitMs = SYNC_WAIT_MS,
): { value: T } | undefined {
  const folder = join(projectDir, LOCAL_DIR);
  const path = join(folder, WRITE_LOCK);
  if (!ensureFolderSync(folder)) return undefined;
  const deadline = performance.now() + waitMs;
  for (;;) {
    try {
      mkdirSync(path);
      break;
    } catch {
      if (heldHere(path)) return { value: fn() };
      if (performance.now() >= deadline) return undefined;
      sleepSync(POLL_MS);
    }
  }
  const token = randomBytes(8).toString("hex");
  const owner = join(path, `${token}.json`);
  const { pid } = process;
  try {
    const body: LockBody = { pid, token };
    const boot = linuxBootId();
    const ticks = linuxStartOf(pid);
    if (boot !== undefined) body.boot = boot;
    if (ticks !== undefined) body.ticks = ticks;
    writeFileSync(owner, JSON.stringify(body), { flag: "wx" });
    // a late rmdir of the holder before can take the empty folder, and another process it after
    if (readdirSync(path).length !== 1) return undefined;
    return { value: fn() };
  } catch {
    return undefined;
  } finally {
    try {
      unlinkSync(owner);
    } catch {
      // never written
    }
    try {
      rmdirSync(path);
    } catch {
      // another process's now, or left for the next write to judge
    }
  }
}
