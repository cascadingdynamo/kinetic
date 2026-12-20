import { configDefaults, defineConfig } from "vitest/config";
import {
  INTEGRATION_HOOK_TIMEOUT_MS,
  INTEGRATION_TIMEOUT_MS,
  slowWritesMs,
  UNIT_HOOK_TIMEOUT_MS,
  UNIT_TIMEOUT_MS,
} from "./apps/desktop/test/helpers/test-timeouts.ts";
import DurationSequencer from "./scripts/test/duration-sequencer.ts";
import { integrationFiles, PASS_VAR } from "./scripts/test-shards.mjs";

// the integration runner's pass (#297): the files that run alone, or every other file
const integration = integrationFiles(process.env[PASS_VAR]);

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
          // every run gets its own temp folder; a test that leaves anything there fails the run.
          // Components bundle with a worker built from source (apps/desktop/test/helpers/).
          globalSetup: [
            "scripts/test/teardown-done.ts",
            "scripts/test/tmp-guard.ts",
            "apps/desktop/test/helpers/bundler-worker-build.mjs",
          ],
          setupFiles: ["apps/desktop/test/helpers/bundler-from-source.ts"],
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
          // The runner's memory and platform tests once more on a host that looks like a Windows
          // CI runner (windows-host.ts): a test that leans on the real host's platform or
          // /proc/meminfo instead of injecting them fails here, on every OS. Only files that test
          // the memory logic in process: the lock's own files start real flock and CLI processes
          // whose platform checks are about the real host
          name: "windows-host",
          globalSetup: ["scripts/test/teardown-done.ts", "scripts/test/tmp-guard.ts"],
          setupFiles: ["scripts/test/windows-host.ts"],
          testTimeout: UNIT_TIMEOUT_MS,
          hookTimeout: UNIT_HOOK_TIMEOUT_MS,
          include: [
            "scripts/test/lock-gate-memory.test.ts",
            "scripts/test/test-integration.test.ts",
            "scripts/test/integration-stress.test.ts",
          ],
        },
      },
      {
        test: {
          // The extension API's promises, one file per area (see src/ui/extension-api/index.ts).
          name: "contract",
          globalSetup: [
            "scripts/test/teardown-done.ts",
            "scripts/test/tmp-guard.ts",
            "apps/desktop/test/helpers/bundler-worker-build.mjs",
          ],
          setupFiles: ["apps/desktop/test/helpers/bundler-from-source.ts"],
          // why these bounds, and why they live in their own file: test-timeouts.ts
          testTimeout: UNIT_TIMEOUT_MS,
          hookTimeout: UNIT_HOOK_TIMEOUT_MS,
          include: ["apps/desktop/test/contract/**/*.contract.test.ts"],
        },
      },
      {
        test: {
          name: "integration",
          include: integration.include,
          exclude: [...configDefaults.exclude, ...integration.exclude],
          passWithNoTests: true,
          // test-gate-setup marks each test's end, so a timed-out body's late input is refused (test-gate.ts);
          // lock-gate makes each file ask the runner before it starts: the heavy lock's boundary (#176)
          // files-ran notes each file that starts, for the runner's check that a filter found one
          setupFiles: [
            "apps/desktop/test/integration/files-ran.ts",
            "apps/desktop/test/integration/test-gate-setup.ts",
            "apps/desktop/test/integration/lock-gate.ts",
            "apps/desktop/test/integration/test-profile-setup.ts",
          ],
          // builds the desktop bundles once, before the files run in parallel
          globalSetup: [
            // first, so its teardown runs last: its note says every other teardown ended cleanly
            "scripts/test/teardown-done.ts",
            "scripts/test/tmp-guard.ts",
            "apps/desktop/test/integration/global-setup.ts",
          ],
          // these tests launch Electron and render/encode real frames
          // in the slow-disk mode (KINETIC_SLOW_IO), room for the six edits a plain test makes
          testTimeout:
            INTEGRATION_TIMEOUT_MS + slowWritesMs(6, Number(process.env.KINETIC_SLOW_IO || 0)),
          hookTimeout: INTEGRATION_HOOK_TIMEOUT_MS,
        },
      },
    ],
  },
});
