/**
 * The project's write lock between Kinetic processes (Task 22 review): `<project>/.kinetic/write.lock`.
 *
 * Every write of project.json (the app's and `kinetic apply`'s: both go through
 * `applyProjectBatch`) reads the file, makes the change and renames a new file over it. Within one
 * process `whileNoWrite` keeps those one at a time; between two processes nothing did, so one
 * rename could silently replace the other's change. Each write now holds this file from its read
 * through its rename.
 *
 * The lock is a file created exclusively (`writeNew`: it fails when the name is taken), holding
 * `{ pid, token }` and, on Linux, `boot` (the kernel's boot id) and `ticks` (the process's start,
 * in raw clock ticks since that boot, from `/proc`): a random token, so only its owner removes
 * it, and the facts that tell a reused pid apart without a clock. It is a lease: its holder
 * touches the file (its mtime) every `HEARTBEAT_MS` while it holds it.
 *
 * A lock is stale, and removed, when:
 * - its process is gone, or it is this process's own but not held (a crash, and the pid came back);
 * - (Linux) it is from another boot, or the process with its pid started at other ticks (reused);
 * - (everywhere, Windows included, where pids come back soon) it has not been touched for
 *   `LEASE_MS`, or not since before the system started (`os.uptime`), whatever its pid.
 * The last rule reads wall-clock times, which jump (an NTP step, a clock set by hand), so it also
 * needs the lock to have stayed exactly as it was (bytes and mtime) for `CONFIRM_MS` of this
 * process's monotonic clock while it watched: a live holder touches it within that, after any
 * jump. The wait itself runs on the monotonic clock too. A lock that is empty or unreadable is one
 * being written this instant: stale once older than `EMPTY_LOCK_GRACE_MS` and unchanged as above.
 * Otherwise the write waits, checking every `POLL_MS`, for at most `WAIT_MS`, then is refused:
 * another Kinetic is writing. An abort (`signal`: Ctrl+C in `kinetic apply`) ends the wait,
 * writing nothing.
 *
 * The lock is between the processes of one computer: two computers writing one project in a
 * shared network folder are not kept apart (pids, boots and clocks are each computer's own).
 *
 * Removing a stale lock first renames it to a name of its own (`write.lock.<random>.stale`, one
 * atomic step), then reads what it moved: the lock judged stale is removed; a lock another
 * process took in between (it isn't the bytes judged) is linked back to its name, which fails
 * only when a third process took the name meanwhile. Only that last case, a crash and then two
 * writers at the same instant, can still lose a lock.
 *
 * When `.kinetic` can't be made (a file or a link in its place, a read-only folder) there is no
 * lock to take: the write goes on as before, and refuses for its own reasons.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { utimes } from "node:fs/promises";
import { uptime as osUptime } from "node:os";
import { join } from "node:path";
import { type FileIo, ioOf } from "./atomic-file.js";
import { pidAlive } from "./export-partial.js";
import { ensureLocalFolder, LOCAL_DIR } from "./project-local.js";

export const WRITE_LOCK = "write.lock";
/** How long a write waits for another Kinetic's write before it is refused. */
export const WAIT_MS = 10_000;
/** How often a waiting write looks again. */
export const POLL_MS = 25;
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
  /** Runs `fn` every `ms` until the returned stop is called (the heartbeat's timer). */
  every?: (ms: number, fn: () => void) => () => void;
  /** Ends the wait (Ctrl+C): rejects with the signal's reason, having run nothing. */
  signal?: AbortSignal;
}

/** Another Kinetic held the lock through the whole wait. */
export class WriteLocked extends Error {
  constructor(readonly holder: number | null) {
    super(
      holder === null
        ? "another Kinetic is writing this project"
        : `another Kinetic (process ${holder}) is writing this project`,
    );
  }
}

/** Tokens of the locks this process holds now (a lock with our pid and no token here is stale). */
const held = new Set<string>();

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

/**
 * Runs `fn` holding `<projectDir>/.kinetic/write.lock`, waiting for another Kinetic's write first.
 * Rejects with `WriteLocked` (having run nothing) when that write held it through the wait.
 */
