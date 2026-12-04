/**
 * No integration test window on the real screen (issue #154): the integration tests refuse to
 * start unless `npm run test:integration` started them (display-guard.ts).
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { displayProblem } from "../integration/display-guard.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const RUNNER = { KINETIC_TEST_RUNNER: "1" };

describe("displayProblem", () => {
  it("started without the runner: refuses, naming npm run test:integration, on every platform", () => {
    for (const platform of ["linux", "win32", "darwin"] as const)
      expect(displayProblem({}, platform)).toMatch(/without `npm run test:integration`/);
  });

  it("on Linux, the runner's run must be on the private display, or the real one asked for, or CI", () => {
    expect(displayProblem(RUNNER, "linux")).toMatch(/not on the private virtual display/);
    expect(displayProblem({ ...RUNNER, KINETIC_VDISPLAY_ACTIVE: "1" }, "linux")).toBeNull();
    expect(displayProblem({ ...RUNNER, KINETIC_VDISPLAY_REAL: "1" }, "linux")).toBeNull();
    expect(displayProblem({ ...RUNNER, CI: "true" }, "linux")).toBeNull();
    // an inherited display mark alone does not do: the runner's mark is needed too
    expect(displayProblem({ KINETIC_VDISPLAY_ACTIVE: "1" }, "linux")).toMatch(/without/);
  });

  it("Windows and macOS have no virtual display: the runner's mark is enough", () => {
    expect(displayProblem(RUNNER, "win32")).toBeNull();
    expect(displayProblem(RUNNER, "darwin")).toBeNull();
  });
});

describe("vitest started directly on the integration tests", () => {
  it("fails fast, before any build or window, naming npm run test:integration", () => {
    const require = createRequire(import.meta.url);
    const pkg = require.resolve("vitest/package.json");
    const bin = join(dirname(pkg), require(pkg).bin.vitest);
    const {
      KINETIC_TEST_RUNNER: _r,
      KINETIC_VDISPLAY_ACTIVE: _a,
      KINETIC_VDISPLAY_REAL: _v,
      CI: _ci,
      ...env
    } = process.env;
    const t = Date.now();
    const run = spawnSync(
      process.execPath,
      [bin, "run", "--project", "integration", "apps/desktop/test/integration/app-shell.test.ts"],
      { cwd: ROOT, env, encoding: "utf8", timeout: 60_000 },
    );
    expect(run.status).not.toBe(0);
    expect(`${run.stdout}${run.stderr}`).toMatch(/npm run test:integration/);
    // nothing was built or launched: it stopped in the global setup
    expect(Date.now() - t).toBeLessThan(30_000);
  }, 60_000);
});
