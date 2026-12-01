import { BUILTIN_COMPONENTS, defineComponent, p } from "@video-app/engine";
import { describe, expect, it } from "vitest";
import { describeComponents } from "../../src/worker/describe-components.js";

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
        fit: { kind: "select", default: "a", animatable: false, options: ["a", "b"] },
      },
    });
    expect(out.Text?.source).toBe("builtin");
    expect(out.Text?.props.font).toEqual({
      kind: "asset",
      default: "",
      animatable: false,
      assetKind: "font",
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
