/**
 * Changes made while a settings file is locked (another program holds it, `readJsonFile` says
 * "locked"): kept in `<name>.pending` beside it, holding only the keys changed (a reset is a
 * removal), never in the locked file or its backup. A `LockWatch` keeps trying to read the real
 * file in the background; once it reads, the store loads it, puts the pending changes on top and
 * saves as usual, then deletes the pending file. A pending file found at start is applied the same
 * way. v0.7 and older never read this name.
 */
import { promises as fsp } from "node:fs";
import type { Notice } from "../shared/notices.js";
import {
  parseJsonText,
  type SettingsIo,
  writeJsonSync,
  writeNewFile,
  writeTextAtomic,
} from "./atomic-file.js";

/** The keys changed while the file was locked: set (with their values) or removed. */
export interface PendingChanges {
  set: Record<string, unknown>;
  removed: string[];
}

export const PENDING_SUFFIX = ".pending";
/** Said once if a file is still locked this long after the start (ms). */
export const LOCKED_NOTICE_AFTER_MS = 30_000;
export const LOCKED_NOTICE: Notice = { key: "settings.notice.locked" };
/** Waits between tries to read a locked file, the last repeated. */
export const LOCK_RETRY_MS = [1000, 2000, 4000, 8000, 16000, 30000];

export const emptyPending = (): PendingChanges => ({ set: {}, removed: [] });

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function parsePending(json: unknown): PendingChanges | undefined {
  if (!isRecord(json) || !isRecord(json.set) || !Array.isArray(json.removed)) return undefined;
  if (!json.removed.every((k) => typeof k === "string")) return undefined;
  return { set: { ...json.set }, removed: [...(json.removed as string[])] };
}

/**
 * The pending changes left beside `file`, or undefined when there are none. One that can't be
 * read as pending changes is moved to `<file>.pending.corrupt` (never applied).
 */
export async function readPending(file: string): Promise<PendingChanges | undefined> {
  const path = `${file}${PENDING_SUFFIX}`;
  let bytes: Buffer;
  try {
    bytes = await fsp.readFile(path);
  } catch {
    return undefined;
  }
  let pending: PendingChanges | undefined;
  try {
    pending = parsePending(parseJsonText(bytes));
  } catch {
    // not JSON: below
  }
  if (pending) return pending;
  try {
    await writeNewFile((n) => (n === 1 ? `${path}.corrupt` : `${path}.corrupt.${n}`), bytes);
    await fsp.rm(path, { force: true });
  } catch {
    // left where it is; still never applied
  }
  return undefined;
}

/** `record` with the pending changes on top (pending wins per key). */
export function applyPending(
  record: Readonly<Record<string, unknown>>,
  p: PendingChanges,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...record };
  for (const [k, v] of Object.entries(p.set)) next[k] = v;
  for (const k of p.removed) delete next[k];
  return next;
}

/** `p` with `patch` set and `removed` removed after it. */
export function addToPending(
  p: PendingChanges,
  patch: Readonly<Record<string, unknown>>,
  removed: readonly string[] = [],
): PendingChanges {
  const set = { ...p.set };
  const gone = new Set(p.removed);
  for (const [k, v] of Object.entries(patch)) {
    set[k] = v;
    gone.delete(k);
  }
  for (const k of removed) {
    delete set[k];
    gone.add(k);
  }
  return { set, removed: [...gone] };
}

const pendingJson = (p: PendingChanges) => ({ version: 1, set: p.set, removed: p.removed });

/** Writes the pending changes beside `file` (atomic and flushed; onto that name itself). */
export async function writePending(file: string, p: PendingChanges, io: SettingsIo): Promise<void> {
  const text = `${JSON.stringify(pendingJson(p), null, 2)}\n`;
  await writeTextAtomic(`${file}${PENDING_SUFFIX}`, text, io, { follow: false });
}

/** As `writePending`, synchronously (the session is ending). Never throws. */
export function writePendingSync(dir: string, name: string, p: PendingChanges): boolean {
  return writeJsonSync(dir, `${name}${PENDING_SUFFIX}`, pendingJson(p));
}

export async function removePending(file: string): Promise<void> {
  await fsp.rm(`${file}${PENDING_SUFFIX}`, { force: true });
}

/** Tries in flight, for `whenLockChecksDone` (tests). */
const checks = new Set<Promise<unknown>>();

/** Resolves once every try to read a locked file started so far has ended (tests). */
export async function whenLockChecksDone(): Promise<void> {
  while (checks.size > 0) await Promise.all([...checks]);
}

/**
 * Tries to read a locked file now and then (`LOCK_RETRY_MS`) until it reads; then `onFree` gets
 * its bytes. `onLong` is called once if it is still locked `LOCKED_NOTICE_AFTER_MS` after the
 * watch began. Timers never keep the process alive; `stop` ends the watch (the app quits).
 */
export class LockWatch {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private longTimer: ReturnType<typeof setTimeout> | undefined;
  private attempt = 0;
  private stopped = false;

  constructor(
    private readonly file: string,
    private readonly io: SettingsIo,
    private readonly onFree: (bytes: Buffer) => Promise<boolean>,
    private readonly onLong: () => void,
  ) {
    this.longTimer = setTimeout(() => {
      this.longTimer = undefined;
      if (!this.stopped) this.onLong();
    }, LOCKED_NOTICE_AFTER_MS);
    this.longTimer.unref?.();
    this.schedule();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.longTimer) clearTimeout(this.longTimer);
    this.timer = undefined;
    this.longTimer = undefined;
  }

  private schedule(): void {
    if (this.stopped) return;
    const wait = LOCK_RETRY_MS[Math.min(this.attempt, LOCK_RETRY_MS.length - 1)] ?? 30000;
    this.attempt++;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      const run = this.tryOnce();
      checks.add(run);
      void run.finally(() => checks.delete(run));
    }, wait);
    this.timer.unref?.();
  }

  private async tryOnce(): Promise<void> {
    if (this.stopped) return;
    let bytes: Buffer;
    try {
      bytes = await this.io.readFile(this.file);
    } catch {
      this.schedule();
      return;
    }
    if (this.stopped) return;
    let done = false;
    try {
      done = await this.onFree(bytes);
    } catch {
      done = false;
    }
    if (done) this.stop();
    else this.schedule();
  }
}
