/**
 * No test window on the real screen (issue #154). The integration tests start only through
 * `npm run test:integration` (scripts/test-integration.mjs), which puts them on a private virtual
 * display on Linux (kwin_wayland, else Xvfb) and marks the run (`KINETIC_TEST_RUNNER`). Run any
 * other way (vitest directly, an editor's test button), the Electron windows would open on the
 * desktop, and a screen smaller than a test's window clips it. So the run's global setup and
 * every Electron launch the harness makes refuse to start without that mark, naming the command.
 *
 * The same on every platform: the runner's mark is required everywhere (Windows and macOS have no
 * virtual display, so the runner runs them directly, as CI does). On Linux the run must also be
 * on the private display (`KINETIC_VDISPLAY_ACTIVE`), or the runner must have been told to use
 * the real one (`KINETIC_VDISPLAY=0`, or `=fallback` when the private one failed to start), or it
 * is CI, which has no screen of its own.
 */

/** Why a test window may not open now, or null when it may. */
export function displayProblem(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | null {
  const how =
    "Run them with `npm run test:integration` (add test files after `--` to run only those): it puts their windows on a private virtual display.";
  if (env.KINETIC_TEST_RUNNER !== "1")
    return `integration tests were started without \`npm run test:integration\`, so their windows would open on your screen. ${how}`;
  if (
    platform === "linux" &&
    env.KINETIC_VDISPLAY_ACTIVE !== "1" &&
    env.KINETIC_VDISPLAY_REAL !== "1" &&
    !env.CI
  )
    return `integration tests are not on the private virtual display, so their windows would open on your screen. ${how}`;
  return null;
}

/** Throws `displayProblem`'s reason, if there is one. */
export function assertTestDisplay(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): void {
  const problem = displayProblem(env, platform);
  if (problem) throw new Error(problem);
}
