/**
 * A filtered menu's list (`look/kit/Menu.tsx`, review I9): the items whose label holds the typed
 * text, case-blind; a group keeps its matches; separators go while a query is typed.
 */
import { describe, expect, it } from "vitest";
import { filterEntries, filterSaid, type MenuEntry } from "../../src/ui/look/kit/Menu.js";
import type { Text } from "../../src/ui/look/kit/text.js";

const item = (label: string): MenuEntry => ({ label: label as Text<"menu">, onSelect: () => {} });
const labels = (es: readonly MenuEntry[]): unknown[] =>
  es.map((e) =>
    "separator" in e ? "-" : "group" in e ? { [String(e.group)]: labels(e.items) } : e.label,
  );

describe("filterEntries", () => {
  const list: MenuEntry[] = [
    item("Blur"),
    { separator: true },
    { group: "Light" as Text<"title">, items: [item("Glow"), item("Shadow")] },
    item("Bloom"),
  ];
  it("an empty or blank query keeps every entry", () => {
    expect(filterEntries(list, "")).toEqual(list);
    expect(filterEntries(list, "  ")).toEqual(list);
  });
  it("keeps items whose label holds the text, case-blind, anywhere in it", () => {
    expect(labels(filterEntries(list, "LO"))).toEqual([{ Light: ["Glow"] }, "Bloom"]);
    expect(labels(filterEntries(list, "ado"))).toEqual([{ Light: ["Shadow"] }]);
  });
  it("nothing matches: an empty list", () => {
    expect(filterEntries(list, "zz")).toEqual([]);
  });
});

describe("filterSaid: what the find field's status says (review R6)", () => {
  const words = {
    noMatch: "No modifiers match" as Text<"emptyTitle">,
    found: (count: number) => `${count} match` as Text<"status">,
  };
  it("nothing while the field is empty, so opening the menu says nothing", () => {
    expect(filterSaid("", 5, words)).toBe("");
    expect(filterSaid("  ", 5, words)).toBe("");
  });
  it("the count of items shown, or the no-match line", () => {
    expect(filterSaid("lo", 2, words)).toBe("2 match");
    expect(filterSaid("zz", 0, words)).toBe("No modifiers match");
  });
});
