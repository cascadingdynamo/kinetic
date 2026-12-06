/**
 * What the Inspector shows of a clip, as data (ADR 0015): `clipContentSections` (the clip source's
 * content, one case today: the component source) and `clipModifierSections` (one section per
 * modifier, the shared member every source has). Pure and window-free, so the CLI and the MCP
 * server can read them too.
 */
import { describe, expect, it } from "vitest";
import {
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  type ContentRegistries,
  clipContentSections,
  clipModifierSections,
  defineComponent,
  p,
} from "../src/index.js";

const Every = defineComponent<unknown>({
  name: "Every",
  props: {
    size: p.number({ title: "Size", unit: "pixels", min: 0 }),
    fill: p.color(),
    align: p.select({ options: ["left", "right"] }),
    label: p.text({ multiline: true }),
    picture: p.asset({ kind: "image" }),
    box: p.object({ w: p.number(), h: p.number() }),
    points: p.list(p.object({ x: p.number(), y: p.number() })),
  },
  draw: () => {},
});

const registries: ContentRegistries = {
  components: new Map([...BUILTIN_COMPONENTS, ["Every", Every]]),
};

describe("clipContentSections", () => {
  it("a component clip: one section titled by the component, a field per prop, by props' order", () => {
    const [s, ...rest] = clipContentSections({ component: "Every" }, registries);
    expect(rest).toEqual([]);
    expect(s?.id).toBe("component");
    expect(s?.title).toBe("Every");
    expect(s?.known).toBe(true);
    expect(s?.fields.map((f) => f.path)).toEqual([
      ["props", "size"],
      ["props", "fill"],
      ["props", "align"],
      ["props", "label"],
      ["props", "picture"],
      ["props", "box"],
      ["props", "points"],
    ]);
  });

  it("each field's def is the component's own PropDef (every kind, nested shapes included)", () => {
    const [s] = clipContentSections({ component: "Every" }, registries);
    const def = (name: string) => s?.fields.find((f) => f.path[1] === name)?.def;
    expect(def("size")).toBe(Every.props.size);
    expect(def("size")?.meta).toMatchObject({ title: "Size", unit: "pixels", min: 0 });
    expect(def("fill")?.kind).toBe("color");
    expect(def("align")?.meta.options).toEqual(["left", "right"]);
    expect(def("label")?.meta.multiline).toBe(true);
    expect(def("picture")?.meta.assetKind).toBe("image");
    // an object's fields and a list's item are in the def: a value path names the whole prop
    expect(Object.keys(def("box")?.shape ?? {})).toEqual(["w", "h"]);
    expect(def("points")?.item?.kind).toBe("object");
  });

  it("every built-in component has its section, with every prop", () => {
    for (const [name, c] of BUILTIN_COMPONENTS) {
      const [s] = clipContentSections({ component: name }, registries);
      expect(s?.known).toBe(true);
      expect(s?.fields.map((f) => f.path[1])).toEqual(Object.keys(c.props));
    }
  });

  it("an unknown component: its section, known false, no fields", () => {
    expect(clipContentSections({ component: "Nobody" }, registries)).toEqual([
      { id: "component", title: "Nobody", known: false, fields: [] },
    ]);
    // never a member of the map's prototype
    expect(clipContentSections({ component: "constructor" }, registries)[0]?.known).toBe(false);
  });

  it("is frozen all the way to the defs (which stay the registry's own)", () => {
    const list = clipContentSections({ component: "Every" }, registries);
    const [s] = list;
    expect(Object.isFrozen(list)).toBe(true);
    expect(Object.isFrozen(s)).toBe(true);
    expect(Object.isFrozen(s?.fields)).toBe(true);
    expect(Object.isFrozen(s?.fields[0])).toBe(true);
    expect(Object.isFrozen(s?.fields[0]?.path)).toBe(true);
    expect(Object.isFrozen(Every.props.size)).toBe(false);
  });
});

describe("clipModifierSections", () => {
  it("one section per modifier, in the clip's order, fields at their value paths", () => {
    const list = clipModifierSections(
      {
        modifiers: [
          { id: "m2", type: "Shadow" },
          { id: "m1", type: "Blur" },
        ],
      },
      BUILTIN_MODIFIERS,
    );
    expect(list.map((s) => [s.id, s.title, s.known])).toEqual([
      ["m2", "Shadow", true],
      ["m1", "Blur", true],
    ]);
    const shadow = BUILTIN_MODIFIERS.get("Shadow");
    expect(list[0]?.fields.map((f) => f.path)).toEqual(
      Object.keys(shadow?.props ?? {}).map((k) => ["modifiers", "m2", "props", k]),
    );
    expect(list[0]?.fields[0]?.def).toBe(Object.values(shadow?.props ?? {})[0]);
    expect(Object.isFrozen(list)).toBe(true);
    expect(Object.isFrozen(list[0]?.fields[0]?.path)).toBe(true);
  });

  it("an unknown type: known false, no fields; no modifiers: none", () => {
    expect(
      clipModifierSections({ modifiers: [{ id: "g", type: "Glow" }] }, BUILTIN_MODIFIERS),
    ).toEqual([{ id: "g", title: "Glow", known: false, fields: [] }]);
    expect(clipModifierSections({}, BUILTIN_MODIFIERS)).toEqual([]);
  });

  it("a repeated id (a malformed project): one section, the first, as an edit by id finds it", () => {
    const list = clipModifierSections(
      {
        modifiers: [
          { id: "m", type: "Shadow" },
          { id: "n", type: "Blur" },
          { id: "m", type: "Blur" },
        ],
      },
      BUILTIN_MODIFIERS,
    );
    expect(list.map((s) => [s.id, s.title])).toEqual([
      ["m", "Shadow"],
      ["n", "Blur"],
    ]);
  });
});
