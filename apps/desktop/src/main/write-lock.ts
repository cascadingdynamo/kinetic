/**
 * The project's write lock between Kinetic processes (Task 22 review): `<project>/.kinetic/write.lock`.
 *
 * Every write of project.json (the app's and `kinetic apply`'s: both go through
 * `applyProjectBatch`) reads the file, makes the change and renames a new file over it. Within one
 * process `whileNoWrite` keeps those one at a time; between two processes nothing did, so one
 * rename could silently replace the other's change. Each write now holds this lock from its read
 * through its rename.
 *
 * The lock is a directory made exclusively. The writer renames its finished `<token>.tmp`
 * to `<token>.json` before entering. Cleanup of an abandoned temp file either prevents the
 * rename or misses it, so it cannot remove a published lock. The token file holds
 * `{ pid, token }` and, on Linux, `boot` (the kernel's boot id) and `ticks` (the process's start,
 * in raw clock ticks since that boot, from `/proc`): a random token, so only its owner removes
 * it, and the facts that tell a reused pid apart without a clock. The holder still touches the
 * file every `HEARTBEAT_MS` for earlier versions of Kinetic that rely on that heartbeat.
 *
 * A lock is stale, and removed, when:
 * - its process is gone, or it is this process's own but not held (a crash, and the pid came back);
 * - (Linux) it is from another boot, or the process with its pid started at other ticks (reused).
 * A paused holder can resume at its final rename. A missed heartbeat or a timestamp before
 * system startup cannot prove it is gone. If a pid looks live and reuse cannot be proven,
 * wait for release or exit. An empty directory or temp file must be older
 * than `EMPTY_LOCK_GRACE_MS` and unchanged for `CONFIRM_MS` on the monotonic clock.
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
 * This also applies to an empty .json file an older client could still be filling in place.
 *
 * A file or link in place of `.kinetic` cannot hold a lock. Other setup failures refuse the
 * write: another process may be able to take the lock even if this one cannot.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { utimes } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { type Sentence, say } from "@kinetic/engine";
import { type FileIo, ioOf, readStoreFile, readStoreSync, unlinkWithRetry } from "./atomic-file.js";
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
/** How old a lock under construction must be before it counts as left over (as an export's
    `.partial`: seconds, for coarse file times). */
export const EMPTY_LOCK_GRACE_MS = 10_000;
/** How often a holder touches its lock. */
export const HEARTBEAT_MS = 2_000;
/** How long an unfinished lock must stay unchanged, even with file times as coarse as 2 s (FAT). */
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
  /** Wall-clock time (ms), as file times are. */
  now?: () => number;
  /** A clock that never jumps (ms); `now` when a test gives only that. */
  monotonic?: () => number;
  pid?: number;
  waitMs?: number;
  pollMs?: number;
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
/** Only a published lock, before release begins, can be shared with a shutdown save. */
const active = new Map<string, Buffer>();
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

function claimText(pid: number, token: string, boot?: string, ticks?: number) {
  return JSON.stringify({ pid, token, boot, ticks });
}

/** Complete any partial numbers and Linux boot id, then check every byte against the writer. */
function stagedClaim(entry: string, bytes: Buffer) {
  const text = bytes.toString("utf8");
  const token = entry.slice(0, -4);
  const pid = Number(/^\{"pid":(\d{1,10})/.exec(text)?.[1] ?? 1);
  const ticks = Number(/,"ticks":(\d{1,16})/.exec(text)?.[1] ?? 0);
  if (!pid || pid > 0xffffffff || !Number.isSafeInteger(ticks)) return false;
  const prefix = /,"boot":"([0-9a-f-]{0,36})/.exec(text)?.[1] ?? "";
  const boot = prefix + "00000000-0000-4000-8000-000000000000".slice(prefix.length);
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(boot)) return false;
  return [undefined, boot].some(
    (id) =>
      claimText(pid, token, id).startsWith(text) ||
      claimText(pid, token, id, ticks).startsWith(text),
  );
}

