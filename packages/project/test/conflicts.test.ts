/**
 * The conflict rule for agent writes (#248 Layer 1): what changed since the agent's read, left
 * out the request's own writes, refuses a planned write that overlaps it; a whole-clip move is
 * followed instead.
 */
import { defineComponent, p } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import {
  applyBatch,
  changedBetween,
  changedSince,
  conflictRefusal,
  exampleProject,
  followMoves,
  MAX_TOUCHED,
  migrate,
  movedWarning,
  type OperationCall,
  type ProjectDoc,
  refusalLint,
  shiftsOf,
  staleCalls,
  type Touched,
  touchedValues,
  unseenConflicts,
  unseenWarning,
  withFrameRate,
} from "../src/index.js";
import { testContext } from "./operation-kit.js";

type Doc = { tracks: { clips: { id: string; props: Record<string, unknown> }[] }[] };
const titleOf = (d: ProjectDoc) =>
  (d as unknown as Doc).tracks[1]?.clips.find((c) => c.id === "title") as {
    props: Record<string, unknown>;
  };
const withOpacity = (d: ProjectDoc, v: number): ProjectDoc => {
  const out = structuredClone(d);
  titleOf(out).props.opacity = v;
  return out;
};
const run = (d: ProjectDoc, calls: OperationCall[]) => {
  const r = applyBatch(d, calls, testContext());
  if ("problem" in r) throw new Error(r.problem);
  return r.doc;
};
const opacity: Touched = { clip: "title", path: ["props", "opacity"] };
const text: Touched = { clip: "title", path: ["props", "text"] };

describe("changedSince and conflictRefusal", () => {
  const base = withOpacity(exampleProject(), 1);

  it.each([{ tracks: null }, { tracks: undefined }])(
    "a read of a broken track list (%o) has seen nothing (#449)",
    (broken) => {
      const changed = changedSince({ ...base, ...broken }, base);
      expect(conflictRefusal(changed, [opacity], base)?.code).toBe("conflict.changedSince");
      expect(changedSince({ ...base, ...broken }, { ...base, ...broken })).toEqual([]);
    },
  );

  it("user change to the same value refuses", () => {
    const now = withOpacity(base, 0.4);
    const r = conflictRefusal(changedSince(base, now), [opacity], now);
    expect(r?.code).toBe("conflict.changedSince");
    expect(r?.conflicts?.[0]?.now).toBe(0.4);
    expect(r?.conflicts?.[0]).toMatchObject({ clip: "title", path: ["props", "opacity"] });
    expect(r).not.toHaveProperty("revision");
    expect(r?.accepted).toBeUndefined();
    expect(r?.message).toContain("0.4");
    expect(r?.message.length).toBeLessThanOrEqual(200);
    if (r) expect(refusalLint(r, [])).toEqual({ hard: [], defaults: [] });
  });

  it("change to another value goes through", () => {
    const now = withOpacity(base, 0.4);
    expect(conflictRefusal(changedSince(base, now), [text], now)).toBeNull();
  });

  it("a user change after the request's write conflicts", () => {
    const last = withOpacity(base, 0.7);
    const now = withOpacity(base, 0.4);
    const r = conflictRefusal(changedSince(last, now), [opacity], now);
    expect(r?.conflicts?.[0]?.now).toBe(0.4);
    // its own write is in no part of what others changed
    expect(changedSince(last, last)).toEqual([]);
  });

  it("a value others changed at an earlier step still counts, also once put back", () => {
    const theirs = changedSince(base, withOpacity(base, 0.4));
    for (const now of [withOpacity(base, 0.4), base]) {
      const changed = changedSince(now, now, theirs);
      expect(changed).toEqual([opacity]);
      expect(conflictRefusal(changed, [opacity], now)?.code).toBe("conflict.changedSince");
      expect(conflictRefusal(changed, [text], now)).toBeNull();
    }
    // named once, however often it changed
    expect(changedSince(base, withOpacity(base, 0.2), theirs)).toEqual([opacity]);
  });

  it("removed clip conflicts", () => {
    const now = run(base, [{ type: "removeClip", payload: { clip: "title" } }]);
    const r = conflictRefusal(changedSince(base, now), [opacity], now);
    expect(r?.code).toBe("conflict.changedSince");
    if (r) expect(refusalLint(r, []).hard).toEqual([]);
  });

  it("names how many values changed when there are several", () => {
    const now = withOpacity(base, 0.4);
    titleOf(now).props.text = "Bye";
    const r = conflictRefusal(changedSince(base, now), [opacity, text], now);
    expect(r?.conflicts).toHaveLength(2);
    expect(r?.message.length).toBeLessThanOrEqual(200);
  });

  it("upgraded base: migrated, so untouched values do not change", () => {
    // version 2 has no markers
    const { markers: _, ...now } = exampleProject();
    const v2 = { ...now, schemaVersion: 2 };
    expect(changedSince(v2, now)).toEqual([]);
    expect(changedSince(v2, withOpacity(now, 0.4))).toEqual(
      touchedValues(now, withOpacity(now, 0.4)),
    );
  });
});

