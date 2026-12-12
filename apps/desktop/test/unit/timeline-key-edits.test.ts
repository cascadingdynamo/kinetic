/** Task 34. Exercise the same operations the gesture and typed frame submit, including Undo. */
import { EASING_NAMES } from "@kinetic/engine";
import {
  applyBatch,
  createOperationContext,
  lockedTrackOfRefusal,
  type OperationCall,
} from "@kinetic/project";
import { describe, expect, it } from "vitest";
import {
  easingCalls,
  easingChoices,
  moveKeys,
  resolveKeyEdit,
} from "../../src/ui/panels/timeline/model/key-edits.js";
import { buildTimeline } from "../../src/ui/panels/timeline/model/model.js";

const custom = { cubicBezier: [0.25, 0, 0.5, 1] };
const doc = {
  schemaVersion: 2,
  settings: { width: 100, height: 100, fps: 30, durationFrames: 100, background: "#000000" },
  tracks: [
    {
      id: "t1",
      name: "One",
      kind: "visual",
      clips: [
        {
          id: "box",
          component: "Rect",
          from: 0,
          duration: 30,
          props: {},
          transform: {
            x: {
              keyframes: [
                { id: "a", frame: 5, value: 10, easing: custom },
                { id: "b", frame: 6, value: 20, easing: "hold" },
                { id: "c", frame: 8, value: 30 },
                { id: "trimmed", frame: 31, value: 40 },
              ],
            },
          },
        },
      ],
    },
    {
      id: "t2",
      name: "Two",
      kind: "visual",
      clips: [
        {
          id: "other",
          component: "Rect",
          from: 0,
          duration: 30,
          props: {},
          modifiers: [
            {
              id: "0",
              type: "Blur",
              props: {
                radius: { keyframes: [{ id: "r", frame: 3, value: 7, easing: "easeInQuad" }] },
              },
            },
          ],
        },
      ],
    },
  ],
};
const model = buildTimeline(doc);
function edit(id: string, selected: string[] = []) {
  const e = resolveKeyEdit(model, doc, id, selected);
  if (!e) throw new Error("expected a key");
  return e;
}

function roundTrip(calls: OperationCall[]) {
  const ctx = createOperationContext(null);
  const result = applyBatch(doc, calls, ctx);
  if ("problem" in result) throw new Error(result.problem);
  const undo = applyBatch(result.doc, result.inverse, ctx);
  if ("problem" in undo) throw new Error(undo.problem);
  expect(undo.doc).toEqual(doc);
  return result.doc;
}

describe("Timeline key edits", () => {
  it.each([
    { target: 6.2, frames: [6, 7], order: ["b", "a"] },
    { target: 4.1, frames: [4, 5], order: ["a", "b"] },
  ])("moves adjacent keys to $target in one reversible batch", ({ target, frames, order }) => {
    const move = moveKeys(edit("a", ["b", "a"]), target);
    expect(move.calls.map((c) => c.payload)).toMatchObject(order.map((key) => ({ key })));
    const after = roundTrip(move.calls) as typeof doc;
    const clip = after.tracks[0]?.clips[0];
    if (!clip || !("transform" in clip)) throw new Error("Missing transform");
    expect(clip.transform.x.keyframes.slice(0, 2)).toEqual([
      { id: "a", frame: frames[0], value: 10, easing: custom },
      { id: "b", frame: frames[1], value: 20, easing: "hold" },
    ]);
  });

  it("limits the whole selection at zero, including another clip's numeric modifier id", () => {
    const move = moveKeys(edit("b", ["a", "b", "r"]), -1);
    expect(move.delta).toBe(-3);
    expect(move.calls.map((c) => c.payload)).toMatchObject([
      { clip: "other", path: ["modifiers", "0", "props", "radius"], key: "r", frame: 0, value: 7 },
      { key: "a", frame: 2 },
      { key: "b", frame: 3 },
    ]);
    roundTrip(move.calls);
  });

  it("cancels stale groups and ignores the old group when a different key is pressed", () => {
    expect(resolveKeyEdit(model, doc, "missing", [])).toBeNull();
    expect(resolveKeyEdit(model, doc, "a", ["a", "missing"])).toBeNull();
    expect(resolveKeyEdit(model, { tracks: [] }, "a", [])).toBeNull();
    expect(moveKeys(edit("r", ["a", "b"]), 5).calls).toHaveLength(1);
  });

  it("never partially moves into another key, even one beyond the trim", () => {
    const e = edit("a", ["a", "b", "r"]);
    expect(moveKeys(e, 7)).toMatchObject({ calls: [], collision: "c" });
    expect(moveKeys(e, 30)).toMatchObject({ calls: [], collision: "trimmed" });
    expect(moveKeys(e, 5.4).calls).toEqual([]);
    expect(moveKeys(e, NaN).calls).toEqual([]);
    roundTrip(moveKeys(e, 9).calls);
  });

  it("lets the shared lock refusal identify the locked track and refuse the batch", () => {
    const locked = { ...doc, tracks: doc.tracks.map((t) => ({ ...t, locked: t.id === "t2" })) };
    const e = resolveKeyEdit(buildTimeline(locked), locked, "a", ["a", "r"]);
    if (!e) throw new Error("expected the locked key too");
    const result = applyBatch(locked, moveKeys(e, 7).calls, createOperationContext(null));
    if (!("problem" in result)) throw new Error("expected a lock refusal");
    expect(lockedTrackOfRefusal(result.refusal)).toBe("t2");
  });

  it("lists each named easing once, with cubic presets first and Custom checked for a curve", () => {
    const options = easingChoices(edit("a"), false);
    expect(options.checked).toBe("custom");
    expect(options.common).toEqual([
      "linear",
      "easeInCubic",
      "easeOutCubic",
      "easeInOutCubic",
      "hold",
    ]);
    expect([...options.common, ...options.more].sort()).toEqual([...EASING_NAMES].sort());
    expect(easingChoices(edit("c"), false).checked).toBe("linear");
    expect(easingChoices(edit("r"), false).checked).toBe("easeInQuad");
  });

  it("changes the outgoing curve without touching the frame, value or peers", () => {
    const e = edit("a", ["a", "b"]);
    const calls = easingCalls(e, "linear", false);
    expect(calls).toEqual([
      {
        type: "setKeyframe",
        payload: {
          clip: "box",
          path: ["transform", "x"],
          key: "a",
          frame: 5,
          value: 10,
          easing: null,
        },
      },
    ]);
    roundTrip(calls);
    roundTrip(easingCalls(e, "easeOutCubic", false));
    expect(easingCalls(edit("b"), "hold", false)).toEqual([]);
  });

  it("discrete values show only Hold and never rewrite their stored curve", () => {
    const e = edit("a");
    expect(easingChoices(e, true)).toEqual({ common: ["hold"], more: [], checked: "hold" });
    expect(easingCalls(e, "easeOutCubic", true)).toEqual([]);
    expect(easingCalls(e, "hold", true)).toEqual([]);
  });
});
