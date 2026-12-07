/** relativeCost: a latency budget measured against a calibration loop in the same process (#160). */
import { describe, expect, it } from "vitest";
import {
  CALIBRATION_DECK_MS,
  CALIBRATION_NODE_MAJOR,
  calibrationLoop,
  relativeCost,
} from "./helpers/relative-time.js";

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
  it("is the median of each round's work time over the calibration right after it", () => {
    const clock = scriptedClock();
    // round ratios 3, 1.5, 2 (a busy round slows both halves alike, so its ratio holds)
    const workTimes = [9, 3, 4];
    const calTimes = [3, 2, 2];
    let w = 0;
    let c = 0;
    const r = relativeCost(
      () => w,
      () => clock.spend(workTimes[w++] as number),
      {
        rounds: 3,
        warmUp: 0,
        now: clock.now,
        calibrate: () => clock.spend(calTimes[c++] as number),
      },
    );
    expect(r).toBe(2);
    expect([w, c]).toEqual([3, 3]);
  });

  it("runs the warm-up rounds first and leaves them out", () => {
    const clock = scriptedClock();
    const workTimes = [50, 50, 2, 2, 2]; // two cold rounds, then the compiled code
    let w = 0;
    const r = relativeCost(
      () => undefined,
      () => clock.spend(workTimes[w++] as number),
      { rounds: 3, warmUp: 2, now: clock.now, calibrate: () => clock.spend(1) },
    );
    expect(r).toBe(2);
    expect(w).toBe(5);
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
      { rounds: 2, warmUp: 1, now: clock.now, calibrate: () => clock.spend(2) },
    );
    expect(r).toBe(2);
    expect(seen).toEqual([1, 2, 3]);
  });

  it("alternates work and calibration, so both halves of a round see the same load", () => {
    const order: string[] = [];
    relativeCost(
      () => undefined,
      () => order.push("work"),
      { rounds: 2, warmUp: 1, now: () => order.length, calibrate: () => order.push("cal") },
    );
    expect(order).toEqual(["work", "cal", "work", "cal", "work", "cal"]);
  });

  it("the calibration loop does a fixed amount of work and returns a value (not optimised away)", () => {
    expect(calibrationLoop()).toBe(calibrationLoop());
    expect(calibrationLoop()).toBeGreaterThan(0);
  });
});

describe("the calibration loop's Steam Deck time", () => {
  // A millisecond budget is turned into loops with CALIBRATION_DECK_MS. It was measured under one
  // Node major: another engine runs the loop at another speed (Node 26 runs it in about 6 ms, not
  // the 15 once recorded), and every budget would silently mean something else. Re-measure it
  // on a Steam Deck, then change both constants.
  it("was measured under the Node major that runs the tests", () => {
    expect(Number(process.versions.node.split(".")[0])).toBe(CALIBRATION_NODE_MAJOR);
    expect(CALIBRATION_DECK_MS).toBeGreaterThan(0);
  });
});
