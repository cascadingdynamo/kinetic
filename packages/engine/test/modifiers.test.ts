import { describe, expect, it } from "vitest";
import {
  type BoundsEnv,
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  type ComponentRegistry,
  clipBounds,
  type DrawItem,
  defaultProps,
  defaultTransform,
  defineComponent,
  defineModifier,
  getModifier,
  type ModifierRegistry,
  modifierTypes,
  type RenderAssets,
  type ResolvableProject,
  renderFrame,
  resolveFrame,
} from "../src/index.js";
import { type Call, fakeCtx } from "./fake-ctx.js";

const W = 200;
const H = 100;
const assets: RenderAssets = { images: new Map(), fonts: new Map([["f", "Inter"]]) };

const Mark = defineComponent<unknown>({
  name: "Mark",
  props: {},
  draw: (ctx) => ctx.fillRect(1, 2, 3, 4),
});
const components: ComponentRegistry = new Map([["Mark", Mark]]);

function item(modifiers?: DrawItem["modifiers"]): DrawItem {
  return {
    clipId: "c",
    component: "Mark",
    props: {},
    transform: defaultTransform(W, H),
    time: { frame: 0, clipFrame: 0, clipDuration: 10, progress: 0, fps: 30, width: W, height: H },
    propIssues: [],
    ...(modifiers ? { modifiers } : {}),
  };
}

function draw(it: DrawItem, mods: ModifierRegistry = BUILTIN_MODIFIERS) {
  const { ctx, calls } = fakeCtx();
  const { errors } = renderFrame(
    { frame: 0, width: W, height: H, background: "#000000", items: [it] },
    ctx,
    components,
    assets,
    new Set(),
    mods,
  );
  return { calls, errors };
}

/** The clip's own fillRect (the background fill is the first one). */
const clipRect = (calls: Call[]) => calls.filter((c) => c.op === "fillRect")[1];

describe("defineModifier", () => {
  it("rejects a bad type, a non-prop and a missing apply", () => {
    const ok = { type: "Glow", props: {}, apply: () => {} };
    expect(() => defineModifier({ ...ok, type: "glow" })).toThrow(/PascalCase/);
    expect(() => defineModifier({ ...ok, props: { r: 3 as never } })).toThrow(/prop "r"/);
    expect(() => defineModifier({ ...ok, apply: undefined as never })).toThrow(/apply/);
    expect(defineModifier(ok).type).toBe("Glow");
  });
});

