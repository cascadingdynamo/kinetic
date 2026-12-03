/** The narrow strip's More list (#93): its rows and where the keyboard starts. */
import { describe, expect, it } from "vitest";
import { firstToShow, type HiddenTab, moreItems } from "../../src/ui/layout/TabMore.js";

const src = { show: () => {}, close: () => {} };
const bare: HiddenTab[] = [
  { id: "checks", title: "Live Checks", current: true },
  { id: "output", title: "Output" },
  { id: "timeline", title: "Timeline" },
];
const rowsOf = (items: ReturnType<typeof moreItems>) =>
  items.map((i) => ("label" in i ? [i.label, i.checked] : null));

describe("the More list's rows", () => {
  it("with the check column, the shown tab is the checked row and every other row a choice", () => {
    expect(rowsOf(moreItems(bare, true, src))).toEqual([
      ["Live Checks", true],
      ["Output", false],
      ["Timeline", false],
    ]);
  });

  it("the column stays for every row while the list is open, even with no shown tab listed now", () => {
    // opened with the shown tab listed; it closed and the next shown tab has room for its X
    expect(rowsOf(moreItems(bare.slice(1), true, src))).toEqual([
      ["Output", false],
      ["Timeline", false],
    ]);
  });

  it("without the column no row is a choice", () => {
    expect(rowsOf(moreItems(bare.slice(1), false, src))).toEqual([
      ["Output", undefined],
      ["Timeline", undefined],
    ]);
  });

  it("every row has its X, named for its tab", () => {
    const items = moreItems(bare, true, src);
    expect(items.map((i) => ("label" in i ? i.remove?.label : null))).toEqual([
      "Close Live Checks",
      "Close Output",
      "Close Timeline",
    ]);
  });
});

describe("where the keyboard starts in the More list", () => {
  it("on the first hidden tab: the shown tab is shown already", () => {
    expect(firstToShow(bare)).toBe(1);
  });

  it("on the first row when the shown tab is not listed", () => {
    expect(firstToShow(bare.slice(1))).toBe(0);
    expect(firstToShow([])).toBe(0);
  });
});
