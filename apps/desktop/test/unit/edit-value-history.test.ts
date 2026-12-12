/**
 * `editValue` through the real history (M3 Task 33): an edit of a value is one entry, however it
 * is made. A scrub of an animated value at a frame with no key adds one key, not one per move; a
 * held arrow is one entry and one key; a mixed selection is one batch; a locked track refuses the
 * whole batch and cues its lock (#55). Main is faked as in `history.test.ts`: the real
 * `applyBatchToText` on an in-memory project.json, with the page's ids.
 */
import {
  applyBatchToText,
  createOperationContext,
  lockedTrackOfRefusal,
  type OperationCall,
  seededContext,
} from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectBatchMeta, ProjectPayload } from "../../src/shared/bridge.js";

type History = typeof import("../../src/ui/history.js");
type Store = typeof import("../../src/ui/store.js");
type EditValue = typeof import("../../src/ui/editing/edit-value.js");

let file: string;
let writes: number;
let h: History;
let store: Store;
let ev: EditValue;

async function main(batch: OperationCall[], meta: ProjectBatchMeta) {
  const r = applyBatchToText(
    file,
    batch,
    seededContext(createOperationContext(null), meta.ids ?? []),
  );
  if ("problem" in r) {
    const locked = lockedTrackOfRefusal(r.refusal);
    const problem =
      locked === undefined
        ? { key: "project.write.refused" }
        : { key: "project.write.trackLocked", track: locked, name: locked };
    return { problem, reason: r.problem };
  }
  if (r.touched.length === 0) return { inverse: r.inverse, touched: [] };
  file = r.text;
  writes++;
  return {
    inverse: r.inverse,
    touched: r.touched,
    write: writes,
    exact: { before: `h${writes - 1}`, after: `h${writes}` },
  };
}

const X = ["transform", "x"];
const keyed = (...keys: { id: string; frame: number; value: number }[]) => ({ keyframes: keys });
const DOC = {
  schemaVersion: 2,
  settings: { width: 100, height: 100, fps: 30, durationFrames: 300, background: "#000000" },
  tracks: [
    {
      id: "t0",
      name: "Zero",
      kind: "visual",
      clips: [
        { id: "still", component: "Rect", from: 0, duration: 100, props: {}, transform: { x: 5 } },
      ],
    },
    {
      id: "t1",
      name: "One",
      kind: "visual",
      clips: [
        {
          id: "moving",
          component: "Rect",
          from: 0,
          duration: 100,
          props: {},
          modifiers: [
            {
              id: "b",
              type: "Blur",
              props: {
                radius: keyed({ id: "r1", frame: 0, value: 2 }, { id: "r2", frame: 30, value: 8 }),
              },
            },
          ],
          transform: {
            x: keyed({ id: "k1", frame: 0, value: 0 }, { id: "k2", frame: 40, value: 40 }),
          },
        },
      ],
    },
    {
      id: "t2",
      name: "Two",
      kind: "visual",
      clips: [{ id: "other", component: "Rect", from: 0, duration: 100, props: {} }],
    },
  ],
};
type Clip = Record<string, unknown> & { id: string };
const START = `${JSON.stringify(DOC, null, 2)}\n`;
const disk = () => JSON.parse(file) as typeof DOC;
const shownDoc = () => store.useStore.getState().project?.load.project as typeof DOC;
const clipIn = (d: typeof DOC, id: string) =>
  d.tracks.flatMap((t) => t.clips as Clip[]).find((c) => c.id === id) as Clip;
const xOf = (d: typeof DOC, id: string) => (clipIn(d, id).transform as { x: unknown }).x;

beforeEach(async () => {
  file = START;
  writes = 0;
  vi.stubGlobal("window", {
    kinetic: {
      project: { applyBatch: vi.fn(main) },
      output: { append: vi.fn(async () => {}) },
    },
  });
  vi.resetModules();
  h = await import("../../src/ui/history.js");
  store = await import("../../src/ui/store.js");
  ev = await import("../../src/ui/editing/edit-value.js");
  const payload: ProjectPayload = {
    dir: "/p",
    name: "p",
    load: { project: JSON.parse(file), componentCode: "", assets: [] },
    problems: [],
    changed: ["project.json"],
    reason: "open",
    prefs: {},
    writes: 0,
  };
  h.gatePayload(payload, (p) => store.useStore.getState().applyPayload(p));
});
afterEach(() => vi.unstubAllGlobals());

/** Each clip's calls for `value` at `frame`, read from the document shown now. */
const editsNow = (ids: string[], value: number, frame: number): OperationCall[] =>
  ids.flatMap((id) => ev.editValue({ clip: clipIn(shownDoc(), id), path: X, value, frame }));

