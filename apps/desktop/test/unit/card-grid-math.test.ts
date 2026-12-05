/** The CardPicker's grid: where a key moves the focus, and how many rows its box shows. */
import { describe, expect, it } from "vitest";
import {
  CARD_COLUMNS,
  nextIndex,
  viewportGaps,
  viewportRows,
} from "../../src/ui/look/kit/card-grid-math.js";

describe("card grid keys", () => {
  it("Left and Right move one card and wrap", () => {
    expect(nextIndex("ArrowRight", 2, 30, 3)).toBe(3);
    expect(nextIndex("ArrowRight", 29, 30, 3)).toBe(0);
    expect(nextIndex("ArrowLeft", 0, 30, 3)).toBe(29);
  });

  it("Up and Down move one row and stay put past the ends", () => {
    expect(nextIndex("ArrowDown", 1, 30, 3)).toBe(4);
    expect(nextIndex("ArrowDown", 28, 30, 3)).toBe(28);
    expect(nextIndex("ArrowUp", 4, 30, 3)).toBe(1);
    expect(nextIndex("ArrowUp", 1, 30, 3)).toBe(1);
    expect(nextIndex("ArrowDown", 0, 2, 3)).toBe(0);
  });

  it("Home and End go to the first and last card", () => {
    expect(nextIndex("Home", 17, 30, 3)).toBe(0);
    expect(nextIndex("End", 3, 30, 3)).toBe(29);
  });
});

describe("card grid height", () => {
  it("is the rows needed, at most two and a half, at least one", () => {
    expect(viewportRows(2, 3)).toBe(1);
    expect(viewportRows(6, 3)).toBe(2);
    expect(viewportRows(7, 3)).toBe(2.5);
    expect(viewportRows(30, 3)).toBe(2.5);
    expect(viewportRows(0, 3)).toBe(1);
  });

  it("holds a gap between each pair of rows it shows (a half row has the gap above it)", () => {
    expect(viewportGaps(1)).toBe(0);
    expect(viewportGaps(2)).toBe(1);
    expect(viewportGaps(2.5)).toBe(2);
  });

  it("has three columns, from one constant", () => {
    expect(CARD_COLUMNS).toBe(3);
  });
});
