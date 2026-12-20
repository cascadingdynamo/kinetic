/**
 * What a launch opens (`projectAtStart`): a folder the launch was given always; otherwise the
 * last project only when the user's "When Kinetic Starts" setting says so, or "Restart now"
 * asked for it, and never right after a crash (the crash dialog offers it instead).
 */
import { describe, expect, it } from "vitest";
import { projectAtStart } from "../../src/main/start-project.js";
import { coreSetting, START_WITH_ID } from "../../src/shared/settings/core.js";

const LAST = "/p/last";
const GIVEN = "/p/given";

describe("projectAtStart", () => {
  it("the setting defaults to the start screen", () => {
    expect(coreSetting(START_WITH_ID, "enum").default).toBe("startScreen");
  });

  for (const startWith of ["startScreen", "lastProject"]) {
    for (const crashed of [false, true])
      for (const restarting of [false, true])
        it(`a given folder opens (setting ${startWith}, crashed ${crashed}, restart ${restarting})`, () => {
          expect(
            projectAtStart({
              folder: GIVEN,
              startWith,
              lastProject: LAST,
              crashed,
              restarting,
            }),
          ).toEqual({ folder: GIVEN, restore: false });
        });
  }

  it("start screen: no folder opens nothing", () => {
    expect(
      projectAtStart({
        startWith: "startScreen",
        lastProject: LAST,
        crashed: false,
        restarting: false,
      }),
    ).toBeUndefined();
  });

  it("last project: no folder reopens it with its layout", () => {
    expect(
      projectAtStart({
        startWith: "lastProject",
        lastProject: LAST,
        crashed: false,
        restarting: false,
      }),
    ).toEqual({ folder: LAST, restore: true });
  });

  it("a restart reopens the last project whatever the setting", () => {
    expect(
      projectAtStart({
        startWith: "startScreen",
        lastProject: LAST,
        crashed: false,
        restarting: true,
      }),
    ).toEqual({ folder: LAST, restore: true });
  });

  it("after a crash nothing opens: the crash dialog offers the project", () => {
    for (const startWith of ["startScreen", "lastProject"])
      expect(
        projectAtStart({
          startWith,
          lastProject: LAST,
          crashed: true,
          restarting: true,
        }),
      ).toBeUndefined();
  });

  it("no last project: nothing opens", () => {
    expect(
      projectAtStart({
        startWith: "lastProject",
        crashed: false,
        restarting: true,
      }),
    ).toBeUndefined();
  });
});
