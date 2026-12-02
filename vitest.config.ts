import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      {
        test: {
          name: "unit",
          // every run gets its own temp folder; a test that leaves anything there fails the run
          globalSetup: ["scripts/test/tmp-guard.ts"],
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
          include: ["apps/desktop/test/contract/**/*.contract.test.ts"],
        },
      },
      {
        test: {
          name: "integration",
          include: ["apps/desktop/test/integration/**/*.test.ts"],
          passWithNoTests: true,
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
