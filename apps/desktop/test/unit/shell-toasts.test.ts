import { describe, expect, it } from "vitest";
import { shownToasts } from "../../src/ui/shell/Toasts.js";

describe("toasts during a panel drag", () => {
  const list = [
    { id: 1, text: "a" },
    { id: 2, text: "b" },
    { id: 3, text: "c" },
  ];

  it("shows every toast when no drag is running", () => {
    expect(shownToasts(list, null)).toEqual(list);
  });

  it("during a drag keeps only the toasts shown when it began; later ones wait for the drop", () => {
    expect(shownToasts(list, new Set([1, 2])).map((t) => t.id)).toEqual([1, 2]);
  });
});
