/**
 * Your changes and an agent's, undone in the other order through the page's history (#78): Undo
 * gives back exactly the project from before, with no question when there is nothing to ask.
 * P1: a call of the agent's batch that changed nothing (a trim to the frame the clip already ends
 * at) left an undo that re-applied it after you had undone yours. P2: removals undone out of
 * order put tracks and clips back at stale indexes. Main is faked by the real `applyBatchToText`
 * on an in-memory project.json, as in history.test.ts.
 */
import { BUILTIN_COMPONENTS } from "@kinetic/engine";
import {
  applyBatchToText,
  clashesWith,
  createOperationContext,
  type OperationCall,
  rebaseCalls,
  seededContext,
  shiftsOf,
  undoFootprint,
} from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectBatchMeta, ProjectPayload } from "../../src/shared/bridge.js";

type History = typeof import("../../src/ui/history.js");
type Store = typeof import("../../src/ui/store.js");

let file = "";
let writes = 0;
let h: History;
let store: Store;
let asked = 0;

async function main(batch: OperationCall[], meta: ProjectBatchMeta) {
  const ctx = seededContext(createOperationContext(BUILTIN_COMPONENTS), meta.ids ?? []);
  const r = applyBatchToText(file, batch, ctx, { step: meta.step ?? "change" });
  if ("problem" in r) return { problem: { key: "project.write.refused" }, reason: r.problem };
  if (r.touched.length === 0) return { inverse: r.inverse, touched: [] };
  file = r.text;
  writes++;
  return { inverse: r.inverse, touched: r.touched, write: writes };
}

const clip = (id: string, from: number, more: object = {}) => ({
  id,
  component: "Box",
  from,
  duration: 30,
  props: {},
  ...more,
});

const DOC = {
  schemaVersion: 3,
  settings: { width: 100, height: 100, fps: 30, durationFrames: 300, background: "#000000" },
  // written by hand: the rule for a new path refuses it (#206)
  assets: [{ id: "pic", note: "mine", path: "/media/p.png", type: "image" }],
  tracks: [
    {
      id: "t1",
      name: "One",
      kind: "visual",
      clips: [
        clip("c1", 0),
        clip("c2", 60, {
          modifiers: [
            { id: "m1", type: "Shadow", props: {} },
            { id: "m2", type: "Blur", props: {} },
          ],
        }),
        clip("c3", 120),
      ],
    },
    { id: "t2", name: "Two", kind: "visual", clips: [] },
    { id: "t3", name: "Three", kind: "visual", clips: [] },
  ],
};

beforeEach(async () => {
  file = `${JSON.stringify(DOC, null, 2)}\n`;
  writes = 0;
  asked = 0;
  vi.stubGlobal("window", {
    kinetic: { project: { applyBatch: vi.fn(main) }, output: { append: vi.fn(async () => {}) } },
  });
  vi.resetModules();
  h = await import("../../src/ui/history.js");
  store = await import("../../src/ui/store.js");
  const p = {
    dir: "/p",
    name: "p",
    load: { project: JSON.parse(file), componentCode: "", assets: [] },
    problems: [],
    changed: ["project.json"],
    reason: "open",
    prefs: {},
    writes: 0,
  } as unknown as ProjectPayload;
  h.gatePayload(p, (x) => store.useStore.getState().applyPayload(x));
  h.setConflictChooser(async () => {
    asked++;
    return true;
  });
});
afterEach(() => vi.unstubAllGlobals());

const call = (type: string, payload: unknown): OperationCall => ({ type, payload });

async function run(by: "you" | `agent:${string}`, calls: OperationCall[]) {
  await h.applyBatch(calls, { by });
  await h.changesAnswered();
}

async function undo(track: "you" | "others") {
  await h.undo(track);
  await h.changesAnswered();
}