it("a refusal names a key by its clip and prop, never by its id", () => {
  const path = ["props", "size", "keyframes", "k_gone", "value"];
  const changed: Touched[] = [{ clip: "title", path }];
  expect(conflictRefusal(changed, changed, exampleProject())).toMatchObject({
    message: expect.stringMatching(/^A key of "props\.size" of clip "title" changed/),
    conflicts: [{ clip: "title", path }],
  });
});

describe("what others changed (review fixes)", () => {
  const base = withOpacity(exampleProject(), 1);
  it("more than MAX_TOUCHED values over the steps are the whole project, and stay it", () => {
    const part = (n: number): Touched[] =>
      Array.from({ length: MAX_TOUCHED }, (_, i) => ({ clip: "box", path: [`k${n}.${i}`] }));
    expect(changedSince(base, base, part(1))).toHaveLength(MAX_TOUCHED);
    const whole = changedSince(base, withOpacity(base, 0.4), part(1));
    expect(whole).toEqual([{ path: [] }]);
    expect(changedSince(base, withOpacity(base, 0.4), whole)).toEqual(whole);
  });

  it("the warning names a few values, and none when nothing changed", () => {
    expect(unseenWarning([])).toBeNull();
    const many = Array.from({ length: 90 }, (_, i) => ({
      clip: "c".repeat(64),
      path: ["props", `${"p".repeat(64)}${i}`],
    }));
    const w = unseenWarning([text, ...many]);
    expect(w).toMatch(/^Others changed "props\.text" of clip "title", .* and 88 more since/);
    expect(w?.length).toBeLessThan(330);
  });

  it("a whole-project conflict carries no copy of the project", () => {
    const now = structuredClone(base);
    for (let i = 0; i <= MAX_TOUCHED; i++) titleOf(now).props[`k${i}`] = i;
    const r = conflictRefusal(changedSince(base, now), [opacity], now);
    expect(r?.conflicts).toEqual([{ path: [] }]);
    expect(r?.message.length).toBeLessThanOrEqual(200);
  });

  it("orders and places carry no now", () => {
    const now = structuredClone(base) as unknown as Doc;
    now.tracks[1]?.clips.reverse();
    const changed: Touched[] = [{ path: ["tracks", "t", "clips", "#order"] }];
    const r = conflictRefusal(changed, [{ path: ["tracks"] }], now as unknown as ProjectDoc);
    expect(r?.conflicts?.[0] && "now" in r.conflicts[0]).toBe(false);
  });

  it("a key of a moved clip, written after following the move, is not refused", () => {
    const now = run(base, [{ type: "moveClip", payload: { clip: "title", from: 30 } }]);
    const changed = changedSince(base, now);
    const call: OperationCall = {
      type: "setAnimated",
      payload: { clip: "title", path: ["props", "size"], animated: false, frame: 0 },
    };
    const f = followMoves([call], changed);
    if (!f) throw new Error("not followed");
    const planned = touchedValues(now, run(now, f.calls));
    expect(conflictRefusal(changed, planned, now)).toBeNull();
    // the clip's whole, written, still conflicts (its start passes: the move is followed)
    expect(conflictRefusal(changed, [{ clip: "title", path: [] }], now)).not.toBeNull();
  });

  it("several conflicts with long ids stay under 200 characters and pass the lint", () => {
    const long = "c".repeat(64);
    const key = "p".repeat(64);
    const changed: Touched[] = Array.from({ length: 120 }, (_, i) => ({
      clip: long,
      path: ["props", `${key}${i}`],
    }));
    const doc = structuredClone(base) as unknown as Doc;
    const clip = doc.tracks[1]?.clips[0] as { id: string; props: Record<string, unknown> };
    clip.id = long;
    clip.props[`${key}0`] = "v".repeat(100);
    const r = conflictRefusal(changed, [{ clip: long, path: [] }], doc as unknown as ProjectDoc);
    expect(r?.conflicts).toHaveLength(120);
    expect(r?.message.length).toBeLessThanOrEqual(200);
    if (r) expect(refusalLint(r, [])).toEqual({ hard: [], defaults: [] });
  });
});

