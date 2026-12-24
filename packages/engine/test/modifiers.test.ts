import { describe, expect, it } from "vitest";
import {
  type BoundsEnv,
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  type ComponentRegistry,
  clipBounds,
  createLayerPool,
  type DrawItem,
  defaultProps,
  defaultTransform,
  defineComponent,
  defineModifier,
  ERROR_PLACEHOLDER_COLOR,
  getModifier,
  type Layer,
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
    seed: "c",
    component: "Mark",
    props: {},
    transform: defaultTransform(W, H),
    time: { frame: 0, clipFrame: 0, clipDuration: 10, progress: 0, fps: 30, width: W, height: H },
    propIssues: [],
    ...(modifiers ? { modifiers } : {}),
  };
}

/** Fake layers: each a recording context with a marker canvas, made on demand. */
function fakeLayers() {
  const made: { canvas: { layer: number }; calls: Call[]; size: [number, number] }[] = [];
  const pool = createLayerPool((w, h): Layer => {
    const f = fakeCtx();
    const canvas = { layer: made.length };
    made.push({ canvas, calls: f.calls, size: [w, h] });
    return { canvas: canvas as unknown as CanvasImageSource, ctx: f.ctx };
  });
  return { pool, made };
}

function draw(items: DrawItem[], mods: ModifierRegistry = BUILTIN_MODIFIERS) {
  const { ctx, calls } = fakeCtx();
  const { pool, made } = fakeLayers();
  const { errors } = renderFrame(
    { frame: 0, width: W, height: H, background: "#000000", items },
    ctx,
    components,
    assets,
    { modifiers: mods, layers: pool },
  );
  return { calls, errors, made };
}

/** The pool's layer sizes: rounded up to the next multiple of 64. */
const up64 = (n: number) => Math.ceil(n / 64) * 64;

const ops = (calls: Call[], ...names: string[]) => calls.filter((c) => names.includes(c.op));