describe("an edit of an animated value is one entry", () => {
  it("a scrub at a frame with no key: one new key, one entry, whatever the moves", async () => {
    const g = h.beginGesture();
    // the calls are read once, at the scrub's start (gestureEdit)
    const atStart = clipIn(shownDoc(), "moving");
    const callsFor = (v: number) => ev.editValue({ clip: atStart, path: X, value: v, frame: 20 });
    for (let v = 21; v <= 30; v++) h.previewGesture(g, callsFor(v));
    expect(await h.commitGesture(g, { by: "you" })).toBe(true);
    expect(xOf(disk(), "moving")).toEqual({
      keyframes: [
        { id: "k1", frame: 0, value: 0 },
        expect.objectContaining({ frame: 20, value: 30 }),
        { id: "k2", frame: 40, value: 40 },
      ],
    });
    await h.undo();
    expect(file).toBe(START);
    expect(h.canUndo()).toBe(false);
  });

  it("a held arrow (writes with one merge key): one new key, then that key changes; one entry", async () => {
    await h.applyBatch(editsNow(["moving"], 21, 20), { by: "you", merge: "x" });
    // the second write is read after the first shows: the key at 20 is there now
    const second = editsNow(["moving"], 22, 20);
    expect(second[0]?.type).toBe("setKeyframe");
    expect((second[0]?.payload as { key?: string } | undefined)?.key).toBeDefined();
    await h.applyBatch(second, { by: "you", merge: "x" });
    const keys = (xOf(disk(), "moving") as { keyframes: { frame: number; value: number }[] })
      .keyframes;
    expect(keys.map((k) => [k.frame, k.value])).toEqual([
      [0, 0],
      [20, 22],
      [40, 40],
    ]);
    await h.undo();
    expect(file).toBe(START);
    expect(h.canUndo()).toBe(false);
  });

  it("keeps rapid edits at different frames in separate Undo entries", async () => {
    for (const frame of [20, 30]) {
      const calls = editsNow(["moving"], 80, frame);
      await h.applyBatch(calls, { by: "you", merge: ev.valueMergeKey("x", calls) });
    }
    await h.undo();
    expect(xOf(disk(), "moving")).toMatchObject({
      keyframes: [{ frame: 0 }, { frame: 20, value: 80 }, { frame: 40 }],
    });
    await h.undo();
    expect(file).toBe(START);
  });

  it("resets an animated modifier to its static default in one undoable batch", async () => {
    const { resetCalls } = await import("../../src/ui/panels/inspector/modifiers-model.js");
    const clip = clipIn(shownDoc(), "moving");
    const path = ["modifiers", "b", "props", "radius"];
    const calls = resetCalls(clip, [{ path, default: 4 }], 10);
    expect(await h.applyBatch(calls, { by: "you" })).toBe(true);
    expect(clipIn(disk(), "moving").modifiers).toMatchObject([{ props: { radius: 4 } }]);
    await h.undo();
    expect(file).toBe(START);
    expect(h.canUndo()).toBe(false);
  });

  it("a mixed selection: the static clip's value is set, the animated one keyed, one batch", async () => {
    const calls = editsNow(["still", "moving"], 9, 10);
    expect(calls.map((c) => c.type)).toEqual(["setProp", "setKeyframe"]);
    expect(await h.applyBatch(calls, { by: "you" })).toBe(true);
    expect(xOf(disk(), "still")).toBe(9);
    expect((xOf(disk(), "moving") as { keyframes: unknown[] }).keyframes).toHaveLength(3);
    await h.undo();
    expect(file).toBe(START);
  });

  it("the diamond on a mixed selection keys every clip in one entry; Stop Animating is one", async () => {
    await h.applyBatch(
      ev.keyToggleCalls(
        ["still", "moving"].map((id) => clipIn(shownDoc(), id)),
        X,
        20,
        "number",
      ),
      { by: "you" },
    );
    expect((xOf(disk(), "still") as { keyframes: unknown[] }).keyframes).toHaveLength(1);
    expect((xOf(disk(), "moving") as { keyframes: unknown[] }).keyframes).toHaveLength(3);
    await h.applyBatch(
      ev.stopAnimatingCalls(
        ["still", "moving"].map((id) => clipIn(shownDoc(), id)),
        X,
        20,
      ),
      { by: "you" },
    );
    expect(typeof xOf(disk(), "still")).toBe("number");
    expect(xOf(disk(), "moving")).toBe(20);
    await h.undo();
    await h.undo();
    expect(file).toBe(START);
  });

  it("a locked track refuses the whole batch and cues its lock once (#55)", async () => {
    await h.applyOp({ type: "setTrackMeta", payload: { track: "t2", locked: true } }, "you");
    const before = file;
    const heard: string[] = [];
    const off = h.onTrackLockRefused((t) => heard.push(t));
    expect(await h.applyBatch(editsNow(["moving", "other"], 7, 20), { by: "you" })).toBe(false);
    expect(file).toBe(before);
    expect(xOf(shownDoc(), "moving")).toEqual(xOf(disk(), "moving"));
    expect(heard).toEqual(["t2"]);
    off();
  });
});
