import { defaultTransform } from "@kinetic/engine";
import { expect, it } from "vitest";
import { handleCalls, resolveTarget } from "../../src/ui/panels/preview/handle-edit.js";
import { timelineDoc } from "./helpers/timeline-doc.js";

const transform = defaultTransform(1920, 1080);
const shown = (clipId: string) => ({ frame: 60, clips: [{ clipId, transform, bounds: null }] });

it("only edits one visual clip drawn at the current playhead", () => {
  const doc = timelineDoc();
  expect(resolveTarget(doc, ["b"], 60, shown("b"))?.clip.id).toBe("b");
  expect(resolveTarget(doc, ["b"], 61, shown("b"))).toBeNull();
  expect(resolveTarget(doc, ["b"], 60, null)).toBeNull();
  expect(resolveTarget(doc, ["b", "d"], 60, shown("b"))).toBeNull();
  expect(resolveTarget(doc, ["d"], 60, shown("b"))).toBeNull();
  for (const id of ["e", "s", "unknown"])
    expect(resolveTarget(doc, [id], 60, shown(id))).toBeNull();
  const off = { tracks: [{ kind: "visual", clips: [{ id: "off", enabled: false }] }] };
  expect(resolveTarget(off, ["off"], 60, shown("off"))).toBeNull();
});

it("uses Inspector edits for each axis and leaves unchanged axes alone", () => {
  const target = resolveTarget(timelineDoc(), ["b"], 60, shown("b"));
  if (!target) throw new Error("missing target");
  expect(handleCalls(target, { x: 0, y: 0 })).toEqual([]);
  expect(handleCalls(target, { x: 12, y: 5 })).toEqual([
    {
      type: "setKeyframe",
      payload: { clip: "b", path: ["transform", "x"], frame: 60, key: "k1", value: 12 },
    },
    { type: "setProp", payload: { clip: "b", path: ["transform", "y"], value: 5 } },
  ]);
  expect(handleCalls({ ...target, frame: 63 }, { x: 5 })).toEqual([
    { type: "setKeyframe", payload: { clip: "b", path: ["transform", "x"], frame: 63, value: 5 } },
  ]);
});