describe("undo out of order through the history (#78)", () => {
  it.each(["start", "end"])("a %s trim protects duration without claiming a later name", (edge) => {
    const reach = undoFootprint([], [call("trimClip", { clip: "c2", edge, frame: 75 })]);
    expect(clashesWith(reach, [{ clip: "c2", path: ["duration"] }])).toBe(true);
    expect(clashesWith(reach, [{ clip: "c2", path: ["name"] }])).toBe(false);
  });
  const reorderCases = [
    call("moveClip", { clip: "c2", from: 63, index: 0 }),
    call("moveClips", { clips: ["c2"], by: 3, indexes: [0] }),
    call("moveClips", { clips: ["c1", "c2"], by: 3, indexes: [1, 0] }),
  ];
  it.each(reorderCases)(
    "a nudge keeps the undo of an earlier explicit reorder %j",
    async (reorder) => {
      const start = file;
      const nudge = call("moveClips", { clips: ["c2"], by: 6 });
      const only = applyBatchToText(file, [nudge], createOperationContext(BUILTIN_COMPONENTS));
      if ("problem" in only) throw new Error(only.problem);
      await run("agent:bot", [reorder]);
      const moved = file;
      await run("you", [nudge]);
      const both = file;
      expect(writes).toBe(2);
      await undo("others");
      expect(file).toBe(only.text);
      await undo("you");
      expect(file).toBe(start);
      await h.redo("you");
      await h.changesAnswered();
      await h.redo("others");
      await h.changesAnswered();
      expect(file).toBe(both);
      await undo("you");
      expect(file).toBe(moved);
      await undo("others");
      expect(file).toBe(start);
      expect(asked).toBe(0);
    },
  );

  it.each(reorderCases)(
    "undoing an earlier nudge keeps your explicit reorder %j",
    async (reorder) => {
      const first = file;
      await run("agent:bot", [call("moveClips", { clips: ["c2"], by: 6 })]);
      await run("you", [reorder]);
      const both = file;
      expect(writes).toBe(2);
      await undo("others");
      expect(JSON.parse(file).tracks[0].clips.map((c: { id: string }) => c.id)).toEqual([
        "c2",
        "c1",
        "c3",
      ]);
      await undo("you");
      expect(file).toBe(first);
      await h.redo("you");
      await h.changesAnswered();
      await h.redo("others");
      await h.changesAnswered();
      expect(file).toBe(both);
      expect(asked).toBe(0);
    },
  );

  it.each([
    ["end", 105, "start", 70],
    ["start", 70, "end", 105],
  ] as const)(
    "protects a previous duration after trimming the %s to %i and %s to %i",
    async (edge, frame, other, end) => {
      const first = file;
      await run("you", [call("trimClip", { clip: "c2", edge: "end", frame: 95 })]);
      await run("agent:bot", [
        call("trimClip", { clip: "c2", edge, frame }),
        call("trimClip", { clip: "c2", edge: other, frame: end }),
      ]);
      const both = file;
      expect(writes).toBe(2);
      expect(JSON.parse(file).tracks[0].clips[1]).toMatchObject({ from: 70, duration: 35 });
      const decline = vi.fn(async () => false);
      h.setConflictChooser(decline);
      await undo("you");
      expect(decline).toHaveBeenCalledOnce();
      expect(file).toBe(both);
      await undo("others");
      await undo("you");
      expect(file).toBe(first);
    },
  );
  it.each([
    ["a trim's end", call("trimClip", { clip: "c2", edge: "end", frame: 73 })],
    ["a trim's start", call("trimClip", { clip: "c2", edge: "start", frame: 69 })],
    ["the track order", call("reorderTracks", { order: ["t3", "t1", "t2"] })],
    ["a modifier's place", call("moveModifier", { clip: "c2", modifier: "m2", index: 0 })],
  ])(
    "the agent's batch repeating your change of %s: undoing both gives back the file (P1)",
    async (_n, c) => {
      const first = file;
      await run("you", [c]);
      await run("agent:bot", [call("setTrackMeta", { track: "t2", name: "Agent's" }), c]);
      await undo("you");
      await undo("others");
      expect(file).toBe(first);
      expect(asked).toBe(0);
    },
  );

  it.each([
    ["m1", 1, 0, ["new", "m1", "m2"]],
    ["m2", 0, 2, ["m1", "m2", "new"]],
  ] as const)(
    "undoing a move of %s keeps a later insertion at the edge",
    async (modifier, index, at, order) => {
      const first = file;
      await run("agent:bot", [call("moveModifier", { clip: "c2", modifier, index })]);
      await run("you", [
        call("addModifier", { clip: "c2", modifier: { id: "new", type: "Blur" }, index: at }),
      ]);
      const both = file;
      expect(writes).toBe(2);
      await undo("others");
      const mods = JSON.parse(file).tracks[0].clips[1].modifiers;
      expect(mods.map((m: { id: string }) => m.id)).toEqual(order);
      await h.redo("others");
      expect(file).toBe(both);
      await undo("others");
      await undo("you");
      expect(file).toBe(first);
      expect(asked).toBe(0);
    },
  );

  // P1 seeds 3246, 3816 and 38109: the agent removed and restored the same track in one batch.
  it.each([
    [
      "a layer reorder keeps your clip name",
      [
        call("removeTrack", { track: "t1" }),
        call("reorderTracks", { order: ["t3", "t2"] }),
        call("addTrack", { track: DOC.tracks[0], index: 1 }),
      ],
      call("setClipMeta", { clip: "c2", name: "Yours" }),
    ],
    [
      "a frame rate change keeps your modifier order",
      [
        call("removeTrack", { track: "t1" }),
        call("addTrack", { track: DOC.tracks[0], index: 0 }),
        call("updateSettings", { fps: 24 }),
      ],
      call("moveModifier", { clip: "c2", modifier: "m2", index: 0 }),
    ],
    [
      "a track name change keeps your frame rate",
      [
        call("removeTrack", { track: "t2" }),
        call("addTrack", { track: { ...DOC.tracks[1], name: "Titles" }, index: 1 }),
      ],
      call("updateSettings", { fps: 25 }),
    ],
  ] as [string, OperationCall[], OperationCall][])("undoing %s", async (_, batch, yours) => {
    const first = file;
    const alone = applyBatchToText(first, [yours], createOperationContext(BUILTIN_COMPONENTS));
    if ("problem" in alone) throw new Error(alone.problem);
    await run("agent:bot", batch);
    await run("you", [yours]);
    expect(writes).toBe(2);
    const both = file;
    await undo("others");
    expect(file).toBe(alone.text);
    await h.redo("others");
    await h.changesAnswered();
    expect(file).toBe(both);
    await undo("others");
    await undo("you");
    expect(file).toBe(first);
    expect(asked).toBe(0);
  });

  it("Undo asks before shifting a later key across a move, trim and move back", async () => {
    const batch = [
      call("moveClip", { clip: "c2", from: 180 }),
      call("trimClip", { clip: "c2", edge: "start", frame: 195 }),
      call("moveClip", { clip: "c2", from: 60 }),
    ];
    const change = applyBatchToText(file, batch, createOperationContext(BUILTIN_COMPONENTS));
    if ("problem" in change) throw new Error(change.problem);
    await run("agent:bot", batch);
    await run("you", [
      call("setAnimated", { clip: "c2", path: ["transform", "x"], animated: true, frame: 60 }),
    ]);
    const both = file;
    expect(writes).toBe(2);
    // Undo moves the clip by +135 and -120. Undoing the trim itself never moves the key.
    const back = applyBatchToText(file, change.inverse, createOperationContext(BUILTIN_COMPONENTS));
    if ("problem" in back) throw new Error(back.problem);
    expect(JSON.parse(back.text).tracks[0].clips[1]).toMatchObject({
      from: 60,
      duration: 30,
      transform: { x: { keyframes: [{ frame: 75 }] } },
    });
    const redo = applyBatchToText(
      back.text,
      back.inverse,
      createOperationContext(BUILTIN_COMPONENTS),
    );
    if ("problem" in redo) throw new Error(redo.problem);
    expect(redo.text).toBe(both);
    const decline = vi.fn(async () => false);
    h.setConflictChooser(decline);
    await undo("others");
    expect(decline).toHaveBeenCalledOnce();
    expect(file).toBe(both);
    expect(writes).toBe(2);
  });

  const layers = call("reorderTracks", { order: ["t3", "t2", "t1"] });
  it.each<["you" | "others", OperationCall]>([
    ["others", layers],
    ["you", layers],
    [
      "others",
      call("addTrack", { index: 1, track: { id: "extra", kind: "visual", name: "Yours" } }),
    ],
    ["others", call("addClip", { track: "t1", clip: clip("extra", 180), index: 0 })],
  ])("Undo %s first keeps a group in place after %j", async (who, yours) => {
    const first = file;
    const alone = applyBatchToText(first, [yours], createOperationContext(BUILTIN_COMPONENTS));
    if ("problem" in alone) throw new Error(alone.problem);
    await run("agent:bot", [call("moveClips", { clips: ["c2", "c1"], tracks: 1 })]);
    const moved = file;
    await run("you", [yours]);
    const both = file;
    expect(writes).toBe(2);
    const second = who === "others" ? "you" : "others";
    await undo(who);
    expect(file).toBe(who === "others" ? alone.text : moved);
    await undo(second);
    expect(file).toBe(first);
    await h.redo(second);
    await h.changesAnswered();
    await h.redo(who);
    await h.changesAnswered();
    expect(file).toBe(both);
    expect(asked).toBe(0);
  });

  it("Undo of a group move asks about its removed neighbour and restores clip order", async () => {
    const first = file;
    await run("agent:bot", [call("moveClips", { clips: ["c2"], tracks: 1 })]);
    await run("you", [call("removeClip", { clip: "c1" })]);
    expect(writes).toBe(2);
    await undo("others");
    expect(asked).toBe(1);
    expect(file).toBe(first);
  });

  it("a group from two tracks keeps a later rename when each clip returns a different distance", async () => {
    await run("you", [call("addClip", { track: "t2", clip: clip("c4", 180) })]);
    const later = [
      call("reorderTracks", { order: ["t2", "t1", "t3"] }),
      call("setClipMeta", { clip: "c4", name: "Yours" }),
    ];
    const alone = applyBatchToText(file, later, createOperationContext(BUILTIN_COMPONENTS));
    if ("problem" in alone) throw new Error(alone.problem);
    await run("agent:bot", [call("moveClips", { clips: ["c2", "c4"], tracks: 1, by: 10 })]);
    await run("you", later);
    expect(writes).toBe(3);
    const both = file;
    await undo("others");
    expect(file).toBe(alone.text);
    await h.redo("others");
    await h.changesAnswered();
    expect(file).toBe(both);
    expect(asked).toBe(0);
  });

  it.each(["moveClip", "moveClips"])("%s restores the start of an emptied track", async (type) => {
    if (type === "moveClip")
      await run("you", [call("moveClips", { clips: ["c1", "c3"], tracks: 2 })]);
    const ids = type === "moveClip" ? ["c2"] : ["c1", "c2", "c3"];
    const move =
      type === "moveClip" ? { clip: "c2", track: "t2" } : { clips: [...ids].reverse(), tracks: 1 };
    await run("agent:bot", [call(type, move)]);
    expect(JSON.parse(file).tracks[0].clips).toHaveLength(0);
    await run("you", [call("addClip", { track: "t1", clip: clip("new", 180), index: 0 })]);
    const both = file;
    await undo("others");
    // With both ends open (after:null, before:null), placeIn puts the restored clips first.
    expect(JSON.parse(file).tracks[0].clips.map((c: { id: string }) => c.id)).toEqual([
      ...ids,
      "new",
    ]);
    await h.redo("others");
    await h.changesAnswered();
    expect(file).toBe(both);
    expect(asked).toBe(0);
  });

  it.each([
    [["c2"], "c3"],
    [["c1", "c2"], "c2"],
  ] as [string[], string][])(
    "a group move protects a later explicit clip reorder (%j, %s)",
    async (clips, id) => {
      await run("agent:bot", [call("moveClips", { clips, tracks: 1 })]);
      await run("you", [call("moveClip", { clip: id, from: id === "c2" ? 60 : 120, index: 0 })]);
      expect(writes).toBe(2);
      const both = file;
      const decline = vi.fn(async () => false);
      h.setConflictChooser(decline);
      await undo("others");
      expect(decline).toHaveBeenCalledOnce();
      expect(file).toBe(both);
      expect(writes).toBe(2);
    },
  );

  it("a group move cannot restore clips onto a substitute for a deleted track", async () => {
    const ctx = createOperationContext(BUILTIN_COMPONENTS);
    const start = applyBatchToText(file, [call("moveClip", { clip: "c2", track: "t2" })], ctx);
    if ("problem" in start) throw new Error(start.problem);
    const moved = applyBatchToText(
      start.text,
      [call("moveClips", { clips: ["c2"], tracks: 1 })],
      ctx,
    );
    if ("problem" in moved) throw new Error(moved.problem);
    const gone = applyBatchToText(moved.text, [call("removeTrack", { track: "t2" })], ctx);
    if ("problem" in gone) throw new Error(gone.problem);
    expect(applyBatchToText(gone.text, moved.inverse, ctx)).toMatchObject({
      refusal: { code: "track.notFound" },
    });
  });

  it("a rebased group undo keeps the track id and protects the later nudge's own undo", async () => {
    const ctx = createOperationContext(BUILTIN_COMPONENTS);
    const batch = [call("moveClips", { clips: ["c2"], tracks: 1 })];
    const later = [layers, call("moveClip", { clip: "c2", from: 65 })];
    const alone = applyBatchToText(file, later, ctx);
    if ("problem" in alone) throw new Error(alone.problem);
    const moved = applyBatchToText(file, batch, ctx);
    if ("problem" in moved) throw new Error(moved.problem);
    const user = applyBatchToText(moved.text, later, ctx);
    if ("problem" in user) throw new Error(user.problem);
    const back = rebaseCalls(moved.inverse, shiftsOf(user.touched));
    if (!back) throw new Error("cannot follow nudge");
    const rebased = applyBatchToText(user.text, back, ctx);
    if ("problem" in rebased) throw new Error(rebased.problem);
    expect(rebased.text).toBe(alone.text);
    // The nudge's own inverse still names t2, so History asks about both first.
    await run("agent:bot", batch);
    await run("you", later);
    expect(writes).toBe(2);
    const both = file;
    const decline = vi.fn(async () => false);
    h.setConflictChooser(decline);
    await undo("others");
    expect(decline).toHaveBeenCalledOnce();
    expect(file).toBe(both);
    expect(writes).toBe(2);
  });

  describe("an asset's file (setAssetPath)", () => {
    const relink = (path: string) => call("setAssetPath", { asset: "pic", path });

    it("Undo puts a hand-written path back beside your later change, and Redo the new one", async () => {
      const first = file;
      const yours = [
        call("setClipMeta", { clip: "c2", name: "Yours" }),
        call("addAsset", { asset: { id: "new", type: "image", path: "new.png" }, index: 0 }),
      ];
      const alone = applyBatchToText(first, yours, createOperationContext(BUILTIN_COMPONENTS));
      if ("problem" in alone) throw new Error(alone.problem);
      await run("agent:bot", [relink("p.png")]);
      await run("you", yours);
      const both = file;
      expect(JSON.parse(file).assets[1].path).toBe("p.png");
      await undo("others");
      expect(file).toBe(alone.text);
      await h.redo("others");
      await h.changesAnswered();
      expect(file).toBe(both);
      await undo("others");
      await undo("you");
      expect(file).toBe(first);
      expect(writes).toBe(6);
      expect(asked).toBe(0);
    });

    it.each([
      ["you gave it another file", relink("yours.png")],
      ["you removed it", call("removeAsset", { asset: "pic" })],
    ])("Undo asks first, and Redo is refused, when %s since", async (_, yours) => {
      const first = file;
      await run("agent:bot", [relink("p.png")]);
      await run("you", [yours]);
      const both = file;
      const decline = vi.fn(async () => false);
      h.setConflictChooser(decline);
      await undo("others");
      expect(decline).toHaveBeenCalledOnce();
      expect(file).toBe(both);
      await undo("you");
      await undo("others");
      expect(file).toBe(first);
      await run("you", [yours]);
      const theirs = file;
      await h.redo("others");
      await h.changesAnswered();
      expect(store.useStore.getState().toasts.map((t) => t.tone)).toEqual(["bad"]);
      expect(file).toBe(theirs);
    });

    it("the path it has already is no change: nothing written, nothing to undo", async () => {
      expect(await h.applyBatch([relink("/media/p.png")], { by: "you" })).toBe(true);
      expect(writes).toBe(0);
      expect(h.historyEntries()).toHaveLength(0);
    });
  });

  it("your and the agent's track removals undone in the other order: the layers as they were (P2)", async () => {
    const first = file;
    await run("you", [call("removeTrack", { track: "t1" })]);
    await run("agent:bot", [call("removeTrack", { track: "t3" })]);
    await undo("you");
    await undo("others");
    expect(file).toBe(first);
    expect(asked).toBe(0);
  });

  it("your and the agent's clip removals on one track undone in the other order (P2)", async () => {
    const first = file;
    await run("you", [call("removeClip", { clip: "c1" })]);
    await run("agent:bot", [call("removeClip", { clip: "c3" })]);
    await undo("you");
    await undo("others");
    expect(file).toBe(first);
    expect(asked).toBe(0);
  });

  it("removals of neighbours undone in the other order ask first, then come back in order (P2)", async () => {
    const first = file;
    await run("you", [call("removeTrack", { track: "t2" })]);
    await run("agent:bot", [call("removeTrack", { track: "t3" })]);
    await undo("you");
    expect(asked).toBe(1);
    expect(file).toBe(first);
  });
});

