/**
 * The one "animated value" path (`ui/editing/edit-value.ts`, M3 Task 33, owner answer 8): every
 * editor of a value (the Inspector, the Preview's handles, the Timeline) asks `editValue` which
 * operation an edit is, so an animated value changed at a frame without a key gets one there.
 * The keyframe control's toggle and Stop Animating build their batches here too.
 */
import { describe, expect, it } from "vitest";
import { editValue, keyToggleCalls, stopAnimatingCalls } from "../../src/ui/editing/edit-value.js";

const keyed = (...keys: { id: string; frame: number; value: unknown; easing?: unknown }[]) => ({
  keyframes: keys,
});
const still = { id: "still", props: { size: 40 }, transform: {} };
const moving = {
  id: "moving",
  props: {
    size: keyed(
      { id: "k1", frame: 10, value: 10, easing: "easeOutCubic" },
      { id: "k2", frame: 30, value: 30 },
    ),
  },
};
const path = ["props", "size"];

describe("editValue: the three cases", () => {
  it("a static value: setProp", () => {
    expect(editValue({ clip: still, path, value: 50, frame: 20 })).toEqual([
      { type: "setProp", payload: { clip: "still", path, value: 50 } },
    ]);
  });

  it("an animated value with a key at the frame: that key changes (its easing is kept)", () => {
    expect(editValue({ clip: moving, path, value: 15, frame: 10 })).toEqual([
      { type: "setKeyframe", payload: { clip: "moving", path, key: "k1", frame: 10, value: 15 } },
    ]);
  });

  it("an animated value with no key at the frame: a new key there", () => {
    expect(editValue({ clip: moving, path, value: 22, frame: 20 })).toEqual([
      {
        type: "setKeyframe",
        payload: { clip: "moving", path, frame: 20, easing: "easeOutCubic", value: 22 },
      },
    ]);
  });

  it("only inherits easing inside the segment a new key splits", () => {
    const easing = { cubicBezier: [0.3, 0, 0.5, 1] };
    const clip = {
      id: "a",
      props: {
        size: keyed(
          { id: "a1", frame: 10, value: 10, easing },
          { id: "a2", frame: 20, value: 20, easing: "hold" },
        ),
      },
    };
    for (const frame of [5, 15, 25]) {
      for (const calls of [
        editValue({ clip, path, frame, value: 8 }),
        keyToggleCalls([clip], path, frame, "number"),
      ]) {
        if (frame === 15) expect(calls[0]?.payload).toMatchObject({ easing });
        else expect(calls[0]?.payload).not.toHaveProperty("easing");
      }
    }
  });

  it.each([{ keyframes: [] }, { keyframes: [null] }, { keyframes: [{}] }])(
    "leaves invalid key lists to the operation when the diamond is pressed: %j",
    (raw) => {
      const empty = { id: "empty", props: { size: raw } };
      expect(keyToggleCalls([empty], path, 8, "number")).toEqual([
        { type: "setAnimated", payload: { clip: "empty", path, frame: 8, animated: true } },
      ]);
    },
  );

  it("a value the clip doesn't set (its default shows) is static", () => {
    expect(editValue({ clip: still, path: ["transform", "x"], value: 3, frame: 0 })).toEqual([
      { type: "setProp", payload: { clip: "still", path: ["transform", "x"], value: 3 } },
    ]);
  });

  it("a modifier's value is read by the modifier's id", () => {
    const clip = {
      id: "m",
      modifiers: [
        { id: "blur1", type: "blur", props: { radius: keyed({ id: "r", frame: 0, value: 1 }) } },
      ],
    };
    const p = ["modifiers", "blur1", "props", "radius"];
    expect(editValue({ clip, path: p, value: 4, frame: 0 })).toEqual([
      { type: "setKeyframe", payload: { clip: "m", path: p, key: "r", frame: 0, value: 4 } },
    ]);
  });
});

describe("keyToggleCalls: the diamond's click", () => {
  it("every clip static: each becomes animated with a key at the playhead", () => {
    expect(keyToggleCalls([still, { ...still, id: "still2" }], path, 12, "number")).toEqual([
      { type: "setAnimated", payload: { clip: "still", path, animated: true, frame: 12 } },
      { type: "setAnimated", payload: { clip: "still2", path, animated: true, frame: 12 } },
    ]);
  });

  it("between keys: a key at the playhead, with the value drawn there", () => {
    expect(keyToggleCalls([moving], path, 20, "number")).toEqual([
      {
        type: "setKeyframe",
        payload: {
          clip: "moving",
          path,
          frame: 20,
          easing: "easeOutCubic",
          value: expect.any(Number),
        },
      },
    ]);
    const call = keyToggleCalls([moving], path, 20, "number")[0] as {
      payload: { value: number };
    };
    // the eased segment from 10 to 30 draws something between the two keys at 20
    expect(call.payload.value).toBeGreaterThan(10);
    expect(call.payload.value).toBeLessThan(30);
  });

  it("on a key: that key is removed", () => {
    expect(keyToggleCalls([moving], path, 30, "number")).toEqual([
      { type: "removeKeyframe", payload: { clip: "moving", path, key: "k2" } },
    ]);
  });

  it("on a value's only key: the value goes back to static, holding what it shows", () => {
    const one = { id: "one", props: { size: keyed({ id: "only", frame: 5, value: 9 }) } };
    expect(keyToggleCalls([one], path, 5, "number")).toEqual([
      { type: "setAnimated", payload: { clip: "one", path, animated: false, frame: 5 } },
    ]);
  });

  it("several clips, some animated: every clip gets a key at the playhead, one batch", () => {
    expect(keyToggleCalls([still, moving], path, 10, "number")).toEqual([
      { type: "setAnimated", payload: { clip: "still", path, animated: true, frame: 10 } },
    ]);
    expect(keyToggleCalls([still, moving], path, 20, "number")).toEqual([
      { type: "setAnimated", payload: { clip: "still", path, animated: true, frame: 20 } },
      {
        type: "setKeyframe",
        payload: {
          clip: "moving",
          path,
          frame: 20,
          easing: "easeOutCubic",
          value: expect.any(Number),
        },
      },
    ]);
  });

  it("several clips all on a key: each clip's key is removed", () => {
    const other = {
      id: "other",
      props: { size: keyed({ id: "o1", frame: 10, value: 1 }, { id: "o2", frame: 50, value: 2 }) },
    };
    expect(keyToggleCalls([moving, other], path, 10, "number")).toEqual([
      { type: "removeKeyframe", payload: { clip: "moving", path, key: "k1" } },
      { type: "removeKeyframe", payload: { clip: "other", path, key: "o1" } },
    ]);
  });
});

describe("stopAnimatingCalls", () => {
  it("makes each animated clip's value static at the playhead; a static clip gets nothing", () => {
    expect(stopAnimatingCalls([still, moving], path, 20)).toEqual([
      { type: "setAnimated", payload: { clip: "moving", path, animated: false, frame: 20 } },
    ]);
    expect(stopAnimatingCalls([still], path, 20)).toEqual([]);
  });
});