describe("a component or a modifier's type changed since the read (#432)", () => {
  const was = run(exampleProject(), [
    { type: "addModifier", payload: { clip: "title", modifier: { id: "m1", type: "Blur" } } },
    { type: "addModifier", payload: { clip: "title", modifier: { id: "m2", type: "Blur" } } },
  ]);
  type Clip = { component: string; modifiers: { id: string; type: string }[] };
  const changed = (change: (c: Clip) => void) => {
    const now = structuredClone(was);
    change(titleOf(now) as unknown as Clip);
    return (...path: string[]) =>
      conflictRefusal(changedSince(was, now), [{ clip: "title", path }], now)?.conflicts;
  };

  it("stops every write of its props, and nothing else of the clip", () => {
    const hits = changed((c) => {
      c.component = "Rect";
    });
    const conflict = [{ clip: "title", path: ["component"], now: "Rect" }];
    expect(hits("props", "size")).toEqual(conflict);
    expect(hits("props", "size", "keyframes", "k1")).toEqual(conflict);
    for (const path of [
      ["from"],
      ["name"],
      ["transform", "x"],
      ["modifiers", "m1", "props", "radius"],
    ])
      expect(hits(...path), path.join(".")).toBeUndefined();
  });

  it("stops nothing in another clip", () => {
    const now = structuredClone(was);
    (titleOf(now) as unknown as Clip).component = "Rect";
    const planned = [{ clip: "another", path: ["props", "size"] }];
    expect(conflictRefusal(changedSince(was, now), planned, now)).toBeNull();
  });

  it("stops the props of that modifier only", () => {
    const hits = changed((c) => {
      for (const m of c.modifiers) if (m.id === "m1") m.type = "Shadow";
    });
    expect(hits("modifiers", "m1", "props", "radius")).toEqual([
      { clip: "title", path: ["modifiers", "m1", "type"], now: "Shadow" },
    ]);
    for (const path of [
      ["modifiers", "m2", "props", "radius"],
      ["modifiers", "m1", "enabled"],
      ["props", "size"],
    ])
      expect(hits(...path), path.join(".")).toBeUndefined();
  });
});

describe("an asset's file changed since the read (setAssetPath)", () => {
  const base = exampleProject();
  const relink = (asset: string, path: string): OperationCall => ({
    type: "setAssetPath",
    payload: { asset, path },
  });
  const theirs = run(base, [relink("inter", "fonts/theirs.ttf")]);
  /** The refusal of `mine`, decided from `base`, now that others gave "inter" another file. */
  const refused = (mine: OperationCall) =>
    conflictRefusal(changedSince(base, theirs), touchedValues(theirs, run(theirs, [mine])), theirs);

  it("refuses another path for it, and to remove it: both were decided from the old file", () => {
    const refusal = refused(relink("inter", "fonts/mine.ttf"));
    expect(refusal).toMatchObject({
      code: "conflict.changedSince",
      conflicts: [{ path: ["assets", "inter", "path"], now: "fonts/theirs.ttf" }],
    });
    if (refusal) expect(refusalLint(refusal, [])).toEqual({ hard: [], defaults: [] });
    expect(refused({ type: "removeAsset", payload: { asset: "inter" } })?.code).toBe(
      "conflict.changedSince",
    );
  });

  it("lets a change of another asset, and of a clip, through", () => {
    expect(refused(relink("logo", "images/mine.png"))).toBeNull();
    expect(
      refused({
        type: "setProp",
        payload: { clip: "title", path: ["props", "font"], value: "inter" },
      }),
    ).toBeNull();
  });

  it("meets an asset that was removed since: there is none to change", () => {
    const now = run(base, [{ type: "removeAsset", payload: { asset: "inter" } }]);
    const r = applyBatch(now, [relink("inter", "fonts/mine.ttf")], testContext());
    expect("refusal" in r && r.refusal).toMatchObject({
      code: "asset.notFound",
      accepted: ["logo", "music", "heading"],
    });
  });
});