describe("built-in modifiers", () => {
  it("are Shadow and Blur, found by type", () => {
    expect(modifierTypes()).toEqual(["Blur", "Shadow"]);
    expect(getModifier("Shadow")?.type).toBe("Shadow");
    expect(getModifier("Nope")).toBeUndefined();
  });

  it("Shadow: color, blur 0–200, x, y, opacity 0–1, all animatable", () => {
    const s = getModifier("Shadow");
    expect(Object.keys(s?.props ?? {})).toEqual(["color", "blur", "x", "y", "opacity"]);
    expect(s?.props.blur?.meta).toMatchObject({ min: 0, max: 200 });
    expect(s?.props.opacity?.meta).toMatchObject({ min: 0, max: 1 });
    for (const pd of Object.values(s?.props ?? {})) expect(pd.animatable).toBe(true);
  });

  it("Blur: radius 0–200, animatable", () => {
    const b = getModifier("Blur");
    expect(Object.keys(b?.props ?? {})).toEqual(["radius"]);
    expect(b?.props.radius).toMatchObject({ animatable: true, meta: { min: 0, max: 200 } });
  });

  it("Shadow sets the canvas shadow before the clip draws", () => {
    const props = { color: "#102030", blur: 12, x: 4, y: -6, opacity: 0.5 };
    const { calls, errors } = draw(item([{ type: "Shadow", props }]));
    expect(errors).toEqual([]);
    const at = calls.indexOf(clipRect(calls) as Call);
    const sets = calls.slice(0, at).filter((c) => c.op.startsWith("set:shadow"));
    expect(sets.map((c) => [c.op, c.args[0]])).toEqual([
      ["set:shadowColor", "#10203080"],
      ["set:shadowBlur", 12],
      ["set:shadowOffsetX", 4],
      ["set:shadowOffsetY", -6],
    ]);
  });

  it("Blur adds to the canvas filter before the clip draws; radius 0 leaves it alone", () => {
    const { calls } = draw(item([{ type: "Blur", props: { radius: 7 } }]));
    const at = calls.indexOf(clipRect(calls) as Call);
    const filters = calls.slice(0, at).filter((c) => c.op === "set:filter");
    expect(filters.at(-1)?.args[0]).toBe("blur(7px)");
    const zero = draw(item([{ type: "Blur", props: { radius: 0 } }])).calls;
    expect(zero.filter((c) => c.op === "set:filter")).toHaveLength(1); // the clean-slate reset
  });

  it("modifier state does not leak into the next clip", () => {
    const { ctx, calls } = fakeCtx();
    renderFrame(
      {
        frame: 0,
        width: W,
        height: H,
        background: "#000000",
        items: [item([{ type: "Blur", props: { radius: 3 } }]), item()],
      },
      ctx,
      components,
      assets,
    );
    const depthAtEnd = calls.filter((c) => c.op === "save").length;
    expect(calls.filter((c) => c.op === "restore")).toHaveLength(depthAtEnd);
  });

  it("modifiers apply in array order, each wrapping the rest", () => {
    const log: string[] = [];
    const rec = (type: string) =>
      defineModifier({
        type,
        props: {},
        apply(_ctx, _props, drawClip) {
          log.push(`${type}>`);
          drawClip();
          log.push(`<${type}`);
        },
      });
    const mods: ModifierRegistry = new Map([
      ["First", rec("First")],
      ["Second", rec("Second")],
    ]);
    const { calls } = draw(
      item([
        { type: "Second", props: {} },
        { type: "First", props: {} },
      ]),
      mods,
    );
    expect(log).toEqual(["Second>", "First>", "<First", "<Second"]);
    expect(clipRect(calls)?.args).toEqual([1, 2, 3, 4]);
  });

  it("a throwing modifier is a clip error with a placeholder", () => {
    const bad = defineModifier({
      type: "Bad",
      props: {},
      apply: () => {
        throw new Error("nope");
      },
    });
    const { errors } = draw(item([{ type: "Bad", props: {} }]), new Map([["Bad", bad]]));
    expect(errors.map((e) => [e.kind, e.message])).toEqual([["draw-threw", "nope"]]);
  });
});

describe("resolveFrame modifiers", () => {
  const project = (modifiers: unknown[]): ResolvableProject => ({
    settings: { width: W, height: H, fps: 30, durationFrames: 100, background: "#000000" },
    tracks: [
      {
        kind: "visual",
        clips: [{ id: "c", component: "Mark", from: 0, duration: 100, props: {}, modifiers }],
      },
    ] as never,
  });

  it("resolves keyframed modifier props and fills defaults", () => {
    const pr = project([
      {
        id: "m1",
        type: "Shadow",
        props: {
          x: {
            keyframes: [
              { frame: 0, value: 0 },
              { frame: 10, value: 20 },
            ],
          },
        },
      },
    ]);
    const mods = resolveFrame(pr, components, 5).items[0]?.modifiers;
    expect(mods).toEqual([
      {
        type: "Shadow",
        props: { ...defaultProps(getModifier("Shadow") as never), x: 10 },
      },
    ]);
  });

  it("drops a disabled modifier, so it draws nothing extra", () => {
    const pr = project([{ id: "m1", type: "Blur", enabled: false, props: { radius: 9 } }]);
    const it = resolveFrame(pr, components, 0).items[0] as DrawItem;
    expect(it.modifiers).toEqual([]);
    expect(draw(it).calls).toEqual(draw(item()).calls);
  });

  it("skips an unknown type and falls back on a bad value, noting both", () => {
    const pr = project([
      { id: "m1", type: "Sparkle", props: {} },
      { id: "m2", type: "Blur", props: { radius: 999 } },
    ]);
    const it = resolveFrame(pr, components, 0).items[0];
    expect(it?.modifiers).toEqual([{ type: "Blur", props: { radius: 4 } }]);
    expect(it?.propIssues).toEqual(["modifiers.m1", "modifiers.m2.radius"]);
  });
});

