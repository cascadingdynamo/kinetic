/** Which tabs a narrow strip shows (#93): whole tabs only, the shown tab always, in strip order. */
import { describe, expect, it } from "vitest";
import { fitTabs } from "../../src/ui/look/kit/tab-fit.js";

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
    expect(fitTabs({ widths: [100, 400], active: 1, room: 20, more: 30, least: 25 }).cap).toBe(20);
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

  it("in a narrow group the button stays: the shown tab gives up its close button, then the button its count", () => {
    // tab 120 wide; 40 without its title, 16 without its title and close button; button 47, or
    // 20 with the chevron alone
    const at = (room: number) =>
      fitTabs({ widths: [120, 90], active: 0, room, more: 47, least: 40, slim: 20, bare: 16 });
    // room for the close button beside the whole button: the tab is cut, nothing else
    expect(at(100)).toMatchObject({ button: true, slim: false, bare: false, cap: 53 });
    expect(at(87)).toMatchObject({ button: true, slim: false, bare: false, cap: 40 });
    // less: the button wins over the shown tab's close button (closing stays on Delete); the
    // tab keeps its bare width, so the title, already gone, does not come back in the freed room
    expect(at(86)).toMatchObject({ button: true, slim: false, bare: true, cap: 16 });
    expect(at(63)).toMatchObject({ button: true, slim: false, bare: true, cap: 16 });
    // less again: the button drops its count, the chevron stays (its name keeps the count)
    expect(at(62)).toMatchObject({ button: true, slim: true, bare: true, cap: 16 });
    expect(at(52)).toMatchObject({ button: true, slim: true, bare: true, cap: 16 });
    expect(at(36)).toMatchObject({ button: true, slim: true, bare: true, cap: 16 });
    // not even the chevron: only then does the button step aside, the tab takes the strip
    const f = at(35);
    expect(ids(f.shown)).toEqual([0]);
    expect(f).toMatchObject({ button: false, slim: false, bare: false, cap: 35 });
    // nothing hidden: no button
    expect(fitTabs({ widths: [40], active: 0, room: 52, more: 47 }).button).toBe(false);
  });

  it("a group's only tab keeps no room for the button: nothing can be hidden, so it never shows", () => {
    // the Inspector alone in a narrow column: "Inspector ✕" is 97 wide, 39 without its title
    const lone = { widths: [97], active: 0, more: 45, least: 39, slim: 22, bare: 13 };
    // wide enough: whole
    expect(fitTabs({ ...lone, room: 150 })).toEqual({
      shown: [true],
      cap: null,
      button: false,
      slim: false,
      bare: false,
    });
    // narrower than the tab: its title is cut to the whole room, its X stays
    expect(fitTabs({ ...lone, room: 60 })).toEqual({
      shown: [true],
      cap: 60,
      button: false,
      slim: false,
      bare: false,
    });
    // narrower than the tab without its title: only then does the X go
    expect(fitTabs({ ...lone, room: 30 })).toEqual({
      shown: [true],
      cap: 13,
      button: false,
      slim: false,
      bare: true,
    });
    // narrower than even that: capped to the room
    expect(fitTabs({ ...lone, room: 10 })).toEqual({
      shown: [true],
      cap: 10,
      button: false,
      slim: false,
      bare: false,
    });
  });

  it("a narrowing strip never widens the cut shown tab (its title does not come back)", () => {
    // fractional widths, as measured: the cap stays at the bare width rounded up. (Down to
    // the chevron's room: narrower, the button steps aside and the tab takes the strip.)
    for (const bare of [16, 16.4]) {
      let prev = Number.POSITIVE_INFINITY;
      for (let room = 140; room >= 37; room--) {
        const f = fitTabs({
          widths: [120, 90],
          active: 0,
          room,
          more: 47,
          least: 40,
          slim: 20,
          bare,
        });
        const cap = f.cap ?? Number.POSITIVE_INFINITY;
        expect(cap, `cap at ${room} (bare ${bare})`).toBeLessThanOrEqual(prev);
        if (f.bare) expect(cap, `bare cap at ${room}`).toBeLessThanOrEqual(Math.ceil(bare));
        prev = cap;
      }
    }
  });

  it("a strip that narrows never brings in a tab: once a kept tab goes, nothing new fills", () => {
    // 0 and 2 were shown; 2 no longer fits beside 0, but 1 (60) would: it stays out
    expect(shown([100, 60, 100, 40], 0, 200, 30, [0, 2])).toEqual([0]);
    // with nothing dropped, the room left is still filled
    expect(shown([100, 60, 100, 40], 0, 200, 30, [0])).toEqual([0, 1]);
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
