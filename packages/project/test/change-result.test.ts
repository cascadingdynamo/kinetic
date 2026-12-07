/**
 * One result shape for every successful edit (Task 47): `ChangeResult { applied, changed,
 * created, verify, warnings }`. `verify` comes from the operations' `about.verify` and the
 * change's scope (`touchedScope`, frame-ranges.ts): none for names and settings that draw
 * nothing, the frames a clip change touched (several disjoint ranges when it touched several),
 * the whole project for size, frame rate or layer order, or a read back.
 */
import { BUILTIN_COMPONENTS } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import {
  applyBatch,
  changeResult,
  createOperationContext,
  exampleProject,
  getOperation,
  type Operation,
  type OperationCall,
  publicOperationTypes,
  touchedScope,
  touchedValues,
} from "../src/index.js";

const ctx = () => {
  let n = 0;
  return { ...createOperationContext(BUILTIN_COMPONENTS), newId: (p: string) => `${p}_new${++n}` };
};

function resultOf(calls: OperationCall[]) {
  const before = exampleProject();
  const c = ctx();
  const r = applyBatch(before, calls, c);
  if ("problem" in r) throw new Error(r.problem);
  return changeResult(before, r.doc, calls, c);
}

describe("changeResult", () => {
  it("a move: the clip changed, and the frames it left and covers now", () => {
    expect(resultOf([{ type: "moveClip", payload: { clip: "box", from: 200 } }])).toEqual({
      applied: 1,
      changed: [{ id: "box", name: "box" }],
      created: [],
      verify: {
        kind: "frames",
        ranges: [
          { from: 120, to: 179 },
          { from: 200, to: 259 },
        ],
      },
      warnings: [],
    });
  });

  it("two clips far apart: two disjoint ranges", () => {
    const r = resultOf([
      { type: "setProp", payload: { clip: "box", path: ["props", "fill"], value: "#00ff88" } },
      { type: "setProp", payload: { clip: "title", path: ["props", "text"], value: "Hi" } },
    ]);
    expect(r.applied).toBe(2);
    expect(r.verify).toEqual({
      kind: "frames",
      ranges: [
        { from: 0, to: 89 },
        { from: 120, to: 179 },
      ],
    });
    expect(r.changed.map((x: { id: string }) => x.id)).toEqual(["title", "box"]);
  });

  it("a new clip is created, with its name", () => {
    const r = resultOf([
      {
        type: "addClip",
        payload: {
          track: "main",
          clip: { component: "Rect", from: 200, duration: 30, name: "Card", props: {} },
        },
      },
    ]);
    expect(r.created).toEqual([{ id: "c_new1", name: "Card" }]);
    expect(r.verify).toEqual({ kind: "frames", ranges: [{ from: 200, to: 229 }] });
  });

  it("a rename draws nothing: verify none", () => {
    const r = resultOf([{ type: "setClipMeta", payload: { clip: "box", name: "Card" } }]);
    expect(r.verify).toEqual({ kind: "none" });
    expect(r.changed).toEqual([{ id: "box", name: "Card" }]);
  });

  it("settings and layer order: the whole project", () => {
    expect(resultOf([{ type: "updateSettings", payload: { width: 1280 } }]).verify).toEqual({
      kind: "project",
    });
    expect(
      resultOf([
        { type: "reorderTracks", payload: { order: ["main", "background", "locked", "audio"] } },
      ]).verify,
    ).toEqual({ kind: "project" });
  });

  it("an asset added: read the project back", () => {
    const r = resultOf([
      { type: "addAsset", payload: { asset: { type: "image", path: "images/b.png" } } },
    ]);
    expect(r.verify).toEqual({ kind: "read" });
    expect(r.created).toEqual([{ id: "a_new1", name: "images/b.png" }]);
  });

  it("a removed clip is named in changed, as it was", () => {
    expect(resultOf([{ type: "removeClip", payload: { clip: "box" } }])).toMatchObject({
      changed: [{ id: "box", name: "box" }],
      verify: { kind: "frames", ranges: [{ from: 120, to: 179 }] },
    });
  });

  it("names a validation warning the change added, not one that was there", () => {
    const before = exampleProject();
    const after = structuredClone(before) as typeof before;
    const box = (after.tracks as { clips: { id: string; transform?: object }[] }[])[1]?.clips[1];
    if (box) box.transform = { wobble: 3 };
    const calls = [{ type: "setProp", payload: {} }];
    expect(changeResult(before, after, calls, ctx()).warnings).toEqual([
      'Clip "box": Unknown transform key "wobble"',
    ]);
    expect(changeResult(after, after, calls, ctx()).warnings).toEqual([]);
  });

  it("every public operation's example gives a result with a verify kind its about allows", () => {
    for (const type of publicOperationTypes()) {
      const op = getOperation(type) as Operation<unknown>;
      const call = { type, payload: op.about?.example };
      const r = resultOf([call]);
      const kind = op.about?.verify.kind;
      expect(r.applied, type).toBe(1);
      // the examples stay within their about's kind; the scope may lower it (a rename under
      // "frames" is none) and, for a frames operation that changes the settings or the layers'
      // order, raise it to project (none of the examples do)
      const rank: Record<string, number> = { none: 0, read: 1, frames: 2, project: 3 };
      expect(rank[r.verify.kind], type).toBeLessThanOrEqual(rank[kind ?? "project"] ?? 3);
      if (r.verify.kind === "frames") expect(r.verify.ranges.length, type).toBeGreaterThan(0);
    }
  });
});

describe("touchedScope", () => {
  it("clamps ranges to the project's length and merges touching ones", () => {
    const before = exampleProject();
    const after = structuredClone(before) as typeof before;
    const tracks = after.tracks as { clips: { id: string; from: number; duration: number }[] }[];
    const box = tracks[1]?.clips[1] as { from: number; duration: number };
    box.from = 280; // 280-339, past the end at 299
    const title = tracks[1]?.clips[0] as { duration: number };
    title.duration = 120; // 0-119, touching box's old start
    expect(touchedScope(before, after, touchedValues(before, after))).toEqual({
      project: false,
      read: false,
      ranges: [
        { from: 0, to: 179 },
        { from: 280, to: 299 },
      ],
    });
  });

  it("an audio clip draws no frame: read", () => {
    const before = exampleProject();
    const after = structuredClone(before) as typeof before;
    const audio = (after.tracks as { clips: { duration: number }[] }[])[3]?.clips[0];
    if (audio) audio.duration = 200;
    expect(touchedScope(before, after, touchedValues(before, after))).toEqual({
      project: false,
      read: true,
      ranges: [],
    });
  });
});
