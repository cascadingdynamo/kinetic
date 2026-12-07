/**
 * A launch that arrives while the app is ending (#147): the old process holds the single-instance
 * lock until it exits, so the new launch hands its folder over and quits. A launch during the
 * ending turns it back (the window shows, the app runs on, the folder opens then); once the app
 * will exit whatever comes (`aboutToExit`), or the system asked it to end, a launch is only said.
 */
import { describe, expect, it, vi } from "vitest";
import { laterLaunches } from "../../src/main/later-launch.js";

const make = (canTurnBack?: () => boolean) => {
  const open = vi.fn();
  const turnBack = vi.fn();
  const lost = vi.fn();
  return {
    open,
    turnBack,
    lost,
    l: laterLaunches({ open, turnBack, lost, ...(canTurnBack ? { canTurnBack } : {}) }),
  };
};

describe("laterLaunches", () => {
  it("a launch while the app runs opens its folder at once (the usual hand-over)", () => {
    const { open, turnBack, l } = make();
    l.arrived("/p/a");
    expect(open).toHaveBeenCalledWith("/p/a");
    expect(turnBack).not.toHaveBeenCalled();
    expect(l.turnedBack()).toBe(false);
  });

  it("a launch during the ending turns it back at once; its folder opens when the app runs on", () => {
    const { open, turnBack, lost, l } = make();
    l.ending();
    l.arrived("/p/a");
    expect(turnBack).toHaveBeenCalledTimes(1);
    expect(l.turnedBack()).toBe(true);
    // not opened in an app still ending
    expect(open).not.toHaveBeenCalled();
    l.runOn();
    expect(open).toHaveBeenCalledWith("/p/a");
    expect(l.turnedBack()).toBe(false);
    expect(lost).not.toHaveBeenCalled();
  });

  it("several launches during the ending: one turn back, and the latest folder opens", () => {
    const { open, turnBack, l } = make();
    l.ending();
    l.arrived("/p/a");
    l.arrived("/p/b");
    expect(turnBack).toHaveBeenCalledTimes(1);
    l.runOn();
    expect(open.mock.calls).toEqual([["/p/b"]]);
  });

  it("a launch with no folder still turns the ending back (the window comes back as it was)", () => {
    const { open, turnBack, l } = make();
    l.ending();
    l.arrived(undefined);
    expect(turnBack).toHaveBeenCalledTimes(1);
    l.runOn();
    expect(open).toHaveBeenCalledWith(undefined);
  });

  it("a launch with no folder after one with a folder keeps that folder: it opens when the app runs on", () => {
    const { open, turnBack, l } = make();
    l.ending();
    l.arrived("/p/a");
    l.arrived(undefined);
    expect(turnBack).toHaveBeenCalledTimes(1);
    l.runOn();
    expect(open.mock.calls).toEqual([["/p/a"]]);
  });

  it("a launch with a folder after one without: its folder opens", () => {
    const { open, l } = make();
    l.ending();
    l.arrived(undefined);
    l.arrived("/p/b");
    l.runOn();
    expect(open.mock.calls).toEqual([["/p/b"]]);
  });

  it("no launch during the ending: it is not turned back, and nothing opens when it runs on", () => {
    const { open, turnBack, l } = make();
    l.ending();
    expect(l.turnedBack()).toBe(false);
    l.runOn();
    expect(open).not.toHaveBeenCalled();
    expect(turnBack).not.toHaveBeenCalled();
  });

  it("after the point of no return a launch is only said, never opened or turned back", () => {
    const { open, turnBack, lost, l } = make();
    l.ending();
    l.aboutToExit();
    l.arrived("/p/late");
    expect(lost).toHaveBeenCalledWith("/p/late");
    expect(turnBack).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("a turn back that came just before the point of no return (a restart past its relaunch) is said", () => {
    const { open, lost, l } = make();
    l.ending();
    l.arrived("/p/a");
    l.aboutToExit();
    expect(lost).toHaveBeenCalledWith("/p/a");
    expect(open).not.toHaveBeenCalled();
  });

  it("the point of no return before the ending (the test driver's quit) holds through it", () => {
    const { turnBack, lost, l } = make();
    l.aboutToExit();
    l.ending();
    l.arrived("/p/a");
    expect(turnBack).not.toHaveBeenCalled();
    expect(lost).toHaveBeenCalledWith("/p/a");
  });

  it("a system quit can't be turned back: the launch is said", () => {
    let system = false;
    const { turnBack, lost, l } = make(() => !system);
    l.ending();
    system = true;
    l.arrived("/p/a");
    expect(turnBack).not.toHaveBeenCalled();
    expect(lost).toHaveBeenCalledWith("/p/a");
  });

  it("after running on (a failed relaunch, say) launches open at once again", () => {
    const { open, l } = make();
    l.ending();
    l.aboutToExit();
    l.runOn();
    l.arrived("/p/b");
    expect(open).toHaveBeenCalledWith("/p/b");
  });
});
