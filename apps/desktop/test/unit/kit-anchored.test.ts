/**
 * use-anchored.ts: a floating bubble hides when its anchor is scrolled wholly out of what its
 * scroll containers show, and stays while the anchor is only partly clipped. The real-window
 * guard is in app-kit-snapshots.test.ts ("floating tips follow their anchor").
 */
import { describe, expect, it } from "vitest";
import { anchoredStyle, clippedOut } from "../../src/ui/look/kit/use-anchored.js";

const box = (left: number, top: number, right: number, bottom: number) => ({
  left,
  top,
  right,
  bottom,
});
const list = box(0, 100, 300, 300);

describe("a tip hides when its anchor is clipped out of view", () => {
  it("an anchor wholly above, below or beside the shown area is clipped out", () => {
    expect(clippedOut(box(10, 60, 200, 100), [list])).toBe(true);
    expect(clippedOut(box(10, 300, 200, 328), [list])).toBe(true);
    expect(clippedOut(box(300, 150, 400, 178), [list])).toBe(true);
  });
  it("an anchor only partly clipped keeps its tip", () => {
    expect(clippedOut(box(10, 90, 200, 118), [list])).toBe(false);
    expect(clippedOut(box(10, 290, 200, 318), [list])).toBe(false);
  });
  it("any one clipping container hides it (nested scroll areas)", () => {
    expect(clippedOut(box(10, 150, 200, 178), [list, box(0, 0, 300, 140)])).toBe(true);
    expect(clippedOut(box(10, 150, 200, 178), [])).toBe(false);
  });
  it("hidden keeps its place and hides by visibility, so nothing moves", () => {
    expect(anchoredStyle({ left: 5, top: 7, hidden: true })).toEqual({
      left: 5,
      top: 7,
      visibility: "hidden",
    });
    expect(anchoredStyle({ left: 5, top: 7, hidden: false })).toEqual({ left: 5, top: 7 });
    expect(anchoredStyle(null).visibility).toBe("hidden");
  });
});
