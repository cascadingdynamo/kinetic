import { describe, expect, it } from "vitest";
import {
  type ComponentRegistry,
  type DrawItem,
  type DrawList,
  defaultTransform,
  defineComponent,
  ERROR_PLACEHOLDER_COLOR,
  p,
  type RenderAssets,
  renderFrame,
} from "../src/index.js";
import { type Call, fakeCtx } from "./fake-ctx.js";

const W = 200;
const H = 100;
const assets: RenderAssets = { images: new Map(), fonts: new Map() };

function item(clipId: string, component: string, props: object = {}, tf: object = {}): DrawItem {
  return {
    clipId,
    seed: clipId,
    component,
    props: props as Record<string, unknown>,
    transform: { ...defaultTransform(W, H), ...tf },
    time: { frame: 3, clipFrame: 3, clipDuration: 10, progress: 0.3, fps: 30, width: W, height: H },
    propIssues: [],
  };
}
const list = (...items: DrawItem[]): DrawList => ({
  frame: 3,
  width: W,
  height: H,
  background: "#123456",
  items,
});
const ops = (calls: Call[], ...names: string[]) => calls.filter((c) => names.includes(c.op));

const Mark = defineComponent<{ n: number }>({
  name: "Mark",
  props: { n: p.number() },
  draw: (ctx, props) => ctx.fillRect(props.n, 0, 1, 1),
});
const Boom = defineComponent<unknown>({
  name: "Boom",
  props: {},
  draw: () => {
    throw new Error("kaboom");
  },
});
const registry = (...defs: ComponentRegistry extends ReadonlyMap<string, infer D> ? D[] : never) =>
  new Map(defs.map((d) => [d.name, d])) as ComponentRegistry;

