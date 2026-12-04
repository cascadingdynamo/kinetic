/** relativeCost: a latency budget measured against a calibration loop in the same process (#160). */
import { describe, expect, it } from "vitest";
import { calibrationLoop, relativeCost } from "./helpers/relative-time.js";

/** A clock that moves only when the test says, so the helper's arithmetic is checked exactly. */
function scriptedClock() {
  let t = 0;
  return {
    now: () => t,
    spend: (ms: number) => {
      t += ms;
    },
  };
}

describe("relativeCost", () => {
  it("divides the work's best time by the calibration loop's best time", () => {
    const clock = scriptedClock();
    const workTimes = [9, 3, 5]; // the first is a cold run, the others busy and quiet
    const calTimes = [4, 2, 6];
    let w = 0;
    let c = 0;
    const r = relativeCost(
      () => w,
      () => clock.spend(workTimes[w++] as number),
      { rounds: 3, now: clock.now, calibrate: () => clock.spend(calTimes[c++] as number) },
    );
    expect(r).toBe(3 / 2);
    expect([w, c]).toEqual([3, 3]);
  });

  it("leaves the setup out of the time and hands its result to the work", () => {
    const clock = scriptedClock();
    const seen: number[] = [];
    let n = 0;
    const r = relativeCost(
      () => {
        clock.spend(1000);
        return ++n;
      },
      (x) => {
        seen.push(x);
        clock.spend(4);
      },
      { rounds: 2, now: clock.now, calibrate: () => clock.spend(2) },
    );
    expect(r).toBe(2);
    expect(seen).toEqual([1, 2]);
  });

  it("alternates work and calibration, so both see the same load", () => {
    const order: string[] = [];
    relativeCost(
      () => undefined,
      () => order.push("work"),
      { rounds: 3, now: () => order.length, calibrate: () => order.push("cal") },
    );
    expect(order).toEqual(["work", "cal", "work", "cal", "work", "cal"]);
  });

  it("the calibration loop does a fixed amount of work and returns a value (not optimised away)", () => {
    expect(calibrationLoop()).toBe(calibrationLoop());
    expect(calibrationLoop()).toBeGreaterThan(0);
  });
});
