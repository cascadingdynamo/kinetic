/** Contract: api.registerPanel. */
import { afterEach, describe, expect, it } from "vitest";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import type { KineticApi, Unregister } from "../../src/ui/extension-api/index.js";
import { getPanel } from "../../src/ui/panels/registry.js";

const offs: Unregister[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
});

const Panel = (_: { api: KineticApi }) => null;

describe("api.registerPanel", () => {
  it("registers a panel that receives { api } and returns an unregister", () => {
    const api = createKineticApi("ext");
    const off = api.registerPanel({
      id: "ext.panel",
      title: "Ext",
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
      title: "X",
      component: Panel,
      defaultPlacement: "left" as const,
    };
    expect(() => api.registerPanel(panel)).toThrow(/must start with "ext\."/);
    expect(() => api.registerPanel({ ...panel, id: "ext" })).toThrow(/must start with "ext\."/);
    expect(getPanel("other.x")).toBeUndefined();
  });
});