describe("renderFrame", () => {
  it("locates only failures and keeps exceptions out of the result", () => {
    const { ctx } = fakeCtx();
    const location = { file: "components/Boom.ts", line: 4, column: 11 };
    const caught: unknown[] = [];
    const { errors } = renderFrame(
      list(item("a", "Mark"), item("b", "Boom")),
      ctx,
      registry(Mark, Boom),
      assets,
      {
        locateError(error) {
          caught.push(error);
          return location;
        },
      },
    );
    expect(caught).toEqual([new Error("kaboom")]);
    expect(errors).toEqual([
      {
        clipId: "b",
        component: "Boom",
        frame: 3,
        kind: "draw-threw",
        message: '"kaboom"',
        said: { form: "threw", text: "kaboom" },
        location,
      },
    ]);
  });

  it("still reports a clip if locating its error throws", () => {
    const { ctx } = fakeCtx();
    const { errors } = renderFrame(list(item("b", "Boom")), ctx, registry(Boom), assets, {
      locateError() {
        throw new Error("unreadable stack");
      },
    });
    expect(errors[0]?.message).toBe('"kaboom"');
    expect(errors[0]).not.toHaveProperty("location");
  });

  it("fills the background first", () => {
    const { ctx, calls } = fakeCtx();
    renderFrame(list(), ctx, registry(), assets);
    const first = ops(calls, "fillRect")[0];
    expect(first?.args).toEqual([0, 0, W, H]);
    expect(first?.fillStyle).toBe("#123456");
  });

  it("draws in list order, each wrapped in save/restore", () => {
    const { ctx, calls } = fakeCtx();
    renderFrame(
      list(item("a", "Mark", { n: 1 }), item("b", "Mark", { n: 2 })),
      ctx,
      registry(Mark),
      assets,
    );
    const seq = ops(calls, "save", "restore", "fillRect").map((c) =>
      c.op === "fillRect" ? `r${String(c.args[0])}` : c.op,
    );
    expect(seq).toEqual(["r0", "save", "r1", "restore", "save", "r2", "restore"]);
  });

  it("applies the transform in order with opacity", () => {
    const { ctx, calls } = fakeCtx();
    const tf = { x: 5, y: 6, rotation: 90, scale: 2, opacity: 0.5, anchorX: 10, anchorY: 20 };
    renderFrame(list(item("a", "Mark", { n: 1 }, tf)), ctx, registry(Mark), assets);
    const t = ops(calls, "transform", "set:globalAlpha");
    expect(t.map((c) => [c.op, ...c.args])).toEqual([
      ["set:globalAlpha", 1],
      ["set:globalAlpha", 0.5],
      ["transform", expect.closeTo(0), 2, -2, expect.closeTo(0), 55, expect.closeTo(6)],
    ]);
  });

  it("a throwing draw yields a placeholder and the next item still renders", () => {
    const { ctx, calls } = fakeCtx();
    const { errors } = renderFrame(
      list(item("a", "Boom"), item("b", "Mark", { n: 7 })),
      ctx,
      registry(Boom, Mark),
      assets,
    );
    expect(errors).toEqual([
      {
        clipId: "a",
        component: "Boom",
        frame: 3,
        message: '"kaboom"',
        said: { form: "threw", text: "kaboom" },
        kind: "draw-threw",
      },
    ]);
    const rects = ops(calls, "fillRect");
    expect(rects[1]?.args).toEqual([0, 0, W, H]);
    expect(rects[1]?.fillStyle).toBe(ERROR_PLACEHOLDER_COLOR);
    expect(rects[2]?.args[0]).toBe(7);
  });

  it("unknown component", () => {
    const { ctx, calls } = fakeCtx();
    const { errors } = renderFrame(list(item("a", "Nope")), ctx, registry(), assets);
    expect(errors[0]?.kind).toBe("unknown-component");
    expect(ops(calls, "fillRect")[1]?.fillStyle).toBe("#ff2d55");
  });

  it("Math.random in draw is an impure-call and is restored", () => {
    const random = Math.random;
    const Bad = defineComponent<unknown>({ name: "Bad", props: {}, draw: () => Math.random() });
    const { ctx } = fakeCtx();
    const { errors } = renderFrame(list(item("a", "Bad")), ctx, registry(Bad), assets);
    expect(errors[0]?.kind).toBe("impure-call");
    expect(Math.random).toBe(random);
  });

  it("missing asset", () => {
    const Img = defineComponent<unknown>({
      name: "Img",
      props: {},
      draw: (_c, _p, _t, h) => void h.image("missing"),
    });
    const { ctx, calls } = fakeCtx();
    const { errors } = renderFrame(list(item("a", "Img")), ctx, registry(Img), assets);
    expect(errors[0]).toMatchObject({ kind: "missing-asset", message: 'Missing asset: "missing"' });
    expect(ops(calls, "fillRect")[1]?.fillStyle).toBe("#ff2d55");
  });

  it("skipped clips get a placeholder and draw is never called", () => {
    let called = 0;
    const C = defineComponent<unknown>({ name: "C", props: {}, draw: () => void called++ });
    const { ctx, calls } = fakeCtx();
    const { errors } = renderFrame(list(item("a", "C")), ctx, registry(C), assets, {
      skip: new Set(["a"]),
    });
    expect(called).toBe(0);
    expect(errors).toEqual([]);
    expect(ops(calls, "fillRect")[1]?.fillStyle).toBe("#ff2d55");
  });

  it("passes props as a deep-frozen clone; mutation is a draw-threw error", () => {
    const props = { nested: { v: 1 } };
    const Mut = defineComponent<{ nested: { v: number } }>({
      name: "Mut",
      props: {},
      draw: (_c, pr) => {
        pr.nested.v = 2;
      },
    });
    const { ctx } = fakeCtx();
    const { errors } = renderFrame(list(item("a", "Mut", props)), ctx, registry(Mut), assets);
    expect(errors[0]?.kind).toBe("draw-threw");
    expect(props.nested.v).toBe(1);
  });

  it("time.random is seeded by clip id; drawComponent nests with the same registry", () => {
    const seen: number[] = [];
    const Inner = defineComponent<unknown>({
      name: "Inner",
      props: {},
      draw: (_c, _p, t) => void seen.push(t.random(1)),
    });
    const Outer = defineComponent<unknown>({
      name: "Outer",
      props: {},
      draw: (_c, _p, t, h) => {
        seen.push(t.random(1));
        h.drawComponent("Inner", {});
      },
    });
    const { ctx } = fakeCtx();
    const { errors } = renderFrame(list(item("a", "Outer")), ctx, registry(Inner, Outer), assets);
    expect(errors).toEqual([]);
    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe(seen[1]);
  });

  describe("ctx state isolation", () => {
    const Leaky = defineComponent<unknown>({
      name: "Leaky",
      props: {},
      draw: (ctx) => {
        ctx.save();
        ctx.save();
        ctx.globalAlpha = 0.1;
        ctx.save();
        throw new Error("leaky");
      },
    });
    const LeakyOk = defineComponent<unknown>({
      name: "LeakyOk",
      props: {},
      draw: (ctx) => {
        ctx.save();
        ctx.globalAlpha = 0.2;
      },
    });
    const Over = defineComponent<unknown>({
      name: "Over",
      props: {},
      draw: (ctx) => {
        ctx.restore();
        ctx.restore();
      },
    });
    const Probe = defineComponent<unknown>({
      name: "Probe",
      props: {},
      draw: (ctx) => {
        ctx.fillStyle = `alpha=${ctx.globalAlpha}`;
        ctx.fillRect(0, 0, 1, 1);
      },
    });

    it("unwinds unbalanced saves when draw throws", () => {
      const f = fakeCtx();
      renderFrame(
        list(item("a", "Leaky"), item("b", "Probe")),
        f.ctx,
        registry(Leaky, Probe),
        assets,
      );
      expect(f.depth()).toBe(0);
      expect(f.state.globalAlpha).toBe(1);
      const rects = ops(f.calls, "fillRect");
      expect(rects[1]?.fillStyle).toBe("#ff2d55");
      expect(rects[2]?.fillStyle).toBe("alpha=1");
    });

    it("unwinds a non-throwing unbalanced save", () => {
      const f = fakeCtx();
      renderFrame(
        list(item("a", "LeakyOk"), item("b", "Probe")),
        f.ctx,
        registry(LeakyOk, Probe),
        assets,
      );
      expect(f.depth()).toBe(0);
      expect(ops(f.calls, "fillRect")[1]?.fillStyle).toBe("alpha=1");
    });

    it("draw cannot restore below its own scope", () => {
      const f = fakeCtx();
      renderFrame(
        list(item("a", "Over"), item("b", "Probe")),
        f.ctx,
        registry(Over, Probe),
        assets,
      );
      expect(f.depth()).toBe(0);
      expect(ops(f.calls, "restore")).toHaveLength(2);
    });

    it("resets state at frame start", () => {
      const f = fakeCtx();
      f.ctx.globalAlpha = 0.3;
      f.ctx.globalCompositeOperation = "multiply";
      renderFrame(list(item("a", "Probe")), f.ctx, registry(Probe), assets);
      expect(ops(f.calls, "setTransform")[0]?.args).toEqual([1, 0, 0, 1, 0, 0]);
      expect(f.state.globalCompositeOperation).toBe("source-over");
      expect(ops(f.calls, "fillRect")[1]?.fillStyle).toBe("alpha=1");
    });

    it("nested drawComponent is scoped and unwound", () => {
      const Child = defineComponent<unknown>({
        name: "Child",
        props: {},
        draw: (ctx) => {
          ctx.save();
          ctx.globalAlpha = 0.5;
        },
      });
      const Parent = defineComponent<unknown>({
        name: "Parent",
        props: {},
        draw: (ctx, _p, _t, h) => {
          h.drawComponent("Child", {});
          ctx.fillStyle = `alpha=${ctx.globalAlpha}`;
          ctx.fillRect(0, 0, 1, 1);
        },
      });
      const f = fakeCtx();
      const { errors } = renderFrame(
        list(item("a", "Parent")),
        f.ctx,
        registry(Child, Parent),
        assets,
      );
      expect(errors).toEqual([]);
      expect(f.depth()).toBe(0);
      expect(ops(f.calls, "fillRect")[1]?.fillStyle).toBe("alpha=1");
    });
  });

  describe("hostile and async draws", () => {
    const throwing = (name: string, fn: () => never) =>
      defineComponent<unknown>({ name, props: {}, draw: fn });
    it.each([
      [
        "null-prototype throw",
        () => {
          throw Object.create(null);
        },
      ],
      [
        "proxy with throwing getPrototypeOf",
        () => {
          throw new Proxy(
            {},
            {
              getPrototypeOf() {
                throw new Error("trap");
              },
            },
          );
        },
      ],
      [
        "error with throwing message getter",
        () => {
          const e = new Error("x");
          Object.defineProperty(e, "message", {
            get() {
              throw new Error("getter");
            },
          });
          throw e;
        },
      ],
    ])("survives %s", (_n, fn) => {
      const f = fakeCtx();
      const { errors } = renderFrame(
        list(item("a", "H"), item("b", "Mark", { n: 9 })),
        f.ctx,
        registry(throwing("H", fn as () => never), Mark),
        assets,
      );
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({
        kind: "draw-threw",
        message: "draw() threw a non-printable value",
      });
      expect(ops(f.calls, "fillRect")[2]?.args[0]).toBe(9);
    });

    it("async draw is a draw-threw error, rejection handled", async () => {
      const A = defineComponent<unknown>({
        name: "A",
        props: {},
        draw: (async () => {
          throw new Error("late");
        }) as never,
      });
      const f = fakeCtx();
      const { errors } = renderFrame(list(item("a", "A")), f.ctx, registry(A), assets);
      expect(errors[0]).toMatchObject({
        kind: "draw-threw",
        message: "draw() must be synchronous (it returned a Promise)",
      });
      expect(ops(f.calls, "fillRect")[1]?.fillStyle).toBe("#ff2d55");
      await new Promise((r) => setTimeout(r, 0));
    });

    it("an impure call swallowed by draw is still reported", () => {
      const S = defineComponent<unknown>({
        name: "S",
        props: {},
        draw: () => {
          try {
            Math.random();
          } catch {}
        },
      });
      const { errors } = renderFrame(list(item("a", "S")), fakeCtx().ctx, registry(S), assets);
      expect(errors[0]?.kind).toBe("impure-call");
    });
  });
});