describe("defineModifier", () => {
  it("rejects a bad type, a non-prop and a missing apply", () => {
    const ok = { type: "Glow", summary: "Glows.", props: {}, apply: () => {} };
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

  it("a clip with a Shadow draws into a layer, and the layer onto the frame with one shadow", () => {
    const props = { color: "#102030", blur: 12, x: 4, y: -6, opacity: 0.5 };
    const tf = { x: 10, scale: 2 };
    const it = {
      ...item([{ type: "Shadow", props }]),
      transform: { ...defaultTransform(W, H), ...tf },
    };
    const { calls, errors, made } = draw([it]);
    expect(errors).toEqual([]);
    // The clip (and its transform) went to layer 0, cleared first.
    const layer = made[0]?.calls ?? [];
    expect(ops(layer, "clearRect", "fillRect", "transform").map((c) => c.op)).toEqual([
      "clearRect",
      "transform",
      "fillRect",
    ]);
    expect(ops(calls, "fillRect")).toHaveLength(1); // only the background on the frame
    // The frame got the layer once, with the shadow set.
    const onFrame = ops(
      calls,
      "drawImage",
      "set:shadowColor",
      "set:shadowBlur",
      "set:shadowOffsetX",
      "set:shadowOffsetY",
    );
    expect(onFrame.map((c) => [c.op, c.op === "drawImage" ? c.args : c.args[0]])).toEqual([
      ["set:shadowColor", "#10203080"],
      ["set:shadowBlur", 12],
      ["set:shadowOffsetX", 4],
      ["set:shadowOffsetY", -6],
      ["drawImage", [{ layer: 0 }, 0, 0]],
    ]);
    // The frame's own transform is not applied again.
    expect(ops(calls, "transform")).toEqual([]);
  });

  it("Blur draws the layer through a blur filter; radius 0 draws it plain", () => {
    const { calls } = draw([item([{ type: "Blur", props: { radius: 7 } }])]);
    const seq = ops(calls, "set:filter", "drawImage").map((c) => c.args[0]);
    expect(seq).toEqual(["none", "blur(7px)", { layer: 0 }]);
    const zero = draw([item([{ type: "Blur", props: { radius: 0 } }])]).calls;
    expect(ops(zero, "set:filter", "drawImage").map((c) => c.args[0])).toEqual([
      "none",
      { layer: 0 },
    ]);
  });

  it("each built-in says how far past the clip its effect reaches", () => {
    // Measured in Chromium: a shadow blur reaches ~1.45 × blur, a blur filter ~2.75 × radius.
    expect(getModifier("Shadow")?.margin?.({ blur: 12, x: 4, y: -6 })).toBe(24);
    expect(getModifier("Shadow")?.margin?.({ blur: 0, x: 0, y: 0 })).toBe(0);
    expect(getModifier("Blur")?.margin?.({ radius: 7 })).toBe(21);
  });

  it("layers are padded by the chain's summed margin, so off-frame parts are kept", () => {
    const { calls, made } = draw([
      item([
        { type: "Shadow", props: { color: "#000000", blur: 12, x: 4, y: -6, opacity: 1 } },
        { type: "Blur", props: { radius: 7 } },
      ]),
    ]);
    const m = 24 + 21;
    expect(made.map((l) => l.size)).toEqual([
      [up64(W + 2 * m), up64(H + 2 * m)],
      [up64(W + 2 * m), up64(H + 2 * m)],
    ]);
    // The clip is drawn shifted by the margin, before its own transform; layers clear whole.
    const layer0 = made[0]?.calls ?? [];
    expect(ops(layer0, "clearRect")[0]?.args).toEqual([0, 0, up64(W + 2 * m), up64(H + 2 * m)]);
    expect(ops(layer0, "translate")[0]?.args).toEqual([m, m]);
    // The last layer lands on the frame shifted back.
    const back = ops(calls, "translate", "drawImage").map((c) => [c.op, ...c.args]);
    expect(back).toEqual([
      ["translate", -m, -m],
      ["drawImage", { layer: 1 }, 0, 0],
    ]);
  });

  it("a modifier without margin gets none: frame-sized layers, no shift", () => {
    const plain = defineModifier({
      type: "Plain",
      summary: "Test.",
      props: {},
      apply: (dst, src) => dst.drawImage(src, 0, 0),
    });
    const { calls, made } = draw(
      [item([{ type: "Plain", props: {} }])],
      new Map([["Plain", plain]]),
    );
    expect(made.map((l) => l.size)).toEqual([[up64(W), up64(H)]]);
    expect(ops(calls, "translate")).toEqual([]);
  });

  it("defineModifier rejects a margin that is not a function", () => {
    expect(() =>
      defineModifier({
        type: "M",
        summary: "Test.",
        props: {},
        apply: () => {},
        margin: 3 as never,
      }),
    ).toThrow(/margin/);
  });

  it("the pool keeps a layer while it is big enough and remakes it only to grow, in 64 px steps", () => {
    const { pool, made } = fakeLayers();
    const a = pool.layer(0, 100, 100);
    expect(pool.layer(0, 80, 90)).toBe(a);
    expect(pool.layer(0, 128, 128)).toBe(a); // an animated blur growing a little: no new layer
    const b = pool.layer(0, 130, 90);
    expect(b).not.toBe(a);
    expect(made.map((l) => l.size)).toEqual([
      [128, 128],
      [192, 128],
    ]);
    expect([b.width, b.height]).toEqual([192, 128]);
  });

  it("the pool remakes a layer whose drawing was lost with the GPU process, at its size", () => {
    const { pool, made } = fakeLayers();
    const a = pool.layer(0, 100, 100);
    a.ctx.isContextLost = () => true;
    const b = pool.layer(0, 80, 90);
    expect(b).not.toBe(a);
    expect(pool.layer(0, 100, 100)).toBe(b);
    expect(made.map((l) => l.size)).toEqual([
      [128, 128],
      [128, 128],
    ]);
  });

  it("the stack's margin is capped at one frame: a huge Shadow offset renders, layers stay bounded", () => {
    const cap = Math.max(W, H);
    const shadow = { color: "#000000", blur: 10, x: 100000, y: 0, opacity: 1 };
    const { errors, made, calls } = draw([item([{ type: "Shadow", props: shadow }])]);
    expect(errors).toEqual([]);
    expect(made.map((l) => l.size)).toEqual([[up64(W + 2 * cap), up64(H + 2 * cap)]]);
    expect(ops(calls, "translate")[0]?.args).toEqual([-cap, -cap]);
  });

  it("a margin of Infinity is the cap; NaN, negative or not a number is 0", () => {
    const withMargin = (type: string, margin: () => unknown) =>
      defineModifier({
        type,
        summary: "Test.",
        props: {},
        apply: (dst, src) => dst.drawImage(src, 0, 0),
        margin: margin as () => number,
      });
    const sizeFor = (margin: () => unknown) => {
      const def = withMargin("M", margin);
      const r = draw([item([{ type: "M", props: {} }])], new Map([["M", def]]));
      expect(r.errors).toEqual([]);
      return r.made[0]?.size;
    };
    const cap = Math.max(W, H);
    expect(sizeFor(() => Number.POSITIVE_INFINITY)).toEqual([up64(W + 2 * cap), up64(H + 2 * cap)]);
    for (const bad of [Number.NaN, -40, "12", undefined]) {
      expect(sizeFor(() => bad)).toEqual([up64(W), up64(H)]);
    }
  });

  it("a margin that throws is a clip error with a placeholder", () => {
    const bad = defineModifier({
      type: "Bad",
      summary: "Test.",
      props: {},
      apply: (dst, src) => dst.drawImage(src, 0, 0),
      margin: () => {
        throw new Error("no margin");
      },
    });
    const { errors, calls } = draw([item([{ type: "Bad", props: {} }])], new Map([["Bad", bad]]));
    expect(errors.map((e) => [e.kind, e.message])).toEqual([["draw-threw", '"no margin"']]);
    expect(ops(calls, "fillRect").at(-1)?.fillStyle).toBe(ERROR_PLACEHOLDER_COLOR);
  });

  it("a clip without modifiers uses no layer", () => {
    const { calls, made } = draw([item()]);
    expect(made).toEqual([]);
    expect(ops(calls, "fillRect")[1]?.args).toEqual([1, 2, 3, 4]);
  });

  it("modifiers stack in array order, the first innermost, passing each output on", () => {
    const log: string[] = [];
    const rec = (type: string) =>
      defineModifier({
        type,
        summary: "Test.",
        props: {},
        apply(dst, src) {
          log.push(`${type}: ${JSON.stringify(src)}`);
          dst.drawImage(src, 0, 0);
        },
      });
    const mods: ModifierRegistry = new Map([
      ["First", rec("First")],
      ["Second", rec("Second")],
      ["Third", rec("Third")],
    ]);
    const { calls, made } = draw(
      [
        item([
          { type: "First", props: {} },
          { type: "Second", props: {} },
          { type: "Third", props: {} },
        ]),
      ],
      mods,
    );
    // Two layers, ping-ponged: clip → 0, First 0 → 1, Second 1 → 0, Third 0 → frame.
    expect(log).toEqual(['First: {"layer":0}', 'Second: {"layer":1}', 'Third: {"layer":0}']);
    expect(made).toHaveLength(2);
    expect(ops(made[1]?.calls ?? [], "drawImage")[0]?.args[0]).toEqual({ layer: 0 });
    expect(ops(calls, "drawImage").map((c) => c.args[0])).toEqual([{ layer: 0 }]);
    // Each layer is cleared before it is drawn into.
    expect(ops(made[0]?.calls ?? [], "clearRect")).toHaveLength(2);
  });

  it("layers are reused across clips and frames", () => {
    // The larger margin comes first, so the layer never has to grow.
    const { pool, made } = fakeLayers();
    const run = () =>
      renderFrame(
        {
          frame: 0,
          width: W,
          height: H,
          background: "#000000",
          items: [
            item([{ type: "Blur", props: { radius: 3 } }]),
            item([{ type: "Blur", props: { radius: 2 } }]),
          ],
        },
        fakeCtx().ctx,
        components,
        assets,
        { layers: pool },
      );
    run();
    run();
    expect(made).toHaveLength(1);
  });

  it("modifier state does not leak: an unbalanced save or a stray restore is contained", () => {
    const messy = defineModifier({
      type: "Messy",
      summary: "Test.",
      props: {},
      apply(dst, src) {
        dst.restore();
        dst.restore();
        dst.save();
        dst.globalAlpha = 0.1;
        dst.drawImage(src, 0, 0);
      },
    });
    const { ctx, calls } = fakeCtx();
    const { pool } = fakeLayers();
    renderFrame(
      {
        frame: 0,
        width: W,
        height: H,
        background: "#000000",
        items: [item([{ type: "Messy", props: {} }]), item()],
      },
      ctx,
      components,
      assets,
      { modifiers: new Map([["Messy", messy]]), layers: pool },
    );
    expect(ops(calls, "save")).toHaveLength(ops(calls, "restore").length);
    // The next clip draws at full alpha.
    const second = ops(calls, "fillRect").at(-1);
    expect(second?.args).toEqual([1, 2, 3, 4]);
    expect(calls.filter((c) => c.op === "set:globalAlpha").at(-1)?.args[0]).toBe(1);
  });

  it("a modifier runs in the sandbox: an impure call is a clip error", () => {
    const impure = defineModifier({
      type: "Impure",
      summary: "Test.",
      props: {},
      apply(dst, src) {
        dst.globalAlpha = Math.random();
        dst.drawImage(src, 0, 0);
      },
    });
    const { errors } = draw([item([{ type: "Impure", props: {} }])], new Map([["Impure", impure]]));
    expect(errors.map((e) => e.kind)).toEqual(["impure-call"]);
  });

  it("a throwing modifier is a clip error with a placeholder", () => {
    const bad = defineModifier({
      type: "Bad",
      summary: "Test.",
      props: {},
      apply: () => {
        throw new Error("nope");
      },
    });
    const { errors, calls } = draw([item([{ type: "Bad", props: {} }])], new Map([["Bad", bad]]));
    expect(errors.map((e) => [e.kind, e.message])).toEqual([["draw-threw", '"nope"']]);
    expect(ops(calls, "fillRect").at(-1)?.fillStyle).toBe(ERROR_PLACEHOLDER_COLOR);
  });

  it("modifiers without layers are a clip error, not a silent plain draw", () => {
    const { ctx } = fakeCtx();
    const { errors } = renderFrame(
      {
        frame: 0,
        width: W,
        height: H,
        background: "#000000",
        items: [item([{ type: "Blur", props: { radius: 2 } }])],
      },
      ctx,
      components,
      assets,
    );
    expect(errors.map((e) => e.message)).toEqual([expect.stringMatching(/layers/)]);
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
    const off = draw([it]);
    expect(off.calls).toEqual(draw([item()]).calls);
    expect(off.made).toEqual([]);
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
