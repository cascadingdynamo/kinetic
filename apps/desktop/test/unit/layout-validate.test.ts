import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { presetLayout } from "../../src/ui/layout/presets.js";
import type { SerializedLayout } from "../../src/ui/layout/tree.js";
import { validateLayout } from "../../src/ui/layout/validate.js";

const FIXTURE = new URL("../fixtures/layout/default-layout.json", import.meta.url);
const fixture = (): SerializedLayout =>
  JSON.parse(readFileSync(FIXTURE, "utf8")) as SerializedLayout;
const FIXTURE_PANELS = ["preview", "problems", "assets", "inspector", "code", "timeline"];
const BUILT_IN = ["preview", "problems", "inspector", "timeline"];
const title = (id: string) => id[0]?.toUpperCase() + id.slice(1);

type Node = { type: string; data: unknown; size?: number };
const root = (j: SerializedLayout) => j.grid.root as unknown as { data: Node[] };

describe("validateLayout", () => {
  it("accepts a real Dockview layout", () => {
    expect(validateLayout(fixture(), FIXTURE_PANELS)).toBe(true);
  });

  it("validateLayout rejects unknown panel ids", () => {
    expect(
      validateLayout(
        fixture(),
        FIXTURE_PANELS.filter((p) => p !== "code"),
      ),
    ).toBe(false);
  });

  it("rejects a single-child branch", () => {
    const j = fixture();
    const top = root(j).data[0] as Node & { data: Node[] };
    top.data = [top.data[1] as Node]; // the top row keeps only Preview
    expect(validateLayout(j, FIXTURE_PANELS)).toBe(false);
  });

  it("rejects a duplicate view id", () => {
    const j = fixture();
    const timeline = root(j).data[1] as Node & { data: { views: string[] } };
    timeline.data.views.push("preview");
    expect(validateLayout(j, FIXTURE_PANELS)).toBe(false);
  });

  it("rejects a panel entry with no view, and a view with no panel entry", () => {
    const j = fixture();
    delete j.panels.code;
    expect(validateLayout(j, FIXTURE_PANELS)).toBe(false);
    const k = fixture();
    k.panels.extra = { id: "extra", contentComponent: "extra", title: "Extra" };
    expect(validateLayout(k, [...FIXTURE_PANELS, "extra"])).toBe(false);
  });

  it("rejects junk", () => {
    for (const x of [null, 1, "x", [], {}, { grid: {} }, { grid: { root: {} }, panels: {} }]) {
      expect(validateLayout(x, FIXTURE_PANELS)).toBe(false);
    }
    const j = fixture() as unknown as { grid: { orientation: string } };
    j.grid.orientation = "DIAGONAL";
    expect(validateLayout(j, FIXTURE_PANELS)).toBe(false);
  });

  it("rejects floating groups (they are switched off)", () => {
    const j = fixture() as unknown as Record<string, unknown>;
    j.floatingGroups = [{}];
    expect(validateLayout(j, FIXTURE_PANELS)).toBe(false);
  });

  it("accepts the Edit preset", () => {
    const j = presetLayout("Edit", { width: 1280, height: 744 }, BUILT_IN, title);
    expect(j).not.toBeNull();
    expect(validateLayout(j, BUILT_IN)).toBe(true);
  });

  it("accepts every built-in preset, and drops panels that are not registered", () => {
    for (const name of ["Edit", "Focus", "Compact"]) {
      const j = presetLayout(name, { width: 2259, height: 1200 }, BUILT_IN, title);
      expect(validateLayout(j, BUILT_IN), name).toBe(true);
    }
    const j = presetLayout("Edit", { width: 1280, height: 744 }, ["preview", "problems"], title);
    expect(validateLayout(j, ["preview", "problems"])).toBe(true);
    expect(Object.keys(j?.panels ?? {}).sort()).toEqual(["preview", "problems"]);
  });

  it("an unknown preset name gives null", () => {
    expect(presetLayout("Nope", { width: 1, height: 1 }, BUILT_IN, title)).toBeNull();
  });
});
