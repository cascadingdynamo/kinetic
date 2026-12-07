import { describe, expect, it } from "vitest";
import { registerBuiltInPanels } from "../../src/ui/panels/builtins.js";
import {
  DEFAULT_PANEL_MIN,
  getPanel,
  getPanels,
  getPanelsVersion,
  minOf,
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
      ["history", "History", "right"],
      ["output", "Output", "bottom"],
      ["code", "Code", "right"],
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

describe("panel registry: minimum sizes", () => {
  const def = (id: string, minSize?: { width?: number; height?: number }) => ({
    id,
    title: "M",
    component: () => null,
    defaultPlacement: "right" as const,
    ...(minSize ? { minSize } : {}),
  });

  it("minOf falls back to 60 × 60, for a panel without minSize and for an unknown id", () => {
    expect(DEFAULT_PANEL_MIN).toEqual({ width: 60, height: 60 });
    const off = registerPanel(def("t.m0"));
    expect(minOf("t.m0")).toEqual({ width: 60, height: 60 });
    off();
    expect(minOf("t.nobody")).toEqual({ width: 60, height: 60 });
  });

  it("a registered minSize wins per axis; the other axis keeps the default", () => {
    const offs = [
      registerPanel(def("t.mw", { width: 240 })),
      registerPanel(def("t.mh", { height: 150 })),
      registerPanel(def("t.mb", { width: 300, height: 90 })),
    ];
    expect(minOf("t.mw")).toEqual({ width: 240, height: 60 });
    expect(minOf("t.mh")).toEqual({ width: 60, height: 150 });
    expect(minOf("t.mb")).toEqual({ width: 300, height: 90 });
    for (const off of offs) off();
    expect(minOf("t.mw")).toEqual({ width: 60, height: 60 }); // read at call time
  });

  it("minOf is one stable function (the planner's cache keys on it)", async () => {
    const again = await import("../../src/ui/panels/registry.js");
    expect(again.minOf).toBe(minOf);
  });
});
