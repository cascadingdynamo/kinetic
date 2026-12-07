/**
 * A menu's type-ahead (`look/kit/menu-typeahead.ts`): a typed character moves to the next item
 * whose name starts with it, case-blind, wrapping, skipping disabled ones; quick letters build
 * one prefix.
 */
import { describe, expect, it } from "vitest";
import { typeAheadIndex } from "../../src/ui/look/kit/menu-typeahead.js";

const items = ["Box", "Blur", "Shadow", "Bloom"].map((name) => ({ name }));

describe("typeAheadIndex", () => {
  it("moves to the next item starting with the letter, case-blind, wrapping", () => {
    expect(typeAheadIndex(items, -1, "b")).toBe(0);
    expect(typeAheadIndex(items, 0, "B")).toBe(1);
    expect(typeAheadIndex(items, 3, "b")).toBe(0);
    expect(typeAheadIndex(items, 0, "s")).toBe(2);
  });
  it("a growing prefix stays on the item while it still matches", () => {
    expect(typeAheadIndex(items, 1, "bl")).toBe(1);
    expect(typeAheadIndex(items, 1, "blo")).toBe(3);
  });
  it("skips disabled items; nothing matches: -1", () => {
    expect(typeAheadIndex([{ name: "Blur", disabled: true }, { name: "Box" }], -1, "b")).toBe(1);
    expect(typeAheadIndex(items, 0, "z")).toBe(-1);
    expect(typeAheadIndex([], 0, "b")).toBe(-1);
  });
});