export async function withWriteLock<T>(
  projectDir: string,
  fn: () => Promise<T>,
  o: WriteLockSeam = {},
): Promise<T> {
  const io = ioOf(o.io);
  const alive = o.alive ?? pidAlive;
  const startOf = o.startOf ?? linuxStartOf;
  const now = o.now ?? Date.now;
  const monotonic = o.monotonic ?? o.now ?? (() => performance.now());
  const uptime = o.uptime ?? osUptime;
  const pid = o.pid ?? process.pid;
  const leaseMs = o.leaseMs ?? LEASE_MS;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const touch = o.touch ?? ((p: string, ms: number) => utimes(p, ms / 1000, ms / 1000));
  const every =
    o.every ??
    ((ms: number, fn: () => void) => {
      const t = setInterval(fn, ms);
      t.unref();
      return () => clearInterval(t);
    });
  const signal = o.signal;
  if (signal?.aborted) throw aborted(signal);
  const folder = join(projectDir, LOCAL_DIR);
  const path = join(folder, WRITE_LOCK);
  try {
    await ensureLocalFolder(io, folder);
  } catch {
    return fn(); // no lock can be taken here; the write refuses for its own reasons
  }
  const token = randomBytes(8).toString("hex");
  const boot = (o.bootId ?? linuxBootId)();
  const ticks = startOf(pid);
  const body: LockBody = { pid, token };
  if (boot !== undefined) body.boot = boot;
  if (ticks !== undefined) body.ticks = ticks;
  const mine = JSON.stringify(body);

  /** The lock as last seen (bytes and mtime) and since when, on the monotonic clock. */
  let seen: { key: string; since: number } | undefined;
  /** Whether the lock has stayed exactly as it is for `CONFIRM_MS` while this write watched. */
  const unchanged = (bytes: Buffer, mtime: number): boolean => {
    const key = `${mtime}:${bytes.toString("hex")}`;
    if (seen?.key !== key) seen = { key, since: monotonic() };
    return monotonic() - seen.since >= CONFIRM_MS;
  };

  /** Whether the lock read as `bytes` is left over. */
  const stale = async (bytes: Buffer): Promise<boolean> => {
    const mtime = (await io.stat(path)).mtimeMs;
    const age = now() - mtime;
    const b = bodyOf(bytes);
    if (b === null) return age > EMPTY_LOCK_GRACE_MS && unchanged(bytes, mtime);
    if (b.pid === pid) return !held.has(b.token);
    if (!alive(b.pid)) return true;
    if (b.boot !== undefined && boot !== undefined) {
      if (b.boot !== boot) return true;
      const start = b.ticks === undefined ? undefined : startOf(b.pid);
      if (start !== undefined && start !== b.ticks) return true; // the pid was reused
    }
    // not touched for the lease, or not since the system started: whatever its pid
    const untouched = age > leaseMs || mtime < now() - uptime() * 1000 - 1000;
    return untouched && unchanged(bytes, mtime);
  };

  /** Removes the lock judged stale as `bytes`, never a lock another process took meanwhile. */
  const removeStale = async (lock: string, bytes: Buffer): Promise<void> => {
    const aside = `${lock}.${randomBytes(6).toString("hex")}.stale`;
    await io.rename(lock, aside); // ENOENT: removed meanwhile, the caller tries again
    try {
      if ((await io.readFile(aside)).equals(bytes)) return;
      // another process's lock, taken after the read: back to its name
      await io.link(aside, lock).catch(() => {});
    } finally {
      await io.unlink(aside).catch(() => {});
    }
  };

  const deadline = monotonic() + (o.waitMs ?? WAIT_MS);
  let holder: number | null = null;
  for (;;) {
    if (signal?.aborted) throw aborted(signal);
    try {
      await io.writeNew(path, mine);
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") return fn(); // as for the folder
    }
    try {
      const bytes = await io.readFile(path);
      holder = bodyOf(bytes)?.pid ?? null;
      if (await stale(bytes)) {
        await removeStale(path, bytes);
        continue;
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") continue; // released meanwhile
      throw e;
    }
    if (monotonic() >= deadline) throw new WriteLocked(holder);
    await sleep(o.pollMs ?? POLL_MS);
  }
  held.add(token);
  // the lease: touched while held, only while it is still this write's
  const stop = every(HEARTBEAT_MS, () => {
    void io
      .readFile(path)
      .then((bytes) => (bodyOf(bytes)?.token === token ? touch(path, now()) : undefined))
      .catch(() => {});
  });
  try {
    return await fn();
  } finally {
    stop();
    held.delete(token);
    try {
      const b = bodyOf(await io.readFile(path));
      if (b?.token === token) await io.unlink(path);
    } catch {
      // gone already, or unreadable: a later write judges it
    }
  }
}
