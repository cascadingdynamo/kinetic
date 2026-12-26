import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MAIN_MIN } from "../../src/main/window-host.js";
import { userText } from "../../src/shared/strings/index.js";
import { floorsFor, groupMin, layoutRects, leavesOf } from "../../src/ui/layout/dock-tree.js";
import { BUILT_IN_PRESETS, presetTree } from "../../src/ui/layout/presets.js";
import { StatusItem, type StatusItemProps } from "../../src/ui/look/kit/StatusItem.js";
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
import { tokenPx, UI_DIR } from "./look-scan.js";

describe("panel registry", () => {
  it("the built-in panels appear in the registry with their default places", () => {
    registerBuiltInPanels();
    registerBuiltInPanels(); // safe to call twice
    expect(getPanels().map((p) => [p.id, p.title, p.defaultPlacement])).toEqual([
      ["preview", "Preview", "centre"],
      ["checks", "Live Checks", "left"],
      ["assets", "Assets", "left"],
      ["inspector", "Inspector", "right"],
      ["timeline", "Timeline", "bottom"],
      ["history", "History", "right"],
      ["output", "Output", "bottom"],
      ["code", "Code", "right"],
      ["sound", "Sound", "right"],
    ]);
    for (const preset of BUILT_IN_PRESETS) {
      const tree = presetTree(
        preset,
        getPanels().map((p) => p.id),
      );
      expect(tree && leavesOf(tree).flatMap((leaf) => leaf.tabs)).not.toContain("sound");
    }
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

describe("the main window's minimum (#78)", () => {
  // no layout here: that the items fit is app-window-min.test.ts's to say
  it("the window sets the page's width, never what a bar holds", () => {
    const css = readFileSync(join(UI_DIR, "shell/shell.css"), "utf8");
    expect(/\n\.k-app \{[^}]*\}/.exec(css)?.[0]).toContain(
      "grid-template-columns: minmax(0, 1fr);",
    );
  });

  it("in a full status bar the project's name and the video's size give way, and no item without cutTip", () => {
    const item = (props: StatusItemProps) => renderToStaticMarkup(h(StatusItem, props));
    expect(item({ children: "hello-short", cutTip: userText("hello-short") })).toMatch(
      /k-tip-anchor.*k-status-item--shrink.*k-status-item-text">hello-short</,
    );
    expect(item({ children: "Frame 0" })).not.toContain("--shrink");
  });

  it("holds every built-in layout's floor, with the shell's bars and the dock's gutter", () => {
    registerBuiltInPanels();
    const known = getPanels().map((p) => p.id);
    const gap = tokenPx("--k-dock-gap");
    const bars = tokenPx("--k-bar-h") + tokenPx("--k-status-h");
    const area = { x: 0, y: 0, w: MAIN_MIN.width - 2 * gap, h: MAIN_MIN.height - 2 * gap - bars };
    for (const name of BUILT_IN_PRESETS) {
      const t = presetTree(name, known);
      if (!t) throw new Error(name);
      const boxes = layoutRects(t, area, gap, floorsFor(t, minOf, gap));
      for (const group of leavesOf(t)) {
        const box = boxes.get(group.id);
        const min = groupMin(group, minOf);
        const label = `${name} group ${group.id}`;
        expect(box?.w, label).toBeGreaterThanOrEqual(min.width);
        expect(box?.h, label).toBeGreaterThanOrEqual(min.height);
      }
    }
  });
});