describe("followMoves", () => {
  it("whole-clip move is followed", () => {
    const base = exampleProject();
    const now = run(base, [{ type: "moveClip", payload: { clip: "title", from: 30 } }]);
    const changed = changedSince(base, now);
    const set: OperationCall = {
      type: "setKeyframe",
      payload: { clip: "title", path: ["props", "size"], frame: 20, value: 70 },
    };
    // 30, not 60: "box" starts at 120 and the title is 90 long
    const f = followMoves([set], changed);
    if (!f) throw new Error("not followed");
    expect(f.moved.get("title")).toBe(30);
    expect(f.calls[0]?.payload).toMatchObject({ frame: 50 });
    // the rebased call does not touch what the move changed
    const planned = touchedValues(now, run(now, f.calls));
    expect(conflictRefusal(changed, planned, now)).toBeNull();
  });

  const move = (from: number): OperationCall => ({
    type: "moveClip",
    payload: { clip: "title", from },
  });
  const key20: OperationCall = {
    type: "setKeyframe",
    payload: { clip: "title", path: ["props", "size"], frame: 20, value: 70 },
  };
  const movedBy = (changed: Touched[]) => followMoves([key20], changed)?.moved.get("title");

  it("moves of others at several steps are followed once, as their sum", () => {
    const base = exampleProject();
    const n1 = run(base, [move(20)]);
    const n2 = run(n1, [move(30)]);
    const one = changedSince(base, n1);
    const two = changedSince(n1, n2, one);
    expect(movedBy(two)).toBe(30);
    expect(followMoves([key20], two)?.calls[0]?.payload).toMatchObject({ frame: 50 });
    // the next step, with no move since: not added again
    expect(movedBy(changedSince(n2, n2, two))).toBe(30);
    // moved back: nothing to follow, but the start was changed
    const back = changedSince(n2, base, two);
    expect(movedBy(back)).toBeUndefined();
    expect(staleCalls([move(5)], back)).toEqual([{ clip: "title", path: ["from"] }]);
  });

  it("the request's own move taken back is followed back, whole or in part", () => {
    const base = exampleProject();
    const last = run(base, [move(20)]);
    expect(movedBy(changedSince(last, base))).toBe(-20);
    expect(movedBy(changedSince(last, run(last, [move(5)])))).toBe(-15);
  });

  it("a key moved by hand never passes as part of the clip's move at another step", () => {
    const base = exampleProject();
    const keyed = (d: ProjectDoc) =>
      (titleOf(d).props.size as { keyframes: { id: string; frame: number }[] }).keyframes;
    const keyMoved = (d: ProjectDoc) => {
      const out = structuredClone(d);
      const k = keyed(out)[1];
      if (k) k.frame += 3;
      return out;
    };
    const id = keyed(base)[1]?.id as string;
    const planned: Touched[] = [
      { clip: "title", path: ["props", "size", "keyframes", id, "frame"] },
    ];
    const n1 = run(base, [move(30)]);
    const k1 = keyMoved(base);
    for (const [a, b] of [
      [n1, keyMoved(n1)],
      [k1, run(k1, [move(30)])],
    ] as const) {
      const changed = changedSince(a, b, changedSince(base, a));
      expect(conflictRefusal(changed, planned, b)?.code).toBe("conflict.changedSince");
      // nor is another key put at a frame that did not follow the move
      const calls = followMoves([key20], changed)?.calls ?? [];
      const touched = touchedValues(b, run(b, calls));
      expect(conflictRefusal(changed, touched, b)?.code).toBe("conflict.changedSince");
    }
  });

  it("a move or trim of a moved clip never follows; a change of track only does", () => {
    const base = exampleProject();
    const now = run(base, [{ type: "moveClip", payload: { clip: "title", from: 30 } }]);
    const changed = changedSince(base, now);
    const follow = (type: string, payload: OperationCall["payload"]) =>
      followMoves([key20, { type, payload }], changed);
    expect(follow("moveClip", { clip: "title", from: 10 })).toBeNull();
    // the start it read: following would land on the user's place and say nothing changed
    expect(follow("moveClip", { clip: "title", from: 0 })).toBeNull();
    expect(follow("moveClips", { clips: ["title"], by: 10 })).toBeNull();
    expect(follow("trimClip", { clip: "title", edge: "end", frame: 50 })).toBeNull();
    expect(follow("splitClip", { clip: "title", at: 45 })).toBeNull();
    expect(follow("moveClips", { clips: ["title"], by: 0, tracks: 1 })).not.toBeNull();
    expect(follow("moveClips", { clips: ["title"], tracks: 1 })).not.toBeNull();
    expect(follow("moveClip", { clip: "title", track: "free" })).not.toBeNull();
    // another clip's move has nothing to do with it
    expect(follow("moveClip", { clip: "box", from: 130 })).not.toBeNull();
  });

  it("names the start or length that changed, of the clips the calls place only", () => {
    const base = exampleProject();
    const trimEnd: OperationCall = {
      type: "trimClip",
      payload: { clip: "title", edge: "end", frame: 60 },
    };
    const after = (...calls: OperationCall[]) => changedSince(base, run(base, calls));
    const stale = (type: string, payload: OperationCall["payload"], changed: Touched[]) =>
      staleCalls([{ type, payload }], changed);
    const from = [{ clip: "title", path: ["from"] }];
    const duration = [{ clip: "title", path: ["duration"] }];
    const split = { clip: "title", at: 45 };
    expect(stale("splitClip", split, after(move(30)))).toEqual(from);
    // a trim beside the move: no longer one whole-clip move, the start changed all the same
    const both = after(trimEnd, move(50));
    expect(stale("moveClips", { clips: ["title"], by: 40 }, both)).toEqual(from);
    expect(stale("trimClip", { clip: "title", edge: "start", frame: 70 }, after(trimEnd))).toEqual(
      duration,
    );
    // an end the user trimmed doesn't say where the clip starts
    expect(stale("moveClip", { clip: "title", from: 10 }, after(trimEnd))).toEqual([]);
    const two = after(move(10), { type: "moveClip", payload: { clip: "box", from: 130 } });
    expect(stale("moveClip", { clip: "title", from: 5 }, two)).toEqual(from);
  });

  it("names a value once, though both the clip's move and the value's own change stop it", () => {
    const base = exampleProject();
    const now = run(base, [move(30)]);
    const changed = [...changedSince(base, now), { clip: "title", path: ["duration"] }];
    const r = conflictRefusal(changed, [{ clip: "title", path: ["duration"] }], now);
    expect(r?.conflicts).toEqual([{ clip: "title", path: ["duration"], now: 90 }]);
  });

  it("a call that can't follow is null; moves of clips the calls don't name aren't listed", () => {
    const base = exampleProject();
    const now = run(base, [{ type: "moveClip", payload: { clip: "title", from: 30 } }]);
    const changed = changedSince(base, now);
    expect(followMoves([{ type: "removeClip", payload: { clip: "title" } }], changed)).toBeNull();
    const other = followMoves(
      [{ type: "setProp", payload: { clip: "box", path: ["props", "w"], value: 10 } }],
      changed,
    );
    expect(other?.moved.size).toBe(0);
  });
});

