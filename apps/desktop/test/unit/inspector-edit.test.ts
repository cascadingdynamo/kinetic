/**
 * How an Inspector field's edits reach the history (`ui/panels/inspector/inspector-edit.ts`): a
 * change outside a gesture is one batch of yours, with the merge key of what it changed, so two
 * parts of one value (a colour's hex and alpha) never join one Undo step (review R9).
 */
import { describe, expect, it, vi } from "vitest";

const applyBatch = vi.fn(async () => ({ ok: true }));
vi.mock("../../src/ui/history.js", () => ({
  applyBatch,
  beginGesture: vi.fn(),
  cancelGesture: vi.fn(),
  commitGesture: vi.fn(),
  previewGesture: vi.fn(),
}));
const { gestureEdit } = await import("../../src/ui/panels/inspector/inspector-edit.js");

describe("gestureEdit's merge key", () => {
  it("is read for each change, from what the change is", () => {
    const call = { type: "setProp", payload: {} };
    const edit = gestureEdit(
      (_v: string, _part: "rgb" | "alpha") => [call],
      (_v, part) => `k:${part}`,
    );
    edit.onCommit("#000000", "rgb");
    edit.onCommit("#00000080", "alpha");
    expect(applyBatch.mock.calls.map((c) => (c as unknown[])[1])).toEqual([
      { by: "you", merge: "k:rgb" },
      { by: "you", merge: "k:alpha" },
    ]);
  });
});
