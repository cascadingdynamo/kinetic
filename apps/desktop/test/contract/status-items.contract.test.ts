/** Contract: api.registerStatusItem. */
import { afterEach, describe, expect, it } from "vitest";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import type { ApiStatusItem, KineticApi, Unregister } from "../../src/ui/extension-api/index.js";
import { statusItems } from "../../src/ui/shell/status-items.js";

const offs: Unregister[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
});

const View = (_: { api: KineticApi }) => null;
const item = (id: string, side: "left" | "right", order: number): ApiStatusItem => ({
  id,
  side,
  order,
  component: View,
});

describe("api.registerStatusItem", () => {
  it("lists items by side, sorted by order", () => {
    const api = createKineticApi("ext");
    for (const i of [
      item("ext.r2", "right", 2),
      item("ext.l1", "left", 1),
      item("ext.r1", "right", 1),
      item("ext.r1b", "right", 1),
      item("ext.l0", "left", 0),
    ]) {
      offs.push(api.registerStatusItem(i));
    }
    expect(statusItems("left").map((i) => i.id)).toEqual(["ext.l0", "ext.l1"]);
    // Equal order keeps registration order.
    expect(statusItems("right").map((i) => i.id)).toEqual(["ext.r1", "ext.r1b", "ext.r2"]);
    expect(statusItems("right")[0]?.api).toBe(api);
    expect(statusItems("right")[0]?.component).toBe(View);
    expect(statusItems("left")).toBe(statusItems("left"));
  });

  it("refuses an id outside the owner prefix", () => {
    const api = createKineticApi("ext");
    expect(() => api.registerStatusItem(item("other.x", "left", 0))).toThrow(
      /must start with "ext\."/,
    );
    expect(statusItems("left")).toEqual([]);
  });

  it("unregister removes it", () => {
    const api = createKineticApi("ext");
    const off = api.registerStatusItem(item("ext.a", "left", 0));
    expect(statusItems("left").map((i) => i.id)).toEqual(["ext.a"]);
    off();
    expect(statusItems("left")).toEqual([]);
  });
});