function newClaim(path: string, pid: number, boot?: string, ticks?: number) {
  const token = randomBytes(8).toString("hex");
  const name = `${token}.json`;
  const tempName = `${token}.tmp`;
  return {
    token,
    name,
    owner: join(path, name),
    tempName,
    temp: join(path, tempName),
    bytes: Buffer.from(claimText(pid, token, boot, ticks)),
  };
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
  const pid = o.pid ?? process.pid;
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
  const sameBytes = async (file: string, bytes: Buffer) => {
    try {
      return (await io.readFile(file, bytes.length)).equals(bytes);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "EFBIG" || e instanceof FileSizeChanged) return false;
      if (code === "ELOOP" || code === "ENOTFILE" || code === "EISDIR") return false;
      throw e;
    }
  };
  const plainFile = async (file: string) => {
    if (!(await plainDirectory())) return;
    const entry = await io.lstat(file);
    if (entry.isFile()) return entry;
  };
  const matches = async (file: string, bytes: Buffer) =>
    !!(await plainFile(file)) && sameBytes(file, bytes);

  /** Removes a lock: its token's file `name`, then the folder. Windows can deny either for an
      instant, and still lists a file that is going away; an empty lock left behind would hold up
      every write until it counts as left over. Another token in it is never waited for. */
  const remove = async (name: string, check: () => Promise<boolean>, missingOk = false) => {
    let tries = 0;
    let removed = false;
    await unlinkWithRetry(io, join(path, name), async (file) => {
      try {
        if (!(await check())) return;
        await io.unlink(file);
      } catch (e) {
        // A failed write or an earlier unlink attempt may already have removed it.
        if ((!missingOk && tries++ === 0) || (e as NodeJS.ErrnoException).code !== "ENOENT")
          throw e;
      }
      removed = true;
    });
    if (!removed) return false;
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
    return true;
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
    try {
      await io.mkdir(path, false);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") return;
      throw e;
    }
    const { token, name, owner, tempName, temp, bytes } = newClaim(path, pid, boot, ticks);
    let publishing = false;
    let verifiedAtStop = false;
    const verify = async (file: string, expected: string) => {
      const [names, plain, entry, own] = await Promise.all([
        io.readdir(path),
        plainDirectory(),
        io.lstat(file),
        sameBytes(file, bytes),
      ]);
      if (!plain || !entry.isFile() || !own || names.length !== 1 || names[0] !== expected)
        throw new WriteLocked(null);
    };
    const release = async () => {
      active.delete(resolve(owner));
      try {
        if (publishing)
          await remove(name, async () => {
            if (!verifiedAtStop) return matches(owner, bytes);
            verifiedAtStop = false;
            return true;
          });
      } catch {
        // Gone already or unreadable. A later write judges the lease.
      } finally {
        held.delete(token);
      }
    };
    held.add(token);
    try {
      if (!(await plainDirectory())) throw new WriteLocked(null);
      await io.writeNew(temp, bytes);
      await verify(temp, tempName);
      publishing = true;
      await io.rename(temp, owner);
      await verify(owner, name);
      active.set(resolve(owner), bytes);
      return {
        release,
        beat: async () => {
          if (!(await plainFile(owner))) return;
          // Only a read started after the write ended can authorize the first unlink.
          const final = stopping;
          if (!(await sameBytes(owner, bytes))) return;
          if (final) verifiedAtStop = true;
          else if (!stopping) await touch(owner, now());
        },
      };
    } catch (e) {
      // A close or rename can fail after the file was written.
      await release();
      if (publishing || (e as NodeJS.ErrnoException).code !== "EEXIST")
        await remove(tempName, () => matches(temp, bytes), true).catch(() => {});
      throw e;
    }
  };

  type Entry = Awaited<ReturnType<FileIo["lstat"]>>;
  type Observation = { file: string; entry: Entry; bytes: Buffer; mtime: number; since: number };
  let seen: Observation | undefined;
  // Return true to retry immediately. A foreign entry is never removed.
  const reap = async (prior: Observation | undefined): Promise<boolean> => {
    const stale = async (file: string, entry: Entry, bytes: Buffer, b: LockBody | null) => {
      if (b === null) {
        const mtime = (await io.stat(file)).mtimeMs;
        if (now() - mtime <= EMPTY_LOCK_GRACE_MS) return false;
        const same =
          prior?.file === file &&
          prior.entry.dev === entry.dev &&
          prior.entry.ino === entry.ino &&
          prior.entry.isDirectory() === entry.isDirectory() &&
          prior.mtime === mtime &&
          prior.bytes.equals(bytes);
        if (same && monotonic() - prior.since >= CONFIRM_MS) return true;
        seen = same ? prior : { file, entry, bytes, mtime, since: monotonic() };
        return false;
      }
      if (b.pid === pid) return !held.has(b.token);
      if (!alive(b.pid)) return true;
      if (b.boot !== undefined && boot !== undefined) {
        if (b.boot !== boot) return true;
        const start = b.ticks === undefined ? undefined : startOf(b.pid);
        if (start !== undefined) return start !== b.ticks; // a match proves the holder is still alive
      }
      return false;
    };
    const st = await io.lstat(path);
    if (st.isSymbolicLink() || !(await io.lstat(folder)).isDirectory()) return false;
    if (st.isFile()) {
      const bytes = await readStoreFile(io, path);
      const b = bodyOf(bytes);
      holder = b?.pid ?? null;
      if (await stale(path, st, bytes, b)) throw new WriteLocked(holder, true);
      return false;
    }
    if (!st.isDirectory()) return false;
    const names = await io.readdir(path);
    if (names.length === 0) {
      if (!(await stale(path, st, Buffer.alloc(0), null))) return false;
      await io.rmdir(path);
    } else {
      const entry = names[0];
      if (!entry || !/^[0-9a-f]{16}\.(?:json|tmp)$/.test(entry)) return false;
      const file = join(path, entry);
      const stat = await io.lstat(file);
      if (!stat.isFile()) return false;
      const bytes = await readStoreFile(io, file);
      const temp = entry.endsWith(".tmp");
      // Only a published token identifies a holder, even when a stage looks complete.
      const b = temp ? null : bodyOf(bytes);
      if (temp ? !stagedClaim(entry, bytes) : bytes.length && (!b || entry !== `${b.token}.json`))
        return false;
      holder = b?.pid ?? null;
      if (!(await stale(file, stat, bytes, b))) return false;
      let interrupted = false;
      return remove(entry, async () => {
        // A failed read breaks confirmation even on an immediate Windows retry.
        if (interrupted) return false;
        interrupted = b === null;
        const current = await plainFile(file);
        if (!current || !(await sameBytes(file, bytes))) return false;
        if (!(await stale(file, current, bytes, b))) return false;
        if (!temp && !bytes.length) throw new WriteLocked(null, true);
        interrupted = false;
        return true;
      });
    }
    return true;
  };

  let lease: Awaited<ReturnType<typeof claim>>;
  let reclaimed = false;
  let deniedSince: number | undefined;
  for (;;) {
    if (signal?.aborted) throw aborted(signal);
    holder = null;
    // Only a matching observation on this poll can carry confirmation into the next one.
    const prior = seen;
    seen = undefined;
    try {
      lease = await claim();
      if (lease) break;
      const removed = await reap(prior).catch((e) => {
        if (!(e instanceof FileSizeChanged)) throw e;
        // A writer may still be filling the token. Start any stale check over.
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

function matchesSync(file: string, bytes: Buffer): boolean {
  const path = dirname(file);
  if (!lstatSync(dirname(path)).isDirectory() || !lstatSync(path).isDirectory()) return false;
  const entry = lstatSync(file);
  return entry.isFile() && entry.size === bytes.length && readStoreSync(file).equals(bytes);
}

/** True when this process holds the lock at `path` (a write of its own is under way). */
function heldHere(path: string): boolean {
  try {
    const [name, other] = readdirSync(path);
    if (!name || other) return false;
    const file = resolve(path, name);
    const bytes = active.get(file);
    return !!bytes && matchesSync(file, bytes);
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
  const { pid } = process;
  const { name, owner, tempName, temp, bytes } = newClaim(
    path,
    pid,
    linuxBootId(),
    linuxStartOf(pid),
  );
  let staged = false;
  let published = false;
  const verify = (file: string, expected: string) => {
    const names = readdirSync(path);
    return names.length === 1 && names[0] === expected && matchesSync(file, bytes);
  };
  try {
    writeFileSync(temp, bytes, { flag: "wx" });
    staged = true;
    if (!verify(temp, tempName)) return undefined;
    renameSync(temp, owner);
    published = true;
    // a late rmdir of the holder before can take the empty folder, and another process it after
    if (!verify(owner, name)) return undefined;
    return { value: fn() };
  } catch {
    return undefined;
  } finally {
    // A scanner can still hold the token or its directory. Use only the remaining shutdown wait.
    const remove = (step: () => void) => {
      for (;;) {
        try {
          step();
          return;
        } catch (e) {
          const code = (e as NodeJS.ErrnoException).code ?? "";
          if (
            process.platform !== "win32" ||
            !["EPERM", "EACCES", "EBUSY", "ENOTEMPTY"].includes(code) ||
            performance.now() >= deadline
          )
            return;
          sleepSync(POLL_MS);
        }
      }
    };
    const file = published ? owner : temp;
    if (staged)
      remove(() => {
        if (matchesSync(file, bytes)) unlinkSync(file);
      });
    remove(() => rmdirSync(path));
  }
}
