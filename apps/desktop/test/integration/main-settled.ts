/**
 * Main's half of the harness's `whenSettled()` (issue #26), for the test driver only: what the
 * main process still has in progress. The driver installs it before the app starts, so every
 * IPC handler call the page makes (`state:update`, `project:open`…) and every state.json write
 * (main's own too: the recent list and last project after an open, the window's bounds) counts
 * until it has finished. The app itself carries none of this.
 */
import type { IpcMain } from "electron";

export interface WorkTracker {
  /** Counts `p` as work named `label` until it settles; returns `p`. */
  track<T>(label: string, p: T): T;
  /** The labels of the work still running. */
  running(): string[];
  /** Work started so far: a change between two looks means something new began. */
  started(): number;
  /** The labels of the work started since `started()` was `n`, each once. */
  labelsSince(n: number): string[];
  /** Resolves once nothing is running (at once if nothing is); rejects, naming the work still
      running, when `timeoutMs` passes. */
  idle(timeoutMs: number): Promise<void>;
}

export function workTracker(): WorkTracker {
  const live = new Map<number, string>();
  const log: string[] = [];
  let count = 0;
  let waiters: (() => void)[] = [];
  const wake = () => {
    if (live.size > 0) return;
    const w = waiters;
    waiters = [];
    for (const f of w) f();
  };
  return {
    track(label, p) {
      if (!(p instanceof Promise)) return p;
      const id = count++;
      live.set(id, label);
      log.push(label);
      const end = () => {
        live.delete(id);
        wake();
      };
      p.then(end, end);
      return p;
    },
    running: () => [...live.values()],
    started: () => count,
    labelsSince: (n) => [...new Set(log.slice(Math.max(0, n)))],
    idle(timeoutMs) {
      if (live.size === 0) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const done = () => {
          clearTimeout(t);
          resolve();
        };
        const t = setTimeout(() => {
          waiters = waiters.filter((w) => w !== done);
          reject(
            new Error(`main still busy after ${timeoutMs}ms: ${[...live.values()].join(", ")}`),
          );
        }, timeoutMs);
        waiters.push(done);
      });
    },
  };
}

/** Calls that wait for a person (a native dialog), not for the app: never counted. */
const UNTRACKED = new Set([
  "project:openDialog",
  "project:chooseParent",
  "exports:chooseFolder",
  "frames:save",
]);

/**
 * Wraps `ipcMain.handle` (before the app registers its handlers) and the state store's
 * `update`, so both count as work in `tracker`.
 */
export function trackMainWork(
  tracker: WorkTracker,
  ipcMain: Pick<IpcMain, "handle">,
  settingsStore: { prototype: { update(patch: unknown): Promise<void> } },
): void {
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) =>
    handle(channel, (...args) => {
      const r = listener(...args);
      return UNTRACKED.has(channel) ? r : tracker.track(channel, r);
    });
  const update = settingsStore.prototype.update;
  settingsStore.prototype.update = function (this: unknown, patch: unknown) {
    return tracker.track("state write", update.call(this, patch));
  };
}

/**
 * Wraps the project snapshots' `take` (before the app makes any), so every snapshot counts as
 * work in `tracker` until it has ended, in whichever project's instance, including during close. A snapshot runs on after the call that asked for it has answered (the open's own is
 * never waited for), and on a slow disk it copies for seconds: `whenSettled()` does not wait for
 * it (every open would), so the driver keeps it in a tracker of its own (`snapshotsTaken()`), for
 * a test that reads the snapshots or moves the project's folder.
 */
export function trackSnapshots(
  tracker: WorkTracker,
  snapshots: { prototype: { take(...args: never[]): Promise<unknown> } },
): void {
  const take = snapshots.prototype.take;
  snapshots.prototype.take = function (this: unknown, ...args: never[]) {
    return tracker.track("snapshot", take.apply(this, args));
  };
}

/**
 * Wraps the project snapshots' `whenIdle`, which the app's ending waits on (before the app makes
 * any). Returns the call that lets every such wait go, for a cleanup quit: the process then exits
 * with the copy unfinished, as a quit at its bound does.
 */
export function snapshotWaits(snapshots: { prototype: { whenIdle(): Promise<void> } }): () => void {
  let letGo = () => {};
  const gone = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  const whenIdle = snapshots.prototype.whenIdle;
  snapshots.prototype.whenIdle = function (this: unknown) {
    return Promise.race([whenIdle.call(this), gone]);
  };
  return letGo;
}
