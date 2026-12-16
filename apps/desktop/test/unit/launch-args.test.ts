import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  parseLaunch,
  reportedAppVersion,
  slowIoMs,
  testHooksEnabled,
  userArgs,
  userDataFromEnv,
  userPath,
} from "../../src/main/launch-args.js";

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

describe("userArgs", () => {
  // The AppImage's AppRun runs `kinetic --no-sandbox "$@"` where the sandbox is blocked (Ubuntu
  // 24.04), and Electron keeps that switch in process.argv.
  it("drops the --no-sandbox a launcher puts in front", () => {
    expect(userArgs(["--no-sandbox"])).toEqual([]);
    expect(userArgs(["--no-sandbox", "export", "d", "--out", "o.mp4"])).toEqual([
      "export",
      "d",
      "--out",
      "o.mp4",
    ]);
    expect(parseLaunch(userArgs(["--no-sandbox"]))).toEqual({ mode: "window" });
  });
  it("keeps everything else", () => {
    expect(userArgs([])).toEqual([]);
    expect(userArgs(["--json"])).toEqual(["--json"]);
    expect(userArgs(["validate", "--no-sandbox"])).toEqual(["validate", "--no-sandbox"]);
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

describe("slowIoMs", () => {
  it("reads KINETIC_SLOW_IO in an unpackaged build only", () => {
    expect(slowIoMs({ KINETIC_SLOW_IO: "400" }, false)).toBe(400);
    expect(slowIoMs({ KINETIC_SLOW_IO: "400" }, true)).toBe(0);
  });
  it("is 0 for anything but a positive integer", () => {
    for (const v of ["abc", "-5", "0", "1.5", ""])
      expect(slowIoMs({ KINETIC_SLOW_IO: v }, false)).toBe(0);
    expect(slowIoMs({}, false)).toBe(0);
  });
  it("caps at 5000", () => {
    expect(slowIoMs({ KINETIC_SLOW_IO: "99999" }, false)).toBe(5000);
  });
});

describe("the profile folder (KINETIC_USER_DATA)", () => {
  it("is absolute, as a path the user gives a command: against where npm was run under `npm run cli`", () => {
    const npm = { npm_lifecycle_event: "cli", INIT_CWD: resolve("/from") };
    expect(userPath("a", {}, resolve("/here"))).toBe(resolve("/here/a"));
    expect(userPath("a", npm, resolve("/here"))).toBe(resolve("/from/a"));
    expect(userPath(resolve("/abs"), npm, resolve("/here"))).toBe(resolve("/abs"));
    expect(userDataFromEnv({ KINETIC_USER_DATA: "p", ...npm }, resolve("/here"))).toBe(
      resolve("/from/p"),
    );
    // the shell expands ~, not Kinetic: unexpanded it is a folder of that name
    expect(userDataFromEnv({ KINETIC_USER_DATA: "~/p" }, resolve("/here"))).toBe(
      resolve("/here/~/p"),
    );
    expect(userDataFromEnv({})).toBeUndefined();
    expect(userDataFromEnv({ KINETIC_USER_DATA: "" })).toBeUndefined();
  });
});
