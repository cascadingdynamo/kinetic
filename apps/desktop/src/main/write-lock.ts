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
 * `{ pid, started, token }`: the process, when that process started (pid reuse after a reboot
 * shows as a lock older than its process), and a random token, so only its owner removes it.
 * A lock is stale, and removed, when its process is gone, when it is this process's own but not
 * held (one left by a crash whose pid this process got again), or when its process started after
 * the lock was taken (the pid was reused). A lock that is empty or unreadable is one being
 * written this instant, unless it is older than `EMPTY_LOCK_GRACE_MS`. Otherwise the write waits,
 * checking every `POLL_MS`, for at most `WAIT_MS`, then is refused: another Kinetic is writing.
 *
 * Removing a stale lock reads it again just before and removes it only when it still holds the
 * same bytes. (Another process taking the name in the instant between that read and the removal
 * can still lose its lock: no portable call removes a file only if it is still the one read. It
 * needs a crash first, and a second writer at that same instant.)
 *
 * When `.kinetic` can't be made (a file or a link in its place, a read-only folder) there is no
 * lock to take: the write goes on as before, and refuses for its own reasons.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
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

interface LockBody {
  pid: number;
  /** When the process started (ms since 1970). */
  started: number;
  token: string;
}

export interface WriteLockSeam {
  io?: Partial<FileIo>;
  alive?: (pid: number) => boolean;
  /** When a process started (ms), when known (Linux: `/proc`); undefined elsewhere. */
  startOf?: (pid: number) => number | undefined;
  now?: () => number;
  pid?: number;
  /** This process's start (ms). */
  started?: number;
  waitMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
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

const STARTED = Date.now() - process.uptime() * 1000;

/** On Linux, when process `pid` started, from `/proc` (else undefined). Synchronous and cheap. */
function linuxStartOf(pid: number): number | undefined {
  if (process.platform !== "linux") return undefined;
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const ticks = Number(fields[19]);
    const uptime = Number(readFileSync("/proc/uptime", "utf8").split(" ")[0]);
    if (!Number.isFinite(ticks) || !Number.isFinite(uptime)) return undefined;
    // clock ticks are 100 a second on every Linux Kinetic runs on
    return Date.now() - uptime * 1000 + (ticks / 100) * 1000;
  } catch {
    return undefined;
  }
}

function bodyOf(bytes: Buffer): LockBody | null {
  try {
    const v = JSON.parse(bytes.toString("utf8")) as Partial<LockBody>;
    if (typeof v.pid === "number" && typeof v.started === "number" && typeof v.token === "string")
      return v as LockBody;
  } catch {
    // half-written: below
  }
  return null;
}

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
  const pid = o.pid ?? process.pid;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const folder = join(projectDir, LOCAL_DIR);
  const path = join(folder, WRITE_LOCK);
  try {
    await ensureLocalFolder(io, folder);
  } catch {
    return fn(); // no lock can be taken here; the write refuses for its own reasons
  }
  const token = randomBytes(8).toString("hex");
  const mine = JSON.stringify({ pid, started: o.started ?? STARTED, token } satisfies LockBody);

  /** Whether the lock read as `bytes` is left over. */
  const stale = async (bytes: Buffer): Promise<boolean> => {
    const b = bodyOf(bytes);
    if (b === null) {
      const age = now() - (await io.stat(path)).mtimeMs;
      return age > EMPTY_LOCK_GRACE_MS;
    }
    if (b.pid === pid) return !held.has(b.token);
    if (!alive(b.pid)) return true;
    const start = startOf(b.pid);
    // the process now holding that pid started after the lock's: a reused pid (1 s of slack)
    return start !== undefined && start > b.started + 1000;
  };

  const deadline = now() + (o.waitMs ?? WAIT_MS);
  let holder: number | null = null;
  for (;;) {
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
        // still the same left-over lock: remove it and try again at once
        if ((await io.readFile(path)).equals(bytes)) await io.unlink(path);
        continue;
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") continue; // released meanwhile
      throw e;
    }
    if (now() >= deadline) throw new WriteLocked(holder);
    await sleep(o.pollMs ?? POLL_MS);
  }
  held.add(token);
  try {
    return await fn();
  } finally {
    held.delete(token);
    try {
      const b = bodyOf(await io.readFile(path));
      if (b?.token === token) await io.unlink(path);
    } catch {
      // gone already, or unreadable: a later write judges it
    }
  }
}
