/**
 * The component table main runs operations with (spec §4.1): rebuilt from the plain-data prop
 * descriptions the render worker sends, published only after a compile without component errors.
 */
import { BUILTIN_COMPONENTS, defineComponent, p, propValueSchema, say } from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import { describe, expect, it } from "vitest";
import {
  componentFiles,
  componentTable,
  tableAfterLoad,
} from "../../src/shared/component-table.js";
import { describeComponents } from "../../src/worker/describe-components.js";

const Chart = defineComponent({
  name: "Chart",
  props: {
    items: p.list(p.object({ label: p.text(), value: p.number({ min: 0 }) })),
    grow: p.int({
      min: 1,
      max: 90,
      default: 24,
      unit: "frames",
      title: "Grow",
      description: "How long it grows.",
    }),
    fit: p.select({ options: ["a", "b"], title: "Fit" }),
    still: p.color({ animatable: false }),
    on: p.boolean({ default: true }),
    pic: p.asset({ kind: "image" }),
    note: p.text({ multiline: true, default: "hi" }),
  },
  draw() {},
});
const registry = new Map([...BUILTIN_COMPONENTS, ["Chart", Chart]]);

const SAMPLES: unknown[] = [
  0,
  -1,
  1.5,
  24,
  91,
  "a",
  "c",
  "",
  "#ff0000",
  "#ff000080",
  "red",
  true,
  null,
  [],
  [{ label: "x", value: 1 }],
  [{ label: "x", value: -1 }],
  [{ label: "x" }],
  { keyframes: [{ id: "k", frame: 0, value: 1 }] },
  { keyframes: [{ id: "k", frame: 0, value: "#000000" }] },
  { keyframes: [{ id: "k", frame: 0, value: "b" }] },
];

describe("componentTable", () => {
  it("keeps the worker's entry file with the winning project definition", () => {
    const info = describeComponents(registry, new Map([["Chart", "components/Chart.ts"]]));
    expect(info.Chart?.file).toBe("components/Chart.ts");
    const table = componentFiles(info);
    expect(table.get("Chart")).toBe("components/Chart.ts");
    expect(table.get("Rect")).toBeUndefined();
    for (const file of [
      "../outside.ts",
      "components/lib/ease.ts",
      "components/Chart.d.ts",
      "components/Chart.tsx",
    ]) {
      expect(
        componentFiles({ Chart: { source: "project", props: {}, file } }).get("Chart"),
      ).toBeUndefined();
    }
  });

  it("rebuilds every prop: same kind, default, meta, and the same values accepted", () => {
    const table = componentTable(describeComponents(registry));
    expect([...table.keys()].sort()).toEqual([...registry.keys()].sort());
    for (const [name, def] of registry) {
      const got = table.get(name);
      expect(got, name).toBeDefined();
      expect(Object.keys(got?.props ?? {})).toEqual(Object.keys(def.props));
      for (const [prop, want] of Object.entries(def.props)) {
        const have = got?.props[prop];
        if (!have) throw new Error(`${name}.${prop} missing`);
        expect([have.kind, have.animatable, have.default, have.meta], `${name}.${prop}`).toEqual([
          want.kind,
          want.animatable,
          want.default,
          want.meta,
        ]);
        for (const v of SAMPLES)
          expect(
            propValueSchema(have).safeParse(v).success,
            `${name}.${prop} ${JSON.stringify(v)}`,
          ).toBe(propValueSchema(want).safeParse(v).success);
      }
    }
  });

  it("builds one table for one description, so that its identity says whether anything changed", () => {
    const info = describeComponents(registry);
    expect(componentTable(info)).toBe(componentTable(info));
    expect(componentTable(describeComponents(registry))).not.toBe(componentTable(info));
  });

  it("leaves out a component whose description it can't read (the data comes from component code)", () => {
    const table = componentTable({
      Good: { source: "project", props: { a: { kind: "number", default: 0, animatable: true } } },
      Odd: { source: "project", props: { a: { kind: "spline", default: 0, animatable: true } } },
      NoOptions: {
        source: "project",
        props: { a: { kind: "select", default: "x", animatable: true } },
      },
      Junk: null as never,
    });
    expect([...table.keys()]).toEqual(["Good"]);
  });
});

describe("tableAfterLoad", () => {
  const info = describeComponents(registry);
  const problem = (code: Problem["code"], severity: Problem["severity"] = "error"): Problem => ({
    severity,
    code,
    message: say`x`,
    path: [],
  });

  it("is the table after a load without component errors", () => {
    expect(
      tableAfterLoad([problem("clip-overlap"), problem("odd-size", "warning")], info)?.has("Chart"),
    ).toBe(true);
  });

  it("is null when the components didn't compile", () => {
    expect(tableAfterLoad([problem("component-build")], info)).toBeNull();
  });
});
