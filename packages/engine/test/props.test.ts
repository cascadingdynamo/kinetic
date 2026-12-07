import { describe, expect, it } from "vitest";
import { defaultProps, PROP_KIND_TRAITS, type PropDef, p, propValueSchema } from "../src/props.js";

const ok = (d: ReturnType<typeof p.text>, v: unknown) => propValueSchema(d).safeParse(v).success;

describe("propValueSchema", () => {
  it("number", () => {
    const d = p.number({ min: 0, max: 10 });
    expect(ok(d, 5)).toBe(true);
    expect(ok(d, { keyframes: [{ frame: 0, value: 1 }] })).toBe(true);
    expect(ok(d, 11)).toBe(false);
    expect(ok(d, "5")).toBe(false);
    expect(ok(d, { keyframes: [] })).toBe(false);
    expect(ok(d, { keyframes: [{ frame: 0, value: 11 }] })).toBe(false);
    // a key may sit before frame 0 (ADR 0014): it shapes the motion and never plays
    expect(ok(d, { keyframes: [{ frame: -1, value: 1 }] })).toBe(true);
    expect(ok(d, { keyframes: [{ frame: 1.5, value: 1 }] })).toBe(false);
  });
  it("int", () => {
    const d = p.int({ min: 0 });
    expect(ok(d, 3)).toBe(true);
    expect(ok(d, 3.5)).toBe(false);
  });
  it("non-animatable rejects keyframes", () => {
    expect(ok(p.text(), { keyframes: [{ frame: 0, value: "a" }] })).toBe(false);
    expect(ok(p.number({ animatable: false }), { keyframes: [{ frame: 0, value: 1 }] })).toBe(
      false,
    );
  });
  it("color", () => {
    expect(ok(p.color(), "red")).toBe(false);
    expect(ok(p.color(), "#ff00aa")).toBe(true);
    expect(ok(p.color(), "#FF00AA80")).toBe(true);
    expect(ok(p.color(), { keyframes: [{ frame: 0, value: "#ff00aa" }] })).toBe(true);
  });
  it("select", () => {
    expect(ok(p.select({ options: ["a", "b"] }), "c")).toBe(false);
    expect(ok(p.select({ options: ["a", "b"] }), "a")).toBe(true);
  });
  it("asset accepts any string", () => {
    expect(ok(p.asset({ kind: "image" }), "anything")).toBe(true);
    expect(ok(p.asset({ kind: "image" }), 3)).toBe(false);
  });
  it("list of object", () => {
    const d = p.list(p.object({ label: p.text(), value: p.number({ min: 0 }) }));
    expect(ok(d, [{ label: "x", value: 1 }])).toBe(true);
    expect(ok(d, [{ label: "x", value: -1 }])).toBe(false);
  });
  it("keyframe easing", () => {
    const d = p.number();
    const kf = (easing: unknown) => ({ keyframes: [{ frame: 0, value: 1, easing }] });
    expect(ok(d, kf("easeInOutCubic"))).toBe(true);
    expect(ok(d, kf("bogus"))).toBe(false);
    expect(ok(d, kf({ cubicBezier: [0.1, 0.2, 0.3, 0.4] }))).toBe(true);
    expect(ok(d, kf({ cubicBezier: [1.5, 0, 0.5, 1] }))).toBe(false);
    expect(ok(d, kf({ cubicBezier: [0, 0, 0.5, Number.NaN] }))).toBe(false);
  });
});

describe("defaultProps", () => {
  it("uses explicit and implicit defaults", () => {
    expect(defaultProps({ props: { size: p.number({ default: 3 }), on: p.boolean() } })).toEqual({
      size: 3,
      on: false,
    });
    expect(
      defaultProps({
        props: {
          t: p.text(),
          n: p.number({ min: 2 }),
          i: p.int(),
          c: p.color(),
          s: p.select({ options: ["x", "y"] }),
          l: p.list(p.text()),
          a: p.asset({ kind: "font" }),
          o: p.object({ q: p.int({ default: 4 }) }),
        },
      }),
    ).toEqual({ t: "", n: 2, i: 0, c: "#ffffff", s: "x", l: [], a: "", o: { q: 4 } });
  });
});

describe("PROP_KIND_TRAITS", () => {
  it("is the one source of each builder's animatable default", () => {
    const made: Record<string, PropDef> = {
      text: p.text(),
      number: p.number(),
      int: p.int(),
      color: p.color(),
      boolean: p.boolean(),
      select: p.select({ options: ["a"] }),
      asset: p.asset({ kind: "image" }),
      list: p.list(p.text()),
      object: p.object({}),
    };
    expect(Object.keys(made).sort()).toEqual(Object.keys(PROP_KIND_TRAITS).sort());
    for (const [kind, def] of Object.entries(made)) {
      expect(def.kind).toBe(kind);
      expect(def.animatable, kind).toBe(PROP_KIND_TRAITS[def.kind].animatableByDefault);
    }
  });
});
