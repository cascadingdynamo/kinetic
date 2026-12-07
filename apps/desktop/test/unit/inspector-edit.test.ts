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
      () => (_v: string, _part: "rgb" | "alpha") => [call],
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

describe("a gesture's calls", () => {
  it("come from the document as it was when the gesture began (review N1)", async () => {
    const { previewGesture } = await import("../../src/ui/history.js");
    const preview = vi.mocked(previewGesture);
    preview.mockClear();
    // the field's calls of each render close over the values it shows, which a preview moves
    let shown = 50;
    const edit = gestureEdit(() => {
      const values = shown;
      return (by: number) => [{ type: "setProp", payload: { value: values + by } }];
    });
    edit.onGestureStart();
    for (const by of [1, 2, 3]) {
      edit.onCommit(by);
      shown += by; // the preview re-renders the row with the moved value
    }
    edit.onGestureEnd(true);
    expect(
      preview.mock.calls.map((c) => (c[1] as { payload: { value: number } }[])[0]?.payload.value),
    ).toEqual([51, 52, 53]);
    // outside a gesture each change reads the field's calls of now
    edit.onCommit(1);
    expect((applyBatch.mock.calls.at(-1) as unknown[] | undefined)?.[0]).toEqual([
      { type: "setProp", payload: { value: 57 } },
    ]);
  });
});