describe("a frame rate changed since the read", () => {
  const FPS: Touched = { path: ["settings", "fps"] };
  const base = exampleProject();
  const carries = (t: Touched, doc: ProjectDoc = base) =>
    withFrameRate([t], [doc], testContext()).length === 2;

  it("counts for what carries frames only", () => {
    const at = (...path: string[]): Touched => ({ clip: "title", path });
    const key = ["props", "size", "keyframes", "k_in"];
    for (const t of [at(), at("from"), at("duration"), at("offset"), at("props", "size")])
      expect(carries(t), JSON.stringify(t)).toBe(true);
    for (const t of [
      at(...key),
      at(...key, "frame"),
      at("props"),
      at("transform", "x", "keyframes", "k", "frame"),
    ])
      expect(carries(t), JSON.stringify(t)).toBe(true);
    expect(carries({ path: ["settings", "durationFrames"] })).toBe(true);
    expect(carries({ path: [] })).toBe(true);
    for (const t of [at("name"), at("props", "text"), at(...key, "value"), at("#place")])
      expect(carries(t), JSON.stringify(t)).toBe(false);
    for (const path of [
      ["settings", "width"],
      ["tracks", "main", "name"],
      ["prefs", "a"],
    ])
      expect(carries({ path }), path.join(".")).toBe(false);
  });

  it("counts for a prop whose unit is frames, also one the change left at 0", () => {
    const doc = structuredClone(base);
    const clip = titleOf(doc) as { props: Record<string, unknown>; component?: string };
    clip.component = "BarChart";
    clip.props = { barGrowFrames: 0, barGap: 4 };
    const prop = (name: string): Touched => ({ clip: "title", path: ["props", name] });
    // a component nobody knows (it failed to compile): any number may count frames
    expect(carries(prop("barGap"), doc)).toBe(true);
    const Chart = defineComponent({
      name: "BarChart",
      props: {
        barGrowFrames: p.int({ unit: "frames", default: 10 }),
        barGap: p.number({ unit: "pixels", default: 4 }),
      },
      draw: () => {},
    });
    const known = testContext(new Map([["BarChart", Chart]]));
    expect(withFrameRate([prop("barGrowFrames")], [doc], known)).toContainEqual(FPS);
    expect(withFrameRate([prop("barGap")], [doc], known)).not.toContainEqual(FPS);
  });

  it("of a large project still lets an edit without frames through", () => {
    const keyed = (rate: number) => {
      const doc = structuredClone(base) as ProjectDoc & { settings: { fps: number } };
      doc.settings.fps = 30 * rate;
      titleOf(doc).props.opacity = {
        keyframes: Array.from({ length: MAX_TOUCHED + 1 }, (_, i) => ({
          id: `k${i}`,
          frame: (i + 1) * rate,
          value: 1,
        })),
      };
      return doc;
    };
    const now = keyed(2);
    const changed = changedSince(keyed(1), now);
    expect(changed).toEqual([FPS]);
    expect(conflictRefusal(changed, [text], now)).toBeNull();
    const planned = withFrameRate([{ clip: "title", path: ["from"] }], [now], testContext());
    const r = conflictRefusal(changed, planned, now);
    expect(r?.message).toMatch(/settings\.fps" changed since your read \(now 60\)/);
    if (r) expect(refusalLint(r, [])).toEqual({ hard: [], defaults: [] });
  });

  it("is named before the starts it moved", () => {
    const now = run(base, [{ type: "updateSettings", payload: { fps: 60 } }]);
    const changed = changedSince(base, now);
    const stale = staleCalls([{ type: "moveClip", payload: { clip: "box", from: 130 } }], changed);
    expect(conflictRefusal(changed, stale, now)?.conflicts).toEqual([
      { path: ["settings", "fps"], now: 60 },
      { clip: "box", path: ["from"], now: 240 },
    ]);
  });
});

it("the warning of followed moves says which frames to use, and stays short", () => {
  expect(movedWarning(new Map())).toBeNull();
  expect(movedWarning(new Map([["a", -5]]))).toBe(
    'Since your read clip "a" moved 5 frames earlier; your changes followed. Keep using the frames you read, or read the project again.',
  );
  const many = new Map(Array.from({ length: 50 }, (_, i) => [`${i}${"c".repeat(64)}`, 1000 + i]));
  expect(movedWarning(many)).toMatch(/ and 47 more moved;/);
  expect(movedWarning(many)?.length).toBeLessThan(330);
});

describe("a clip moved and trimmed since the read (#395)", () => {
  const base = exampleProject();
  const move = (from: number): OperationCall => ({
    type: "moveClip",
    payload: { clip: "title", from },
  });
  const trimStart = (frame: number): OperationCall => ({
    type: "trimClip",
    payload: { clip: "title", edge: "start", frame },
  });
  const key = (frame: number): OperationCall => ({
    type: "setKeyframe",
    payload: { clip: "title", path: ["props", "size"], frame, value: 70 },
  });
  const keyFrames = (d: ProjectDoc) =>
    (titleOf(d).props.size as { keyframes: { frame: number }[] }).keyframes.map((k) => k.frame);

  // the keys moved 10, then 5: the agent's key follows them, also on the MCP server's list
  it.each([
    [[move(10), trimStart(15)], 10],
    [[trimStart(5), move(10)], 5],
  ])("a key follows the keys' move, in either order (%#)", (calls, by) => {
    const now = run(base, calls);
    expect(keyFrames(now)).toEqual(keyFrames(base).map((f) => f + by));
    for (const changed of [changedSince(base, now), changedBetween(base, now) ?? []]) {
      const f = followMoves([key(33)], changed);
      expect(f?.calls[0]?.payload).toMatchObject({ frame: 33 + by });
      if (!f) continue;
      expect(f.moved.get("title")).toBe(by);
      const planned = touchedValues(now, run(now, f.calls));
      expect(conflictRefusal(changed, planned, now)).toBeNull();
      expect(unseenConflicts(changed, planned, now)).toEqual([]);
    }
  });

  it("a move or trim of that clip still never follows", () => {
    const changed = changedSince(base, run(base, [move(10), trimStart(15)]));
    expect(followMoves([trimStart(20)], changed)).toBeNull();
    expect(followMoves([move(40)], changed)).toBeNull();
  });

  it("a trim alone moves no key: nothing to follow, nothing refused", () => {
    const now = run(base, [trimStart(5)]);
    const changed = changedSince(base, now);
    expect(staleCalls([key(33)], changed)).toEqual([]);
    expect(followMoves([key(33)], changed)?.calls[0]?.payload).toMatchObject({ frame: 33 });
  });

  it("a clip with no keys to tell its move by refuses a frame, not a static value", () => {
    const keyless = structuredClone(base);
    titleOf(keyless).props.size = 48;
    const now = run(keyless, [move(10), trimStart(15)]);
    const changed = changedSince(keyless, now);
    expect(staleCalls([key(33)], changed)).toEqual([{ clip: "title", path: ["from"] }]);
    expect(followMoves([key(33)], changed)).toBeNull();
    const text: OperationCall = {
      type: "setProp",
      payload: { clip: "title", path: ["props", "text"], value: "Bye" },
    };
    expect(staleCalls([text], changed)).toEqual([]);
  });
});

describe("needless refusals and a missed swap (#404)", () => {
  it("a key or other item another writer added stays one value, also on a clip they moved", () => {
    const was = exampleProject();
    const added = run(was, [
      {
        type: "setKeyframe",
        payload: { clip: "title", path: ["props", "size"], frame: 31, value: 9 },
      },
      { type: "moveClip", payload: { clip: "title", from: 10 } },
    ]);
    const size = titleOf(added).props.size as { keyframes: { id: string; value: unknown }[] };
    const k = size.keyframes.find((x) => x.value === 9)?.id as string;
    expect(shiftsOf(changedSince(was, added)).has("title")).toBe(true);
    // only its frame, the one member a followed move passes: still a write over the new key
    const planned: Touched[] = [
      { clip: "title", path: ["props", "size", "keyframes", k, "frame"] },
    ];
    expect(refused(was, added, planned)).toBe("conflict.changedSince");
    expect(unseenConflicts(changedBetween(was, added) ?? [], planned, added)).not.toEqual([]);
  });

  type Clip = { transform?: Record<string, unknown>; modifiers?: unknown[] };
  const boxOf = (d: ProjectDoc) =>
    (d as unknown as { tracks: { clips: (Clip & { id: string })[] }[] }).tracks[1]?.clips.find(
      (c) => c.id === "box",
    ) as Clip;
  const refused = (was: ProjectDoc, now: ProjectDoc, planned: Touched[]) =>
    conflictRefusal(changedSince(was, now), planned, now)?.code;

  it("a container another writer made counts by its members", () => {
    const was = exampleProject();
    const now = structuredClone(was);
    boxOf(now).transform = { x: 5 };
    expect(refused(was, now, [{ clip: "box", path: ["transform", "y"] }])).toBeUndefined();
    expect(refused(was, now, [{ clip: "box", path: ["transform", "x"] }])).toBe(
      "conflict.changedSince",
    );
    expect(refused(was, now, [{ clip: "box", path: ["transform"] }])).toBe("conflict.changedSince");
    // the MCP server's list says the same
    const unseen = changedBetween(was, now) ?? [];
    expect(unseenConflicts(unseen, [{ clip: "box", path: ["transform", "y"] }], now)).toEqual([]);
  });

  it("so does a clip's first modifier, and the first project pref", () => {
    const was = exampleProject();
    const add = (id: string): OperationCall => ({
      type: "addModifier",
      payload: { clip: "box", modifier: { id, type: "Blur" } },
    });
    const now = run(was, [add("m1")]);
    const planned = touchedValues(now, run(now, [add("m2")]));
    expect(conflictRefusal(changedSince(was, now), planned, now)).toBeNull();
    expect(refused(was, now, [{ clip: "box", path: ["modifiers", "m1", "props"] }])).toBe(
      "conflict.changedSince",
    );
    const prefs = { ...was, prefs: { a: 1 } };
    expect(refused(was, prefs, [{ path: ["prefs", "b"] }])).toBeUndefined();
    expect(refused(was, prefs, [{ path: ["prefs", "a"] }])).toBe("conflict.changedSince");
  });

  it("a version 1 read upgraded by another process: its keys are matched by place", () => {
    // version 1: no key ids, and none of the members version 2 gave a meaning
    const v1 = structuredClone(exampleProject()) as unknown as {
      schemaVersion: number;
      checks?: unknown;
      tracks: {
        locked?: boolean;
        clips: { modifiers?: unknown; props?: { size?: { keyframes: { id?: string }[] } } }[];
      }[];
    };
    v1.schemaVersion = 1;
    delete v1.checks;
    for (const t of v1.tracks) delete t.locked;
    for (const k of v1.tracks[1]?.clips[0]?.props?.size?.keyframes ?? []) delete k.id;
    delete v1.tracks[1]?.clips[0]?.modifiers;
    const read = v1 as unknown as ProjectDoc;
    const upgraded = migrate(read);
    if ("problem" in upgraded || !upgraded.json) throw new Error("not upgraded");
    // the other process's upgrade: fresh ids of its own
    const now = upgraded.json as ProjectDoc;
    expect(changedSince(read, now)).toEqual([]);
    expect(changedBetween(read, now)).toEqual([]);
    expect(refused(read, now, [{ clip: "title", path: [] }])).toBeUndefined();
    // a key another writer moved still counts
    const moved = structuredClone(now);
    const k = (titleOf(moved).props.size as { keyframes: { frame: number }[] }).keyframes[1];
    if (k) k.frame = 20;
    expect(refused(read, moved, [{ clip: "title", path: [] }])).toBe("conflict.changedSince");
  });

  it("a component swapped since the read stops a prop edit, in every form of the rule", () => {
    const was = exampleProject();
    const now = structuredClone(was);
    (titleOf(now) as unknown as { component: string }).component = "Caption";
    const color: OperationCall = {
      type: "setProp",
      payload: { clip: "title", path: ["props", "text"], value: "Bye" },
    };
    const planned = touchedValues(now, run(now, [color]));
    expect(conflictRefusal(changedSince(was, now), planned, now)?.code).toBe(
      "conflict.changedSince",
    );
    // at a later step of a request, and on the MCP server's list
    const step = changedSince(now, now, changedSince(was, now));
    expect(conflictRefusal(step, planned, now)?.code).toBe("conflict.changedSince");
    expect(unseenConflicts(changedBetween(was, now) ?? [], planned, now)).not.toEqual([]);
  });
});
