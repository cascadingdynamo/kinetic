import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      {
        test: {
          name: "unit",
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
          name: "integration",
          include: ["apps/desktop/test/integration/**/*.test.ts"],
          passWithNoTests: true,
          // these tests launch Electron and render/encode real frames
          testTimeout: 60000,
          hookTimeout: 60000,
        },
      },
    ],
  },
});
