import { describe, expect, it } from "vitest";
import { isDropping, nextFrame } from "../../src/ui/panels/preview/clock.js";

const base = { startFrame: 0, startMs: 1000, fps: 30, speed: 1, duration: 450, loop: false };

describe("playback clock", () => {
  it("nextFrame at 30 fps after 1000 ms from frame 0 → 30", () => {
    expect(nextFrame({ ...base, nowMs: 2000 })).toEqual({ frame: 30, ended: false });
  });

  it("speed 2 → 60", () => {
    expect(nextFrame({ ...base, speed: 2, nowMs: 2000 }).frame).toBe(60);
  });

  it("speed -1 from 30 after 500 ms → 15", () => {
    expect(nextFrame({ ...base, startFrame: 30, speed: -1, nowMs: 1500 })).toEqual({
      frame: 15,
      ended: false,
    });
  });

  it("loop wraps at duration", () => {
    // 440 + 30 = 470 → 20 with a 450-frame project
    expect(nextFrame({ ...base, startFrame: 440, loop: true, nowMs: 2000 })).toEqual({
      frame: 20,
      ended: false,
    });
    // backwards wraps to the end
    expect(nextFrame({ ...base, startFrame: 10, speed: -1, loop: true, nowMs: 2000 }).frame).toBe(
      430,
    );
  });

  it("with a range (Task 38): loop wraps inside it, either way", () => {
    const range = { from: 100, to: 129 }; // 30 frames
    // 120 + 30 = 150 → 120 again
    expect(nextFrame({ ...base, range, startFrame: 120, loop: true, nowMs: 2000 })).toEqual({
      frame: 120,
      ended: false,
    });
    // 110 - 30 = 80 → 110
    expect(
      nextFrame({ ...base, range, startFrame: 110, speed: -1, loop: true, nowMs: 2000 }).frame,
    ).toBe(110);
  });

  it("with a range and no loop: ends at its out point (backwards: its in point)", () => {
    const range = { from: 100, to: 129 };
    expect(nextFrame({ ...base, range, startFrame: 120, nowMs: 2000 })).toEqual({
      frame: 129,
      ended: true,
    });
    expect(nextFrame({ ...base, range, startFrame: 110, speed: -1, nowMs: 2000 })).toEqual({
      frame: 100,
      ended: true,
    });
    expect(nextFrame({ ...base, range, startFrame: 100, nowMs: 1500 })).toEqual({
      frame: 115,
      ended: false,
    });
  });

  it("no loop → ended at duration-1", () => {
    expect(nextFrame({ ...base, startFrame: 440, nowMs: 2000 })).toEqual({
      frame: 449,
      ended: true,
    });
    expect(nextFrame({ ...base, startFrame: 10, speed: -1, nowMs: 2000 })).toEqual({
      frame: 0,
      ended: true,
    });
  });

  it("a frame part-way is not shown early, and time before the start stays put", () => {
    expect(nextFrame({ ...base, nowMs: 1033 }).frame).toBe(0);
    expect(nextFrame({ ...base, nowMs: 1034 }).frame).toBe(1);
    expect(nextFrame({ ...base, startFrame: 5, nowMs: 500 }).frame).toBe(5);
  });

  it("isDropping(10, 8) true, (10, 9) false", () => {
    expect(isDropping(10, 8)).toBe(true);
    expect(isDropping(10, 9)).toBe(false);
    expect(isDropping(10, 10)).toBe(false);
    expect(isDropping(8, 10)).toBe(true);
  });
});
