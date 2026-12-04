import { defineConfig } from "vitest/config";
import DurationSequencer from "./scripts/test/duration-sequencer.ts";

/**
 * The unit tests' time bound. Several make throwaway git repos and spawn git dozens of times; on
 * Windows a process start costs several times what it does on Linux, and on the CI runner the
 * size report's test took 2.9 s in one run and over vitest's 5 s default in the next. The bound
 * only catches a hung test, so Windows gets more room instead of a flaky failure.
 */
const UNIT_TIMEOUT_MS = process.platform === "win32" ? 20_000 : 5000;

export default defineConfig({
  test: {
    // a run of the integration project starts its heaviest files first (issue #179); other
    // projects keep vitest's order (the sequencer is a root setting)
    sequence: { sequencer: DurationSequencer },
    passWithNoTests: true,
    projects: [
      {
        test: {
          name: "unit",
          // every run gets its own temp folder; a test that leaves anything there fails the run
          globalSetup: ["scripts/test/tmp-guard.ts"],
          testTimeout: UNIT_TIMEOUT_MS,
          include: [
            "packages/*/test/**/*.test.ts",
            "apps/desktop/test/unit/**/*.test.ts",
            "scripts/**/test/**/*.test.ts",
          ],
          passWithNoTests: true,
        },
      },
      {
        test: {
          // The extension API's promises, one file per area (see src/ui/extension-api/index.ts).
          name: "contract",
          globalSetup: ["scripts/test/tmp-guard.ts"],
          testTimeout: UNIT_TIMEOUT_MS,
          include: ["apps/desktop/test/contract/**/*.contract.test.ts"],
        },
      },
      {
        test: {
          name: "integration",
          include: ["apps/desktop/test/integration/**/*.test.ts"],
          passWithNoTests: true,
          // test-gate-setup marks each test's end, so a timed-out body's late input is refused (test-gate.ts);
          // lock-gate makes each file ask the runner before it starts: the heavy lock's boundary (#176)
          setupFiles: [
            "apps/desktop/test/integration/test-gate-setup.ts",
            "apps/desktop/test/integration/lock-gate.ts",
          ],
          // builds the desktop bundles once, before the files run in parallel
          globalSetup: [
            "scripts/test/tmp-guard.ts",
            "apps/desktop/test/integration/global-setup.ts",
          ],
          // these tests launch Electron and render/encode real frames
          testTimeout: 60000,
          hookTimeout: 60000,
        },
      },
    ],
  },
});
