/**
 * What a renderer loss the test did not cause says, and whether it came from outside (#197,
 * #217). Only `killed` (a signal from another process: the out-of-memory killer's SIGTERM or
 * SIGKILL) is an end from outside, which the run's summary counts as the machine's. Every other
 * reason (`crashed`, `oom`: the renderer's own heap, `launch-failed`, ...) is the renderer
 * failing by itself: a bug, named as a crash and never put down to the machine. Pure.
 */
export function rendererLoss(
  reason: string,
  exitCode: number,
  availableMb: number | null,
): { outside: boolean; message: string } {
  if (reason !== "killed")
    return {
      outside: false,
      message:
        `the page's renderer crashed (${reason}, exit code ${exitCode}); the app reloaded the ` +
        "page, so the test's page state is gone",
    };
  return {
    outside: true,
    message:
      `the page's renderer was ended from outside the test (${reason}, exit code ${exitCode}` +
      `${availableMb === null ? "" : `, ${availableMb} MB of memory available then`}); the app ` +
      "reloaded the page, so the test's page state is gone. On Linux the likeliest cause is the " +
      "out-of-memory killer (earlyoom or the kernel's) under memory pressure from the whole " +
      "machine: see journalctl",
  };
}
