/** Which tabs a narrow strip shows (#93): whole tabs only, the shown tab always, in strip order. */
import { describe, expect, it } from "vitest";
import { fitTabs } from "../../src/ui/layout/tab-fit.js";

const ids = (s: readonly boolean[]) => s.map((on, i) => (on ? i : -1)).filter((i) => i >= 0);
const shown = (widths: number[], active: number, room: number, more = 30, kept?: number[]) =>
  ids(
    fitTabs({
      widths,
      active,
      room,
      more,
      ...(kept ? { kept: widths.map((_, i) => kept.includes(i)) } : {}),
    }).shown,
  );

describe("fitTabs", () => {
  it("shows every tab when they all fit, with no room kept for the button", () => {
    expect(shown([100, 100, 100], 0, 300)).toEqual([0, 1, 2]);
    expect(shown([100, 100, 100], 2, 300.4)).toEqual([0, 1, 2]);
  });

  it("an empty strip shows nothing", () => {
    expect(fitTabs({ widths: [], active: -1, room: 100, more: 30 }).shown).toEqual([]);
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

  it("shows the shown tab alone when even it is wider than the room, capped to the room beside the button", () => {
    expect(shown([100, 400, 100], 1, 200)).toEqual([1]);
    expect(fitTabs({ widths: [100, 400, 100], active: 1, room: 200, more: 30 }).cap).toBe(170);
    // a tab that fits is never capped
    expect(fitTabs({ widths: [100, 100, 100], active: 0, room: 250, more: 30 }).cap).toBeNull();
    // no room at all beside the button: it steps aside, the tab takes the strip
    expect(fitTabs({ widths: [100, 400], active: 1, room: 20, more: 30 }).cap).toBe(20);
  });

  it("with nothing shown before, fills from the start in strip order", () => {
    expect(shown([100, 100, 100, 100, 100], 0, 330)).toEqual([0, 1, 2]);
  });

  it("stops at the first tab that does not fit (no gap a later, smaller tab slips into)", () => {
    // tab 1 (150) does not fit beside tab 0; tab 2 (40) would, but is not shown past the gap
    expect(shown([100, 150, 40], 0, 220)).toEqual([0]);
    // narrowing a strip that showed them all: the same
    expect(shown([100, 150, 40], 0, 220, 30, [0, 1, 2])).toEqual([0]);
  });

  it("the button steps aside when even the shown tab's close button would not fit beside it", () => {
    // room 52, button 47: 5 px beside it, but the tab needs 40 without its title
    const f = fitTabs({ widths: [120, 90], active: 0, room: 52, more: 47, least: 40 });
    expect(ids(f.shown)).toEqual([0]);
    expect(f.button).toBe(false);
    expect(f.cap).toBe(52);
    // with room for its close button beside the button, the button stays and the tab is cut
    const g = fitTabs({ widths: [120, 90], active: 0, room: 100, more: 47, least: 40 });
    expect(g.button).toBe(true);
    expect(g.cap).toBe(53);
    // nothing hidden: no button
    expect(fitTabs({ widths: [40], active: 0, room: 52, more: 47 }).button).toBe(false);
  });

  it("keeps the tabs that were shown: showing another shown tab hides nothing", () => {
    const w = [100, 100, 100, 100, 100];
    // E (4) shown from the list: it joins A and B, C goes
    expect(shown(w, 4, 330, 30, [0, 1, 2])).toEqual([0, 1, 4]);
    // then a click on B keeps E (it does not refill A, B, C from the start)
    expect(shown(w, 1, 330, 30, [0, 1, 4])).toEqual([0, 1, 4]);
  });

  it("never hides a kept tab that still fits; a narrower strip lets the later ones go first", () => {
    const w = [100, 100, 100, 100, 100];
    expect(shown(w, 1, 230, 30, [0, 1, 4])).toEqual([0, 1]);
    // room left after the kept tabs is filled in strip order
    expect(shown(w, 4, 430, 30, [4])).toEqual([0, 1, 2, 4]);
  });

  it("with no shown tab, fills from the start", () => {
    expect(shown([100, 100, 100], -1, 250)).toEqual([0, 1]);
  });
});
