/**
 * The shared reading of a clip's value and its keys (`ui/editing/keyframes.ts`, M3 Task 33): the
 * Inspector's keyframe control, the Timeline's diamonds (Task 34) and the Preview's handles
 * (Task 35) all read a value, its keys and the key under the playhead here.
 */
import { describe, expect, it } from "vitest";
import {
  indexPath,
  keyAt,
  keyControl,
  keyShape,
  keysOf,
  valueIn,
} from "../../src/ui/editing/keyframes.js";

const keyed = (...keys: { id: string; frame: number; value: unknown; easing?: unknown }[]) => ({
  keyframes: keys,
});

const clip = {
  id: "c1",
  props: { size: 40, fill: keyed({ id: "k1", frame: 10, value: "#ffffff" }) },
  transform: { x: 5 },
  modifiers: [
    { id: "m_a", type: "blur", props: { radius: 2 } },
    { id: "m_b", type: "shadow", props: { blur: keyed({ id: "k2", frame: 0, value: 1 }) } },
  ],
};

describe("valueIn", () => {
  it("reads a prop, a transform key and a modifier's prop by the modifier's id", () => {
    expect(valueIn(clip, ["props", "size"])).toBe(40);
    expect(valueIn(clip, ["transform", "x"])).toBe(5);
    expect(valueIn(clip, ["modifiers", "m_a", "props", "radius"])).toBe(2);
    expect(valueIn(clip, ["modifiers", "m_b", "props", "blur"])).toEqual(
      keyed({ id: "k2", frame: 0, value: 1 }),
    );
  });

  it("reads a numeric modifier id even when it equals the modifier's position", () => {
    const radius = keyed({ id: "k", frame: 10, value: 4 });
    const modifier = { id: "0", type: "blur", props: { radius } };
    const path = ["modifiers", "0", "props", "radius"];
    expect(valueIn({ modifiers: [modifier] }, path)).toEqual(radius);
    expect(valueIn({ modifiers: [...clip.modifiers, modifier] }, path)).toEqual(radius);
  });

  it("never reads a list position in place of a missing numeric modifier id", () => {
    const path = ["modifiers", "0", "props", "radius"];
    expect(valueIn(clip, path)).toBeUndefined();
    expect(indexPath(clip, path)).toEqual(path);
  });

  it("is undefined for a value the clip doesn't set", () => {
    expect(valueIn(clip, ["transform", "y"])).toBeUndefined();
    expect(valueIn(clip, ["modifiers", "nope", "props", "radius"])).toBeUndefined();
  });

  it("indexPath names a modifier by its place in the list, as project.json holds it", () => {
    expect(indexPath(clip, ["modifiers", "m_b", "props", "blur"])).toEqual([
      "modifiers",
      "1",
      "props",
      "blur",
    ]);
    expect(indexPath(clip, ["props", "size"])).toEqual(["props", "size"]);
  });
});

describe("keysOf and keyAt", () => {
  const v = keyed({ id: "b", frame: 30, value: 2 }, { id: "a", frame: 10, value: 1 });
  it("lists a keyframed value's keys in frame order, none for a static value", () => {
    expect(keysOf(v).map((k) => k.id)).toEqual(["a", "b"]);
    expect(keysOf(40)).toEqual([]);
    expect(keysOf(undefined)).toEqual([]);
  });
  it("finds the key at a frame", () => {
    expect(keyAt(v, 30)?.id).toBe("b");
    expect(keyAt(v, 20)).toBeUndefined();
    expect(keyAt(40, 0)).toBeUndefined();
  });
});

describe("keyShape", () => {
  it("draws each easing's shape: linear a diamond, an ease eased, hold a square, a curve custom", () => {
    expect(keyShape(undefined, false)).toBe("linear");
    expect(keyShape("linear", false)).toBe("linear");
    expect(keyShape("easeOutCubic", false)).toBe("eased");
    expect(keyShape("easeInOutBack", false)).toBe("eased");
    expect(keyShape("hold", false)).toBe("hold");
    expect(keyShape({ cubicBezier: [0.1, 0.2, 0.3, 1] }, false)).toBe("custom");
  });
  it("draws a discrete value's keys as holds, whatever they say (#2)", () => {
    expect(keyShape("easeOutCubic", true)).toBe("hold");
    expect(keyShape(undefined, true)).toBe("hold");
  });
});

describe("keyControl: the diamond's state over the selected clips", () => {
  const a = keyed(
    { id: "a1", frame: 10, value: 1, easing: "easeOutCubic" },
    { id: "a2", frame: 30, value: 2, easing: "hold" },
  );
  const b = keyed({ id: "b1", frame: 20, value: 1 });

  it("ignores an entire malformed color animation, including the valid key and its jumps", () => {
    const bad = keyed(
      { id: "a", frame: 0, value: "bad" },
      { id: "b", frame: 10, value: "#ffffff" },
    );
    const good = keyed({ id: "c", frame: 10, value: "#000000" });
    for (const frame of [0, 5, 10]) {
      expect(keyControl([bad], frame, "color")).toEqual({
        state: "off",
        shape: "linear",
        animated: false,
      });
    }
    expect(keyControl([bad, good], 10, "color")).toEqual({
      state: "between",
      shape: "linear",
      animated: true,
    });
    expect(keyControl([good], 10, "color").state).toBe("on-key");
  });

  it("is off, with nothing to jump to, when no clip's value is animated", () => {
    expect(keyControl([5, undefined], 10, "number")).toEqual({
      state: "off",
      shape: "linear",
      animated: false,
    });
  });

  it("is on a key at a key's frame, shaped by that key's easing", () => {
    expect(keyControl([a], 10, "number")).toMatchObject({
      state: "on-key",
      shape: "eased",
      animated: true,
      next: 30,
    });
    expect(keyControl([a], 10, "number").prev).toBeUndefined();
    expect(keyControl([a], 30, "number")).toMatchObject({
      state: "on-key",
      shape: "hold",
      prev: 10,
    });
  });

  it("is between between keys, shaped by the key before, with both neighbours", () => {
    expect(keyControl([a], 20, "number")).toEqual({
      state: "between",
      shape: "eased",
      animated: true,
      prev: 10,
      next: 30,
    });
  });

  it("is between outside the keys too: the value is animated, the playhead has no key", () => {
    expect(keyControl([a], 5, "number")).toEqual({
      state: "between",
      shape: "eased",
      animated: true,
      next: 10,
    });
    expect(keyControl([a], 40, "number")).toEqual({
      state: "between",
      shape: "hold",
      animated: true,
      prev: 30,
    });
  });

  it("over several clips: on a key only when every clip has one there; neighbours from all", () => {
    expect(keyControl([a, b], 10, "number")).toMatchObject({ state: "between", next: 20 });
    expect("prev" in keyControl([a, b], 10, "number")).toBe(false);
    expect(keyControl([a, b], 15, "number")).toMatchObject({ prev: 10, next: 20 });
    // one clip static, one animated: animated, never on a key
    expect(keyControl([7, a], 10, "number")).toMatchObject({ state: "between", animated: true });
    const c = keyed({ id: "c1", frame: 10, value: 3 });
    expect(keyControl([a, c], 10, "number").state).toBe("on-key");
  });

  it("a discrete value's diamond is a hold square", () => {
    expect(keyControl([a], 10, "discrete").shape).toBe("hold");
  });
});
