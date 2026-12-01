import { describe, expect, it } from "vitest";
import { registerBuiltInPanels } from "../../src/ui/panels/builtins.js";
import {
  getPanel,
  getPanels,
  getPanelsVersion,
  registerPanel,
  subscribePanels,
} from "../../src/ui/panels/registry.js";

describe("panel registry", () => {
  it("the built-in panels appear in the registry with their default places", () => {
    registerBuiltInPanels();
    registerBuiltInPanels(); // safe to call twice
    expect(getPanels().map((p) => [p.id, p.title, p.defaultPlacement])).toEqual([
      ["preview", "Preview", "centre"],
      ["checks", "Live Checks", "left"],
      ["inspector", "Inspector", "right"],
      ["timeline", "Timeline", "bottom"],
      ["output", "Output", "bottom"],
    ]);
  });

  it("refuses a second panel with the same id", () => {
    registerBuiltInPanels();
    const preview = getPanel("preview");
    if (!preview) throw new Error("no preview");
    expect(() => registerPanel(preview)).toThrow(/already registered/);
  });
});

describe("panel registry: run-time changes", () => {
  const def = (id: string) => ({
    id,
    title: "A",
    component: () => null,
    defaultPlacement: "right" as const,
  });

  it("registerPanel returns an unregister that frees the id", () => {
    const off = registerPanel(def("t.a"));
    expect(getPanel("t.a")).toBeDefined();
    off();
    expect(getPanel("t.a")).toBeUndefined();
    expect(() => registerPanel(def("t.a"))()).not.toThrow();
  });

  it("subscribers hear register and unregister; version increases", () => {
    let calls = 0;
    const off = subscribePanels(() => calls++);
    const v = getPanelsVersion();
    registerPanel(def("t.b"))();
    off();
    expect(calls).toBe(2);
    expect(getPanelsVersion()).toBe(v + 2);
  });

  it("a stale unregister does not remove a newer panel with the same id", () => {
    const off1 = registerPanel(def("t.c"));
    off1();
    const off2 = registerPanel(def("t.c"));
    off1();
    expect(getPanel("t.c")).toBeDefined();
    off2();
    expect(getPanel("t.c")).toBeUndefined();
  });
});
