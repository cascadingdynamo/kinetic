import { BUILTIN_COMPONENTS, defineComponent, p } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import { describeComponents, propInfoLine } from "../../src/worker/describe-components.js";

describe("describeComponents", () => {
  it("describes each prop as plain data, nested lists and objects included", () => {
    const Chart = defineComponent({
      name: "Chart",
      props: {
        items: p.list(p.object({ label: p.text(), value: p.number({ min: 0 }) })),
        grow: p.int({ min: 1, max: 90, default: 24 }),
        fit: p.select({ options: ["a", "b"] }),
      },
      draw() {},
    });
    const registry = new Map([...BUILTIN_COMPONENTS, ["Chart", Chart]]);
    const out = describeComponents(registry);
    expect(out.Chart).toEqual({
      source: "project",
      props: {
        items: {
          kind: "list",
          default: [],
          animatable: false,
          item: {
            kind: "object",
            default: { label: "", value: 0 },
            animatable: false,
            shape: {
              label: { kind: "text", default: "", animatable: false },
              value: { kind: "number", default: 0, animatable: true, min: 0 },
            },
          },
        },
        grow: { kind: "int", default: 24, animatable: true, min: 1, max: 90 },
        fit: { kind: "select", default: "a", animatable: true, options: ["a", "b"] },
      },
    });
    expect(out.Text?.source).toBe("builtin");
    expect(out.Text?.props.font).toEqual({
      kind: "asset",
      default: "",
      animatable: true,
      assetKind: "font",
      title: "Font",
      description: "The font the words are set in, from the project's assets.",
    });
  });

  it("carries a prop's words (title, description, unit) for the Inspector and agents", () => {
    const out = describeComponents(BUILTIN_COMPONENTS);
    expect(out.Rect?.props.radius).toMatchObject({
      title: "Corner Radius",
      description: "How round the corners are; 0 keeps them square.",
      unit: "pixels",
    });
    const Bare = defineComponent({ name: "Bare", props: { n: p.number() }, draw() {} });
    expect(describeComponents(new Map([["Bare", Bare]])).Bare?.props.n).toEqual({
      kind: "number",
      default: 0,
      animatable: true,
    });
  });

  it("survives defaults that cannot be sent between threads", () => {
    const Odd = defineComponent({
      name: "Odd",
      props: { f: { ...p.text(), default: () => 1 } },
      draw() {},
    });
    const out = describeComponents(new Map([["Odd", Odd]]));
    expect(out.Odd?.props.f?.default).toBeNull();
  });
});

describe("propInfoLine (inspect's text output)", () => {
  it("prints the unit after the kind, then default, limits and animatable", () => {
    const props = describeComponents(BUILTIN_COMPONENTS).Rect?.props ?? {};
    expect(propInfoLine("radius", props.radius as never)).toBe(
      "radius: number (pixels), default 0, min 0, animatable",
    );
    expect(propInfoLine("fill", props.fill as never)).toBe(
      'fill: color, default "#ffffff", animatable',
    );
    expect(
      propInfoLine("rows", {
        kind: "list",
        default: [],
        animatable: false,
        item: { kind: "text", default: "", animatable: false },
      }),
    ).toBe("rows: list of text, default []");
  });
});
