/** Which tabs a narrow strip shows (#93): whole tabs only, the shown tab always, in strip order. */
import { describe, expect, it } from "vitest";
import { fitTabs } from "../../src/ui/layout/tab-fit.js";

const shown = (widths: number[], active: number, room: number, more = 30) =>
  fitTabs({ widths, active, room, more })
    .map((s, i) => (s ? i : -1))
    .filter((i) => i >= 0);

describe("fitTabs", () => {
  it("shows every tab when they all fit, with no room kept for the button", () => {
    expect(shown([100, 100, 100], 0, 300)).toEqual([0, 1, 2]);
    expect(shown([100, 100, 100], 2, 300.4)).toEqual([0, 1, 2]);
  });

  it("an empty strip shows nothing", () => {
    expect(fitTabs({ widths: [], active: -1, room: 100, more: 30 })).toEqual([]);
  });

  it("once one tab is hidden, the tabs keep clear of the button", () => {
    // 300 do not fit in 299; with the button (30) the room is 269: two tabs of 100
    expect(shown([100, 100, 100], 0, 299)).toEqual([0, 1]);
    // exactly the room left beside the button still fits
    expect(shown([100, 100, 100], 0, 230)).toEqual([0, 1]);
    expect(shown([100, 100, 100], 0, 229)).toEqual([0]);
  });

  it("always shows the shown tab, even the last one", () => {
    expect(shown([100, 100, 100, 100], 3, 260)).toEqual([0, 3]);
  });

  it("shows the shown tab alone when even it is wider than the room", () => {
    expect(shown([100, 400, 100], 1, 200)).toEqual([1]);
  });

  it("keeps strip order and stops at the first tab that does not fit (no gaps)", () => {
    // tab 1 (150) does not fit beside tab 0; tab 2 (40) would, but is not shown past the gap
    expect(shown([100, 150, 40], 0, 220)).toEqual([0]);
  });

  it("with no shown tab, fills from the start", () => {
    expect(shown([100, 100, 100], -1, 250)).toEqual([0, 1]);
  });
});
