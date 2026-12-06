/**
 * The integration harness's hang guards (electron-harness.ts), in one place: each must end what
 * it guards, by name, before the test runner's own timeouts (`INTEGRATION_TIMEOUT_MS`,
 * `INTEGRATION_HOOK_TIMEOUT_MS`) end the test unnamed. A unit test checks every guard against
 * them on each platform and disk mode (test/unit/hang-guards.test.ts), so a longer app bound
 * can't push a guard past them unseen.
 */
import { slowIoMs } from "../../src/main/launch-args.js";
import { endingBoundMs, TEST_HIDDEN_WAIT_MS } from "../../src/main/store-flush.js";

/** A launch that never says ready ("driver did not start"). */
export const DRIVER_START_MS = 30_000;
/** How long an app's other processes may outlive its browser process after a quit. */
export const PROCESSES_GONE_MS = 10_000;
/** A second launch that never hands its folder over and exits (`launchSecond`). */
export const SECOND_LAUNCH_MS = 20_000;
/** The process's own exit after its ending is done. */
export const EXIT_MS = 3000;

/** The slow-disk delays the test runs use: none, and the CI's slow-disk entries (ci.yml). */
export const SLOW_IO_MODES = [0, 400] as const;

/**
 * A quit's hang guard (the test's own quit, a closed window, a signal): the app's whole ending
 * under the test driver (`endingBoundMs` on `TEST_HIDDEN_WAIT_MS`, longer on a slow disk and on
 * Windows), then the exit.
 */
export function quitHangGuardMs(
  slowMs: number,
  platform: NodeJS.Platform = process.platform,
): number {
  return endingBoundMs(slowMs, platform, TEST_HIDDEN_WAIT_MS) + EXIT_MS;
}

/** `quitHangGuardMs` for an app started with `env`. */
export function quitHangGuardFor(env: NodeJS.ProcessEnv): number {
  return quitHangGuardMs(slowIoMs(env, false));
}

/**
 * A test's quit fails when a settings write outlived the shown bound (it waited on, hidden):
 * on a normal disk that is a bug to see. Not on a slow disk: the slow-disk mode and the Windows CI
 * runners (their VM disk stalls a write for seconds, #165) get the longer wait, and the note is
 * printed instead.
 */
export function outlivedIsFailure(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean {
  return !(slowIoMs(env, false) > 0 || (platform === "win32" && !!env.CI));
}
