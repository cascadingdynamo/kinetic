import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseLaunch, reportedAppVersion, testHooksEnabled } from "../../src/main/launch-args.js";

const here = resolve(import.meta.dirname);

describe("parseLaunch", () => {
  it("no arguments starts the window app", () => {
    expect(parseLaunch([])).toEqual({ mode: "window" });
  });
  it("a command name runs the CLI, even when a folder of that name exists", () => {
    expect(parseLaunch(["validate", "x"], here)).toEqual({ mode: "cli" });
    expect(parseLaunch(["help"], here)).toEqual({ mode: "cli" });
  });
  it("an existing directory opens the window app with that folder", () => {
    expect(parseLaunch([".."], here)).toEqual({ mode: "window", folder: resolve(here, "..") });
  });
  it("anything else goes to the CLI (which reports the usage error)", () => {
    expect(parseLaunch(["nonsense-xyz"], here)).toEqual({ mode: "cli" });
    expect(parseLaunch(["--json"], here)).toEqual({ mode: "cli" });
  });
});

describe("testHooksEnabled", () => {
  it("KINETIC_TEST_HOOKS=1 turns the test handles on in a dev build only", () => {
    expect(testHooksEnabled({ KINETIC_TEST_HOOKS: "1" }, false)).toBe(true);
    expect(testHooksEnabled({ KINETIC_TEST_HOOKS: "1" }, true)).toBe(false);
    expect(testHooksEnabled({}, false)).toBe(false);
    expect(testHooksEnabled({ KINETIC_TEST_HOOKS: "0" }, false)).toBe(false);
  });
});

describe("reportedAppVersion", () => {
  const env = { KINETIC_TEST_APP_VERSION: "0.0.0-test" };
  it("KINETIC_TEST_APP_VERSION replaces the built version only with test hooks on, unpackaged", () => {
    expect(reportedAppVersion("0.5.0", env, true, false)).toBe("0.0.0-test");
  });
  it("is ignored without test hooks (a normal launch)", () => {
    expect(reportedAppVersion("0.5.0", env, false, false)).toBe("0.5.0");
  });
  it("is ignored in a packaged build, even with test hooks asked for", () => {
    expect(reportedAppVersion("0.5.0", env, true, true)).toBe("0.5.0");
  });
  it("is ignored when unset or empty", () => {
    expect(reportedAppVersion("0.5.0", {}, true, false)).toBe("0.5.0");
    expect(reportedAppVersion("0.5.0", { KINETIC_TEST_APP_VERSION: "" }, true, false)).toBe(
      "0.5.0",
    );
  });
});
