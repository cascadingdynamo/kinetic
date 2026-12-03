/** Contract: api.registerPanel. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import type { KineticApi, Unregister } from "../../src/ui/extension-api/index.js";
import { getPanel, minOf, tabBadgeOf } from "../../src/ui/panels/registry.js";
import { text } from "./text.js";

const offs: Unregister[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
});

const Panel = (_: { api: KineticApi }) => null;
/** A tab face that shows which API object it got. */
const OwnerFace = ({ api }: { api: KineticApi }) => createElement("b", null, api.owner);

describe("api.registerPanel", () => {
  it("registers a panel that receives { api } and returns an unregister", () => {
    const api = createKineticApi("ext");
    const off = api.registerPanel({
      id: "ext.panel",
      title: text(api, "Ext"),
      component: Panel,
      defaultPlacement: "right",
    });
    offs.push(off);
    const def = getPanel("ext.panel");
    expect(def).toMatchObject({ id: "ext.panel", title: "Ext", defaultPlacement: "right" });
    expect(def?.component).toBe(Panel);
    expect(def?.props).toEqual({ api });
    expect((def?.props as { api?: KineticApi } | undefined)?.api).toBe(api);
    off();
    expect(getPanel("ext.panel")).toBeUndefined();
  });

  it("refuses an id outside the owner prefix", () => {
    const api = createKineticApi("ext");
    const panel = {
      id: "other.x",
      title: text(api, "X"),
      component: Panel,
      defaultPlacement: "left" as const,
    };
    expect(() => api.registerPanel(panel)).toThrow(/must start with "ext\."/);
    expect(() => api.registerPanel({ ...panel, id: "ext" })).toThrow(/must start with "ext\."/);
    expect(getPanel("other.x")).toBeUndefined();
  });

  it("a panel's tabBadge renders with { api }, and its minSize reaches the dock's minimum", () => {
    const api = createKineticApi("ext");
    offs.push(
      api.registerPanel({
        id: "ext.badged",
        title: text(api, "Badged"),
        component: Panel,
        defaultPlacement: "left",
        tabBadge: OwnerFace,
        minSize: { width: 240 },
      }),
    );
    const el = tabBadgeOf("ext.badged");
    expect(el).not.toBeNull();
    expect(renderToStaticMarkup(el)).toBe("<b>ext</b>");
    expect(minOf("ext.badged")).toEqual({ width: 240, height: 60 });
    // a panel without one has no tab badge
    offs.push(
      api.registerPanel({
        id: "ext.plain",
        title: text(api, "Plain"),
        component: Panel,
        defaultPlacement: "left",
      }),
    );
    expect(tabBadgeOf("ext.plain")).toBeNull();
  });

  it("takes only its own fields: anything else a script passes is left out", () => {
    const api = createKineticApi("ext");
    const panel = {
      id: "ext.extra",
      title: text(api, "Extra"),
      component: Panel,
      defaultPlacement: "right" as const,
      scrollCheckOptOut: "sneaked in",
      props: { other: true },
    };
    offs.push(api.registerPanel(panel));
    const def = getPanel("ext.extra");
    expect(def?.scrollCheckOptOut).toBeUndefined();
    expect(def?.props).toEqual({ api });
  });

  it("refuses a minSize that is not a finite size from 0 to 4000 px, or a tabBadge that is no component", () => {
    const api = createKineticApi("ext");
    const base = {
      id: "ext.bad",
      title: text(api, "Bad"),
      component: Panel,
      defaultPlacement: "left" as const,
    };
    const bad: unknown[] = [
      { minSize: { width: Number.NaN } },
      { minSize: { width: -1 } },
      { minSize: { height: Number.POSITIVE_INFINITY } },
      { minSize: { width: 4001 } },
      { minSize: { width: "240" } },
      { minSize: 240 },
      { minSize: null },
      { tabBadge: "not a component" },
    ];
    for (const extra of bad) {
      expect(() => api.registerPanel({ ...base, ...(extra as object) })).toThrow(/ext\.bad/);
      expect(getPanel("ext.bad")).toBeUndefined();
    }
    // the edges are fine
    offs.push(api.registerPanel({ ...base, minSize: { width: 0, height: 4000 } }));
    expect(minOf("ext.bad")).toEqual({ width: 0, height: 4000 });
  });
});
