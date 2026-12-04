/**
 * The ending's one deadline (`makeEndRun`, main/end-run.ts) with the real bounded steps: the
 * page's saves and the writes share it, the log has its own slice after it. Fake time only: no
 * file is touched here (the disk-race guard keeps fake time out of tests that use the disk).
 */
import { describe, expect, it, vi } from "vitest";
import { boundLogFlush, makeEndRun } from "../../src/main/end-run.js";
import { savePage } from "../../src/main/page-ending.js";
import { finishQuitWrites, flushBoundMs, LOG_SLICE_MS } from "../../src/main/store-flush.js";

describe("the ending's one deadline", () => {
  it("with a hung disk, the whole ending stays within one bound plus the log's slice", async () => {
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
      // (+1: a timer of 0 ms takes one tick)
      await vi.advanceTimersByTimeAsync(boundMs + LOG_SLICE_MS + 1);
      expect(done).toBe(true);
      expect(await ended).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