describe("component bounds", () => {
  /** 10 px per character, size-high ink box. */
  const env: BoundsEnv = {
    width: W,
    height: H,
    font: (id) => {
      if (id !== "f") throw new Error(`no font ${id}`);
      return "Inter";
    },
    measureText(text, style) {
      const size = Number.parseFloat(/(\d+(?:\.\d+)?)px/.exec(style.font)?.[1] ?? "10");
      const width = text.length * 10;
      const left =
        style.textAlign === "center" ? width / 2 : style.textAlign === "right" ? width : 0;
      return {
        width,
        actualBoundingBoxLeft: left,
        actualBoundingBoxRight: width - left,
        actualBoundingBoxAscent: size * 0.7,
        actualBoundingBoxDescent: size * 0.3,
      } as TextMetrics;
    },
  };
  const boundsOf = (name: string, props: Record<string, unknown> = {}) => {
    const def = BUILTIN_COMPONENTS.get(name);
    if (!def) throw new Error(name);
    return clipBounds(def, props, env);
  };

  it("every built-in declares bounds", () => {
    for (const def of BUILTIN_COMPONENTS.values()) expect(typeof def.bounds).toBe("function");
  });

  it("Rect and Image: their box, centred on the frame", () => {
    expect(boundsOf("Rect", { w: 40, h: 20 })).toEqual({ x: 80, y: 40, width: 40, height: 20 });
    expect(boundsOf("Image", { w: 60, h: 30 })).toEqual({ x: 70, y: 35, width: 60, height: 30 });
  });

  it("Gradient: the whole frame", () => {
    expect(boundsOf("Gradient")).toEqual({ x: 0, y: 0, width: W, height: H });
  });

  it("Caption: its box", () => {
    // text 4 chars = 40, padding 5 → 50 wide; size 20 + 10 → 30 high; centre (100, 50 + 7)
    expect(boundsOf("Caption", { text: "abcd", font: "f", size: 20, padding: 5, y: 7 })).toEqual({
      x: 75,
      y: 42,
      width: 50,
      height: 30,
    });
  });

  it("Text: its line boxes, for each alignment", () => {
    const base = { font: "f", size: 10, lineHeight: 2, text: "ab\nabcd" };
    // two lines, step 20 → 40 high, centred on y 50; widest line 40
    expect(boundsOf("Text", base)).toEqual({ x: 80, y: 30, width: 40, height: 40 });
    expect(boundsOf("Text", { ...base, align: "left", maxWidth: 100 })).toEqual({
      x: 50,
      y: 30,
      width: 40,
      height: 40,
    });
    expect(boundsOf("Text", { ...base, align: "right", maxWidth: 100 })).toEqual({
      x: 110,
      y: 30,
      width: 40,
      height: 40,
    });
  });

  it("clipBounds: undefined without bounds, null when bounds throws or is not finite", () => {
    expect(clipBounds(Mark, {}, env)).toBeUndefined();
    const throws = defineComponent<unknown>({
      name: "T",
      props: {},
      draw: () => {},
      bounds: () => {
        throw new Error("x");
      },
    });
    expect(clipBounds(throws, {}, env)).toBeNull();
    const nan = defineComponent<unknown>({
      name: "N",
      props: {},
      draw: () => {},
      bounds: () => ({ x: Number.NaN, y: 0, width: 1, height: 1 }),
    });
    expect(clipBounds(nan, {}, env)).toBeNull();
    // A missing font asset is not a crash either.
    expect(boundsOf("Caption", { font: "missing" })).toBeNull();
  });

  it("defineComponent rejects a bounds that is not a function", () => {
    expect(() =>
      defineComponent({ name: "B", props: {}, draw: () => {}, bounds: 3 as never }),
    ).toThrow(/bounds/);
  });
});
