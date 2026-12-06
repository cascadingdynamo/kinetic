/**
 * The ending's one deadline (`makeEndRun`, main/end-run.ts) with the real bounded steps: the
 * page's saves and the writes share it (a quit's is the hidden wait, #182), the log has its own
 * slice after it. Fake time only: no
 * file is touched here (the disk-race guard keeps fake time out of tests that use the disk).
 */
import { describe, expect, it, vi } from "vitest";
import { boundLogFlush, makeEndRun } from "../../src/main/end-run.js";
import { savePage } from "../../src/main/page-ending.js";
import {
  endingBoundMs,
  finishQuitWrites,
  flushBoundMs,
  hiddenWaitBoundMs,
  LOG_SLICE_MS,
} from "../../src/main/store-flush.js";

describe("the ending's one deadline", () => {
  it("a page whose save waits on main's slow disk write isn't cut off while that write lands in time (#165)", async () => {
    vi.useFakeTimers();
    try {
      const boundMs = flushBoundMs(0, "win32");
      // one state.json write that takes 70% of the bound: the page's layout save waits for its
      // reply, and the writes step waits for the same write
      let landed: () => void = () => {};
      const write = new Promise<void>((r) => {
        landed = r;
      });
      setTimeout(() => landed(), boundMs * 0.7);
      let answer: (id: number, saved: boolean) => void = () => {};
      const page = {
        ask: (id: number) => {
          void write.then(() => answer(id, true));
          return true;
        },
        onAnswer: (fn: (id: number, saved: boolean) => void) => {
          answer = fn;
          return () => {};
        },
        onGone: () => () => {},
      };
      const log = vi.fn();
      const ended = makeEndRun({
        boundMs,
        stopAgents: async () => {},
        savePage: (ms) => savePage(page, { boundMs: ms, log }),
        finishWrites: ({ strict, boundMs: ms }) =>
          finishQuitWrites({
            saveBounds: () => {},
            waits: [() => write],
            log,
            boundMs: ms,
            strict,
          }),
        flushLog: async () => {},
        markClean: () => {},
      })();
      await vi.advanceTimersByTimeAsync(boundMs);
      expect(await ended).toBe(true);
      expect(log).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a quit whose page hands its save to main, and main's write stalls past the shown bound: it lands in the hidden wait (#182)", async () => {
    vi.useFakeTimers();
    try {
      const boundMs = flushBoundMs(0, "win32");
      // one state.json write that takes twice the shown bound (#165's runners: 12.9 s)
      let landed: () => void = () => {};
      const write = new Promise<void>((r) => {
        landed = r;
      });
      setTimeout(() => landed(), boundMs * 2);
      let answer: (id: number, saved: boolean) => void = () => {};
      const page = {
        // the page answers once its save is handed to main, not once main's disk has it
        ask: (id: number) => {
          queueMicrotask(() => answer(id, true));
          return true;
        },
        onAnswer: (fn: (id: number, saved: boolean) => void) => {
          answer = fn;
          return () => {};
        },
        onGone: () => () => {},
      };
      const log = vi.fn();
      const ended = makeEndRun({
        boundMs,
        hiddenBoundMs: () => hiddenWaitBoundMs(0, "win32"),
        stopAgents: async () => {},
        savePage: (ms) => savePage(page, { boundMs: ms, log }),
        finishWrites: ({ strict, boundMs: ms, lateAfterMs }) =>
          finishQuitWrites({
            saveBounds: () => {},
            waits: [() => write],
            log,
            boundMs: ms,
            ...(lateAfterMs !== undefined ? { lateAfterMs } : {}),
            strict,
          }),
        flushLog: async () => {},
        markClean: () => {},
      })();
      await vi.advanceTimersByTimeAsync(boundMs * 2);
      expect(await ended).toBe(true);
      // said once, as the shown bound passed: nothing gave up
      expect(log.mock.calls.map((c) => c[0])).toEqual([
        "Settings writes outlived the shown bound: waiting on, hidden",
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("with a hung disk, a quit's whole ending stays within its bound (endingBoundMs)", async () => {
    vi.useFakeTimers();
    try {
      const hung = () => new Promise<void>(() => {});
      const log = () => {};
      const ended = makeEndRun({
        boundMs: flushBoundMs(0, "linux"),
        hiddenBoundMs: () => hiddenWaitBoundMs(0, "linux"),
        stopAgents: async () => {},
        savePage: (ms) =>
          savePage(
            { ask: () => true, onAnswer: () => () => {}, onGone: () => () => {} },
            { boundMs: ms, log },
          ),
        finishWrites: ({ strict, boundMs: ms }) =>
          finishQuitWrites({ saveBounds: () => {}, waits: [hung], log, boundMs: ms, strict }),
        flushLog: () => boundLogFlush(hung, { boundMs: LOG_SLICE_MS, timedOut: () => {} }),
        markClean: () => {},
      })();
      let done = false;
      void ended.then(() => {
        done = true;
      });
      await vi.advanceTimersByTimeAsync(endingBoundMs(0, "linux") - 1000);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1000 + 1);
      expect(done).toBe(true);
      expect(await ended).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("with a hung disk, the whole ending stays within one and a half bounds plus the log's slice", async () => {
    vi.useFakeTimers();
    try {
      const boundMs = flushBoundMs(0, "linux");
      const hung = () => new Promise<void>(() => {});
      const log = () => {};
      const ended = makeEndRun({
        boundMs,
        stopAgents: async () => {},
        // the page's save goes through main's disk too: it never answers
        savePage: (ms) =>
          savePage(
            { ask: () => true, onAnswer: () => () => {}, onGone: () => () => {} },
            {
              boundMs: ms,
              log,
            },
          ),
        finishWrites: ({ strict, boundMs: ms }) =>
          finishQuitWrites({ saveBounds: () => {}, waits: [hung], log, boundMs: ms, strict }),
        flushLog: () => boundLogFlush(hung, { boundMs: LOG_SLICE_MS, timedOut: () => {} }),
        markClean: () => {},
      })();
      let done = false;
      void ended.then(() => {
        done = true;
      });
      // the page may take the whole bound, the writes then get their floor, half (+1: a timer
      // of 0 ms takes one tick)
      await vi.advanceTimersByTimeAsync(boundMs * 1.5 + LOG_SLICE_MS + 1);
      expect(done).toBe(true);
      expect(await ended).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
