/**
 * A launch that arrives while the app is ending (#147): the old process holds the single-instance
 * lock until it exits, so the new launch hands its folder over and quits. The old one parks it
 * and, as it exits, starts Kinetic again with it (the new run starts only once this one has
 * exited, so two processes never write the same settings file); if the app runs on after all,
 * it opens it itself.
 */
import { describe, expect, it, vi } from "vitest";
import { laterLaunches } from "../../src/main/later-launch.js";
import { laterLaunchPlan } from "../../src/main/restart.js";

const make = () => {
  const open = vi.fn();
  const relaunch = vi.fn();
  return { open, relaunch, l: laterLaunches({ open, relaunch }) };
};

describe("laterLaunches", () => {
  it("a launch while the app runs opens its folder at once (the usual hand-over)", () => {
    const { open, relaunch, l } = make();
    l.arrived("/p/a");
    expect(open).toHaveBeenCalledWith("/p/a");
    expect(relaunch).not.toHaveBeenCalled();
  });

  it("a launch during the ending is parked, then started again as the app exits", () => {
    const { open, relaunch, l } = make();
    l.ending();
    l.arrived("/p/a");
    expect(open).not.toHaveBeenCalled();
    expect(relaunch).not.toHaveBeenCalled();
    l.exiting();
    expect(relaunch).toHaveBeenCalledTimes(1);
    expect(relaunch).toHaveBeenCalledWith("/p/a");
    // once only (each relaunch is one more process)
    l.exiting();
    expect(relaunch).toHaveBeenCalledTimes(1);
  });

  it("a launch with no folder is started again with none (the next run opens the last project)", () => {
    const { relaunch, l } = make();
    l.ending();
    l.arrived(undefined);
    l.exiting();
    expect(relaunch).toHaveBeenCalledWith(undefined);
  });

  it("several launches during the ending: the latest one wins", () => {
    const { relaunch, l } = make();
    l.ending();
    l.arrived("/p/a");
    l.arrived("/p/b");
    l.exiting();
    expect(relaunch.mock.calls).toEqual([["/p/b"]]);
  });

  it("no launch during the ending: the exit starts nothing", () => {
    const { relaunch, l } = make();
    l.ending();
    l.exiting();
    expect(relaunch).not.toHaveBeenCalled();
  });

  it("the app runs on after all (a question cancelled the quit): it opens the parked folder itself", () => {
    const { open, relaunch, l } = make();
    l.ending();
    l.arrived("/p/a");
    l.runOn();
    expect(open).toHaveBeenCalledWith("/p/a");
    // and the next launch is the usual hand-over again
    l.arrived("/p/b");
    expect(open).toHaveBeenLastCalledWith("/p/b");
    l.exiting();
    expect(relaunch).not.toHaveBeenCalled();
  });

  it("a launch that comes after the exit was told is started again at once", () => {
    const { relaunch, l } = make();
    l.ending();
    l.exiting();
    l.arrived("/p/late");
    expect(relaunch).toHaveBeenCalledWith("/p/late");
  });
});

describe("laterLaunchPlan", () => {
  const base = {
    execPath: "/opt/Kinetic/kinetic",
    defaultApp: false,
    isPackaged: true,
    env: {} as NodeJS.ProcessEnv,
    platform: "linux" as NodeJS.Platform,
  };

  it("starts this executable again with the launch's folder", () => {
    expect(
      laterLaunchPlan({ ...base, argv: ["/opt/Kinetic/kinetic", "--no-sandbox", "/old"] }, "/new"),
    ).toEqual({ by: "self", execPath: "/opt/Kinetic/kinetic", args: ["--no-sandbox", "/new"] });
  });

  it("no folder: no argument", () => {
    expect(laterLaunchPlan({ ...base, argv: ["/opt/Kinetic/kinetic"] }, undefined)).toEqual({
      by: "self",
      execPath: "/opt/Kinetic/kinetic",
      args: [],
    });
  });

  it("starts itself even under the dev wrapper (the wrapper restarts only its own run, without the folder)", () => {
    expect(
      laterLaunchPlan(
        {
          ...base,
          isPackaged: false,
          defaultApp: true,
          execPath: "electron",
          env: { KINETIC_RESTART_BY_PARENT: "1" },
          argv: ["electron", "main.cjs"],
        },
        "/new",
      ),
    ).toEqual({ by: "self", execPath: "electron", args: ["main.cjs", "/new"] });
  });

  it("an AppImage: the AppImage file with the folder", () => {
    expect(
      laterLaunchPlan(
        { ...base, env: { APPIMAGE: "/home/me/K.AppImage" }, argv: ["/tmp/.mount/kinetic"] },
        "/new",
      ),
    ).toEqual({ by: "self", execPath: "/home/me/K.AppImage", args: ["/new"] });
  });
});
