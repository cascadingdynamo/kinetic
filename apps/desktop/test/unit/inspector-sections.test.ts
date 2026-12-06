/**
 * The Inspector's section registry (`ui/inspector/sections.ts`), as host code reads it: a frozen
 * list by order then registration, the same array until it changes, and a subscription. Extensions
 * register through `api.registerInspectorSection` and can't list the registry (Task 30B ruling).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type InspectorSectionEntry,
  inspectorSections,
  registerInspectorSection,
  subscribeInspectorSections,
} from "../../src/ui/inspector/sections.js";

const offs: (() => void)[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
});

const entry = (id: string, order: number): InspectorSectionEntry => ({
  id,
  owner: id.split(".")[0] ?? id,
  title: id,
  order,
  appliesTo: () => true,
  component: () => null,
  api: {} as InspectorSectionEntry["api"],
});

describe("the Inspector's section registry", () => {
  it("lists by order, then registration; frozen, the same array until it changes", () => {
    offs.push(registerInspectorSection(entry("a.late", 2000)));
    offs.push(registerInspectorSection(entry("b.first", 10)));
    offs.push(registerInspectorSection(entry("c.tie", 10)));
    const list = inspectorSections();
    expect(list.map((s) => s.id)).toEqual(["b.first", "c.tie", "a.late"]);
    expect(Object.isFrozen(list)).toBe(true);
    expect(list.every((s) => Object.isFrozen(s))).toBe(true);
    expect(inspectorSections()).toBe(list);
  });

  it("an entry is a frozen copy: changing what was registered changes nothing", () => {
    const e = entry("a.x", 1) as { -readonly [K in keyof InspectorSectionEntry]: unknown };
    offs.push(registerInspectorSection(e as InspectorSectionEntry));
    e.order = -5;
    e.id = "other.y";
    expect(inspectorSections().find((s) => s.id === "a.x")?.order).toBe(1);
  });

  it("tells subscribers on register and unregister, and stops on unsubscribe", () => {
    const seen = vi.fn();
    const off = subscribeInspectorSections(seen);
    const un = registerInspectorSection(entry("a.x", 1));
    un();
    un(); // twice is a no-op
    expect(seen).toHaveBeenCalledTimes(2);
    off();
    offs.push(registerInspectorSection(entry("a.y", 1)));
    expect(seen).toHaveBeenCalledTimes(2);
  });
});