describe("a marker's undo never asks about another marker (#753)", () => {
  const mk = (id: string, frame: number) => ({ id, name: id, frame });
  const { schemaVersion, ...rest } = DOC;
  /** `list` as the project's markers, first, in the middle or last among its members. */
  const PLACES: [string, (list: object[]) => object][] = [
    ["first", (markers) => ({ markers, schemaVersion, ...rest })],
    ["in the middle", (markers) => ({ schemaVersion, markers, ...rest })],
    ["last", (markers) => ({ schemaVersion, ...rest, markers })],
  ];
  const open = (doc: object) => {
    file = `${JSON.stringify(doc, null, 2)}\n`;
    const load = { project: JSON.parse(file), componentCode: "", assets: [] };
    const p = { dir: "/p", name: "p", load, problems: [], changed: ["project.json"] };
    h.gatePayload(
      { ...p, reason: "open", prefs: {}, writes: 0 } as unknown as ProjectPayload,
      (x) => store.useStore.getState().applyPayload(x),
    );
  };
  const markers = () => (JSON.parse(file).markers ?? []) as { id: string; frame: number }[];
  const [a, b, c] = [mk("a", 1), mk("b", 2), mk("c", 3)];
  const remove = (marker: string) => call("removeMarker", { marker });
  const add = call("addMarker", { marker: mk("x", 9) });
  const move = (marker: string) => call("moveMarker", { marker, frame: 50 });

  for (const [place, withMarkers] of PLACES)
    it.each<[string, object[], OperationCall, OperationCall[], [string, number][]]>([
      [
        "the only one, another added",
        [a],
        remove("a"),
        [add],
        [
          ["a", 1],
          ["x", 9],
        ],
      ],
      ["the only one, another added and removed", [a], remove("a"), [add, remove("x")], [["a", 1]]],
      [
        "the middle one, the one before removed",
        [a, b, c],
        remove("b"),
        [remove("a")],
        [
          ["b", 2],
          ["c", 3],
        ],
      ],
      [
        "the middle one, the one after removed",
        [a, b, c],
        remove("b"),
        [remove("c")],
        [
          ["a", 1],
          ["b", 2],
        ],
      ],
      [
        "the middle one, both others removed",
        [a, b, c],
        remove("b"),
        [remove("a"), remove("c")],
        [["b", 2]],
      ],
      [
        "the middle one, both replaced",
        [a, b, c],
        remove("b"),
        [add, remove("a"), remove("c")],
        [
          ["x", 9],
          ["b", 2],
        ],
      ],
      [
        "the middle one, the one before moved",
        [a, b, c],
        remove("b"),
        [move("a")],
        [
          ["a", 50],
          ["b", 2],
          ["c", 3],
        ],
      ],
      [
        "an added one, all others removed",
        [a, b],
        call("addMarker", { marker: c }),
        [remove("a"), remove("b")],
        [],
      ],
      [
        "a moved one, the others removed",
        [a, b, c],
        move("b"),
        [remove("a"), remove("c")],
        [["b", 2]],
      ],
    ])(`the list ${place}: %s`, async (_, list, yours, theirs, want) => {
      open(withMarkers(list));
      await run("you", [yours]);
      for (const t of theirs) await run("agent:bot", [t]);
      await undo("you");
      expect(asked).toBe(0);
      expect(markers().map((m) => [m.id, m.frame])).toEqual(want);
      // and the agent's, after it
      for (const _t of theirs) await undo("others");
      expect(asked).toBe(0);
      expect(markers().toSorted((x, y) => x.frame - y.frame)).toEqual(list);
    });

  it.each(PLACES)(
    "the list %s: with nothing in between it gives back the bytes",
    async (_, doc) => {
      for (const [list, id] of [
        [[a], "a"],
        [[a, b, c], "a"],
        [[a, b, c], "b"],
        [[a, b, c], "c"],
      ] as const) {
        open(doc([...list]));
        const first = file;
        await run("you", [remove(id)]);
        expect(file).not.toBe(first);
        await undo("you");
        expect(file).toBe(first);
      }
      expect(asked).toBe(0);
    },
  );
});
