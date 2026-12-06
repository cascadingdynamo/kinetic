import { defineConfig } from "vitest/config";
import {
  INTEGRATION_HOOK_TIMEOUT_MS,
  INTEGRATION_TIMEOUT_MS,
  UNIT_HOOK_TIMEOUT_MS,
  UNIT_TIMEOUT_MS,
} from "./apps/desktop/test/helpers/test-timeouts.ts";
import DurationSequencer from "./scripts/test/duration-sequencer.ts";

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
          globalSetup: ["scripts/test/teardown-done.ts", "scripts/test/tmp-guard.ts"],
          // why these bounds, and why they live in their own file: test-timeouts.ts
          testTimeout: UNIT_TIMEOUT_MS,
          hookTimeout: UNIT_HOOK_TIMEOUT_MS,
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
          globalSetup: ["scripts/test/teardown-done.ts", "scripts/test/tmp-guard.ts"],
          // why these bounds, and why they live in their own file: test-timeouts.ts
          testTimeout: UNIT_TIMEOUT_MS,
          hookTimeout: UNIT_HOOK_TIMEOUT_MS,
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
            // first, so its teardown runs last: its note says every other teardown ended cleanly
            "scripts/test/teardown-done.ts",
            "scripts/test/tmp-guard.ts",
            "apps/desktop/test/integration/global-setup.ts",
          ],
          // these tests launch Electron and render/encode real frames
          testTimeout: INTEGRATION_TIMEOUT_MS,
          hookTimeout: INTEGRATION_HOOK_TIMEOUT_MS,
        },
      },
    ],
  },
});
