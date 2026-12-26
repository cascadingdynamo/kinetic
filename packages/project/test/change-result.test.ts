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
  applyOperation,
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

  it("a marker: named, a new one with the id Kinetic made up, and it draws nothing", () => {
    const r = resultOf([
      { type: "addMarker", payload: { marker: { name: "Goal", frame: 60 } } },
      { type: "moveMarker", payload: { marker: "mk_drop", frame: 90 } },
    ]);
    expect(r.created).toEqual([{ id: "mk_new1", name: "Goal" }]);
    expect(r.changed).toEqual([{ id: "mk_drop", name: "Drop" }]);
    expect(r.verify).toEqual({ kind: "none" });
  });

  const EVERY = "Every frame can change: render across the project.";

  it("settings: the whole project, and why", () => {
    expect(resultOf([{ type: "updateSettings", payload: { width: 1280 } }]).verify).toEqual({
      kind: "project",
      why: EVERY,
    });
  });

  it("settings beside a new clip: the frames it knows are kept (#471)", () => {
    const clip = { component: "Rect", from: 200, duration: 30, props: {} };
    expect(
      resultOf([
        { type: "addClip", payload: { track: "main", clip } },
        { type: "updateSettings", payload: { width: 1280 } },
      ]).verify,
    ).toEqual({ kind: "project", why: EVERY, ranges: [{ from: 200, to: 229 }] });
  });

  it("also when the change touched more values than are listed", () => {
    const before = exampleProject();
    const after = structuredClone(before) as typeof before;
    const title = (after.tracks as { clips: { props: object }[] }[])[1]?.clips[0];
    if (title)
      title.props = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`p${i}`, i]));
    const calls = [{ type: "setProp", payload: {} }];
    expect(changeResult(before, after, calls, ctx()).verify).toEqual({
      kind: "frames",
      ranges: [{ from: 0, to: 89 }],
    });
  });

  it("layer order: only the frames where tracks that changed places overlap (#471)", () => {
    const clip = (id: string, from: number, duration: number) => ({
      id,
      component: "Rect",
      from,
      duration,
      props: {},
    });
    const track = (id: string, kind: string, ...clips: object[]) => ({ id, name: id, kind, clips });
    const before = {
      ...exampleProject(),
      tracks: [
        track("a", "visual", clip("a1", 0, 50), clip("a2", 100, 50)),
        track("b", "visual", clip("b1", 40, 20), clip("b2", 60, 45)),
        track("c", "visual", clip("c1", 0, 300)),
        track("s", "audio", clip("s1", 0, 300)),
        track("d", "visual", clip("d1", 200, 10)),
      ],
    };
    const order = (...ids: string[]) => {
      const calls = [{ type: "reorderTracks", payload: { order: ids } }];
      const r = applyBatch(before, calls, ctx());
      if ("problem" in r) throw new Error(r.problem);
      return changeResult(before, r.doc, calls, ctx()).verify;
    };
    expect(order("b", "a", "c", "s", "d")).toEqual({
      kind: "frames",
      ranges: [
        { from: 40, to: 49 },
        { from: 100, to: 104 },
      ],
    });
    // c under both: each frame of theirs
    expect(order("c", "a", "b", "s", "d")).toEqual({
      kind: "frames",
      ranges: [{ from: 0, to: 149 }],
    });
    // nothing overlaps what moved, and sound has no place in the picture
    expect(order("a", "d", "b", "c", "s")).toEqual({
      kind: "frames",
      ranges: [{ from: 200, to: 209 }],
    });
    expect(order("a", "b", "s", "c", "d")).toEqual({ kind: "read" });
  });

  it.each([
    ["a hidden track", { hidden: true }, {}],
    ["a clip that is off", {}, { enabled: false }],
  ])("layer order: %s draws nothing, so it names no frames (#507)", (_, track, clip) => {
    const layer = (id: string, more: object, own: object) => ({
      id,
      name: id,
      kind: "visual",
      ...more,
      clips: [{ id: `${id}1`, component: "Rect", from: 0, duration: 50, props: {}, ...own }],
    });
    const tracks = [layer("a", {}, {}), layer("b", track, clip)];
    const before = { ...exampleProject(), tracks };
    const calls = [{ type: "reorderTracks", payload: { order: ["b", "a"] } }];
    const r = applyBatch(before, calls, ctx());
    if ("problem" in r) throw new Error(r.problem);
    expect(changeResult(before, r.doc, calls, ctx()).verify).toEqual({ kind: "read" });
  });

  it("an asset added: read the project back", () => {
    const r = resultOf([
      { type: "addAsset", payload: { asset: { type: "image", path: "images/b.png" } } },
    ]);
    expect(r.verify).toEqual({ kind: "read" });
    expect(r.created).toEqual([{ id: "a_new1", name: "images/b.png" }]);
  });

  it("an asset's new file: the frames of the clips that show it, a locked one's too", () => {
    const relink = (asset: string, path: string) => ({
      type: "setAssetPath",
      payload: { asset, path },
    });
    const r = resultOf([relink("logo", "images/logo-2.png")]);
    // the asset changed, no clip did
    expect(r.changed).toEqual([{ id: "logo", name: "images/logo-2.png" }]);
    expect(r.verify).toEqual({ kind: "frames", ranges: [{ from: 0, to: 299 }] });
    expect(resultOf([relink("heading", "fonts/b.ttf")]).verify).toEqual({
      kind: "frames",
      ranges: [{ from: 0, to: 89 }],
    });
    // a sound draws no frame, and nothing uses this font
    for (const asset of ["music", "inter"])
      expect(resultOf([relink(asset, "a.bin")]).verify, asset).toEqual({ kind: "read" });
  });

  it("an asset's new file among more changes than are told one by one: the frames all the same", () => {
    const add = (_: unknown, i: number) => ({
      type: "addAsset",
      payload: { asset: { type: "image", path: `images/${i}.png` } },
    });
    const relink = { type: "setAssetPath", payload: { asset: "heading", path: "fonts/b.ttf" } };
    const r = resultOf([relink, ...Array.from({ length: 300 }, add)]);
    expect(r.verify).toEqual({ kind: "frames", ranges: [{ from: 0, to: 89 }] });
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

  it("names the new last frame when the project got shorter than every frame touched (#507)", () => {
    const before = exampleProject();
    const clip = (id: string, from: number) => ({
      id,
      component: "Rect",
      from,
      duration: 50,
      props: {},
    });
    const track = { id: "a", name: "a", kind: "visual", clips: [clip("a1", 0), clip("a2", 100)] };
    const fit = {
      ...before,
      settings: { ...(before.settings as object), durationFrames: "fit" },
      tracks: [track],
    };
    const calls = [{ type: "removeClip", payload: { clip: "a2" } }];
    const r = applyBatch(fit, calls, ctx());
    if ("problem" in r) throw new Error(r.problem);
    expect(changeResult(fit, r.doc, calls, ctx()).verify).toEqual({
      kind: "frames",
      ranges: [{ from: 49, to: 49 }],
    });
  });

  it("names no frame for a clip past the end of a project with a set length (#507)", () => {
    const clip = { id: "late", component: "Rect", from: 400, duration: 30, props: {} };
    const add = { type: "addClip", payload: { track: "main", clip } };
    const edit = {
      type: "setProp",
      payload: { clip: "late", path: ["props", "fill"], value: "#00ff88" },
    };
    for (const calls of [[add], [add, edit]])
      expect(resultOf(calls).verify).toEqual({ kind: "none" });
  });

  it("a marker draws nothing: nothing to render or read back", () => {
    const { markers, ...without } = exampleProject();
    const before = { ...without, markers };
    expect(touchedScope(before, without, touchedValues(before, without))).toEqual({
      project: false,
      read: false,
      ranges: [],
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

it("a title added without a font is accepted with a warning, and can be changed and undone (#495)", () => {
  const before = exampleProject();
  const added: OperationCall = {
    type: "addClip",
    payload: {
      track: "main",
      clip: { id: "bare", component: "Text", from: 200, duration: 30, props: { text: "Hi" } },
    },
  };
  const c = ctx();
  const add = applyOperation(before, added, c);
  if ("problem" in add) throw new Error(add.problem);
  expect(changeResult(before, add.doc, [added], c).warnings).toEqual([
    expect.stringMatching(/^Clip "bare": No font is set in "font": /),
  ]);
  const moved: OperationCall = { type: "moveClip", payload: { clip: "bare", from: 210 } };
  const move = applyOperation(add.doc, moved, c);
  if ("problem" in move) throw new Error(move.problem);
  // only what a change adds is said again
  expect(changeResult(add.doc, move.doc, [moved], c).warnings).toEqual([]);
  const back = applyOperation(move.doc, move.inverse, c);
  if ("problem" in back) throw new Error(back.problem);
  expect(back.doc).toEqual(add.doc);
  const gone = applyOperation(back.doc, add.inverse, c);
  expect("problem" in gone ? gone.problem : gone.doc).toEqual(before);
});
