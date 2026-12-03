/**
 * When each timed toast leaves: a small scheduler on an injected clock, so tests drive the time.
 * Any pause (the pointer over the stack, a panel drag) stops every timer; when the last pause
 * ends, each toast gets its full time again (generous, never lossy). `advance` moves the clock on
 * by hand for the integration tests (exposed only under the test hooks, main.tsx).
 */
export interface ToastClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface ToastTimers {
  /** Starts the toast's timer (or holds it, while paused). The same id again does nothing. */
  add(id: number, done: () => void): void;
  remove(id: number): void;
  pause(reason: string): void;
  resume(reason: string): void;
  /** The pauses in force, for tests. */
  pauses(): string[];
  /** Moves the clock on by `ms`: running timers that come due fire now. */
  advance(ms: number): void;
}

type Entry = { done: () => void; deadline: number | null; handle: unknown };

export function createToastTimers(ms: number, clock: ToastClock): ToastTimers {
  const entries = new Map<number, Entry>();
  const pauses = new Set<string>();
  let skew = 0;
  const now = () => clock.now() + skew;
  const fire = (id: number) => {
    const e = entries.get(id);
    if (!e) return;
    entries.delete(id);
    e.done();
  };
  const arm = (id: number, e: Entry) => {
    e.handle = clock.setTimeout(() => fire(id), Math.max(0, (e.deadline as number) - now()));
  };
  const halt = (e: Entry) => {
    if (e.handle !== null) clock.clearTimeout(e.handle);
    e.handle = null;
    e.deadline = null;
  };
  const run = (id: number, e: Entry) => {
    e.deadline = now() + ms;
    arm(id, e);
  };
  return {
    add(id, done) {
      if (entries.has(id)) return;
      const e: Entry = { done, deadline: null, handle: null };
      entries.set(id, e);
      if (pauses.size === 0) run(id, e);
    },
    remove(id) {
      const e = entries.get(id);
      if (!e) return;
      halt(e);
      entries.delete(id);
    },
    pause(reason) {
      if (pauses.has(reason)) return;
      pauses.add(reason);
      if (pauses.size === 1) for (const e of entries.values()) halt(e);
    },
    resume(reason) {
      if (!pauses.delete(reason) || pauses.size > 0) return;
      for (const [id, e] of entries) run(id, e);
    },
    pauses: () => [...pauses],
    advance(by) {
      skew += by;
      for (const [id, e] of [...entries]) {
        if (e.deadline === null) continue;
        clock.clearTimeout(e.handle);
        e.handle = null;
        if (e.deadline <= now()) fire(id);
        else arm(id, e);
      }
    },
  };
}
