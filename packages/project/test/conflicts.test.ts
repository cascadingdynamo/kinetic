/**
 * The conflict rule for agent writes (#248 Layer 1): what changed since the agent's read, left
 * out the request's own writes, refuses a planned write that overlaps it; a whole-clip move is
 * followed instead.
 */
import { describe, expect, it } from "vitest";
import {
  applyBatch,
  changedSince,
  conflictRefusal,
  exampleProject,
  followMoves,
  MAX_TOUCHED,
  nextOwn,
  type OperationCall,
  type ProjectDoc,
  refusalLint,
  staleCalls,
  type Touched,
  touchedValues,
} from "../src/index.js";
import { testContext } from "./operation-kit.js";

const REV = "0123456789abcdef";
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

  it("user change to the same value refuses", () => {
    const now = withOpacity(base, 0.4);
    const r = conflictRefusal(changedSince(base, now), [opacity], now, REV);
    expect(r?.code).toBe("conflict.changedSince");
    expect(r?.conflicts?.[0]?.now).toBe(0.4);
    expect(r?.conflicts?.[0]).toMatchObject({ clip: "title", path: ["props", "opacity"] });
    expect(r?.revision).toBe(REV);
    expect(r?.accepted).toBeUndefined();
    expect(r?.message).toContain("0.4");
    expect(r?.message.length).toBeLessThanOrEqual(200);
    if (r) expect(refusalLint(r, [])).toEqual({ hard: [], defaults: [] });
  });

  it("change to another value goes through", () => {
    const now = withOpacity(base, 0.4);
    expect(conflictRefusal(changedSince(base, now), [text], now, REV)).toBeNull();
  });

  it("own change is not a conflict", () => {
    const now = withOpacity(base, 0.7);
    const changed = changedSince(base, now, { touched: [opacity], last: now });
    expect(conflictRefusal(changed, [opacity], now, REV)).toBeNull();
  });

  it("user change after own write conflicts", () => {
    const last = withOpacity(base, 0.7);
    const now = withOpacity(base, 0.4);
    const changed = changedSince(base, now, { touched: [opacity], last });
    expect(conflictRefusal(changed, [opacity], now, REV)?.conflicts?.[0]?.now).toBe(0.4);
  });

  it("a change before the request's first write still counts after it", () => {
    // the user changed opacity before the agent's write to text; a later write to opacity
    const userNow = withOpacity(base, 0.4);
    const last = structuredClone(userNow);
    titleOf(last).props.text = "Hi";
    const changed = changedSince(base, last, { touched: [text], last });
    expect(conflictRefusal(changed, [opacity], last, REV)?.code).toBe("conflict.changedSince");
  });

  it("removed clip conflicts", () => {
    const now = run(base, [{ type: "removeClip", payload: { clip: "title" } }]);
    const r = conflictRefusal(changedSince(base, now), [opacity], now, REV);
    expect(r?.code).toBe("conflict.changedSince");
    if (r) expect(refusalLint(r, []).hard).toEqual([]);
  });

  it("names how many values changed when there are several", () => {
    const now = withOpacity(base, 0.4);
    titleOf(now).props.text = "Bye";
    const r = conflictRefusal(changedSince(base, now), [opacity, text], now, REV);
    expect(r?.conflicts).toHaveLength(2);
    expect(r?.message.length).toBeLessThanOrEqual(200);
  });

  it("upgraded base: migrated, so untouched values do not change", () => {
    const v2 = { ...exampleProject(), schemaVersion: 2 };
    const now = exampleProject();
    expect(changedSince(v2, now)).toEqual([]);
    expect(changedSince(v2, withOpacity(now, 0.4))).toEqual(
      touchedValues(now, withOpacity(now, 0.4)),
    );
  });
});

describe("the request's own values (review fixes)", () => {
  const base = withOpacity(exampleProject(), 1);
  const set = (path: string[], value: unknown): OperationCall => ({
    type: "setProp",
    payload: { clip: "title", path, value },
  });

  it("a user edit between two own writes still counts at a third write", () => {
    const l1 = run(base, [set(["props", "text"], "A")]);
    const n2 = structuredClone(l1);
    titleOf(n2).props.text = "U";
    // w2 adds a size key, passing the check; the ledger then keeps nextOwn
    const changed2 = changedSince(base, n2, { touched: touchedValues(base, l1), last: l1 });
    const l2 = run(n2, [
      {
        type: "setKeyframe",
        payload: { clip: "title", path: ["props", "size"], frame: 20, value: 70 },
      },
    ]);
    const planned2 = touchedValues(n2, l2);
    expect(conflictRefusal(changed2, planned2, n2, REV)).toBeNull();
    const own = nextOwn(touchedValues(base, l1), l1, n2, planned2);
    // w3 writes text again: the user's "U" is not the request's own
    const changed3 = changedSince(base, l2, { touched: own, last: l2 });
    expect(conflictRefusal(changed3, [text], l2, REV)?.conflicts?.[0]?.now).toBe("U");
    // the request's own key still passes
    expect(conflictRefusal(changed3, planned2, l2, REV)).toBeNull();
  });

  it("own writes past MAX_TOUCHED values do not refuse the request's next write", () => {
    const now = structuredClone(base);
    for (let i = 0; i <= MAX_TOUCHED; i++) titleOf(now).props[`k${i}`] = i;
    const own = touchedValues(base, now, Number.POSITIVE_INFINITY);
    expect(own.length).toBeGreaterThan(MAX_TOUCHED);
    const changed = changedSince(base, now, { touched: own, last: now });
    expect(conflictRefusal(changed, [opacity], now, REV)).toBeNull();
  });

  it("a whole-project conflict carries no copy of the project", () => {
    const now = structuredClone(base);
    for (let i = 0; i <= MAX_TOUCHED; i++) titleOf(now).props[`k${i}`] = i;
    const r = conflictRefusal(changedSince(base, now), [opacity], now, REV);
    expect(r?.conflicts).toEqual([{ path: [] }]);
    expect(r?.message.length).toBeLessThanOrEqual(200);
  });

  it("orders and places carry no now", () => {
    const now = structuredClone(base) as unknown as Doc;
    now.tracks[1]?.clips.reverse();
    const changed: Touched[] = [{ path: ["tracks", "t", "clips", "#order"] }];
    const r = conflictRefusal(changed, [{ path: ["tracks"] }], now as unknown as ProjectDoc, REV);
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
    expect(conflictRefusal(changed, planned, now, REV)).toBeNull();
    // the clip's whole, written, still conflicts (its start passes: the move is followed)
    expect(conflictRefusal(changed, [{ clip: "title", path: [] }], now, REV)).not.toBeNull();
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
    const r = conflictRefusal(
      changed,
      [{ clip: long, path: [] }],
      doc as unknown as ProjectDoc,
      REV,
    );
    expect(r?.conflicts).toHaveLength(120);
    expect(r?.message.length).toBeLessThanOrEqual(200);
    if (r) expect(refusalLint(r, [])).toEqual({ hard: [], defaults: [] });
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
    expect(conflictRefusal(changed, planned, now, REV)).toBeNull();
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

  it("a user move before and after a request write is followed once (review fix)", () => {
    const base = exampleProject();
    const n1 = run(base, [move(20)]);
    const last = run(n1, [
      { type: "setProp", payload: { clip: "title", path: ["props", "text"], value: "A" } },
    ]);
    const now = run(last, [move(30)]);
    const changed = changedSince(base, now, { touched: touchedValues(n1, last), last });
    expect(movedBy(changed)).toBe(30);
    expect(followMoves([key20], changed)?.calls[0]?.payload).toMatchObject({ frame: 50 });
  });

  it("the request's own moves are never followed, however many (review fix)", () => {
    const base = exampleProject();
    const l1 = run(base, [move(20)]);
    const l2 = run(l1, [move(30)]);
    const own = nextOwn(touchedValues(base, l1), l1, l1, touchedValues(l1, l2));
    expect(movedBy(changedSince(base, l2, { touched: own, last: l2 }))).toBeUndefined();
  });

  it("a user move after the request's own move follows only the user's (review fix)", () => {
    const base = exampleProject();
    const last = run(base, [move(20)]);
    const now = run(last, [move(30)]);
    const changed = changedSince(base, now, { touched: touchedValues(base, last), last });
    expect(movedBy(changed)).toBe(10);
  });

  it("the request's own move stays its own after a user move of the same size (review fix)", () => {
    const base = exampleProject();
    const l1 = run(base, [move(15)]);
    const n2 = run(l1, [move(30)]);
    const l2 = run(n2, [
      { type: "setProp", payload: { clip: "title", path: ["props", "text"], value: "A" } },
    ]);
    const own = nextOwn(touchedValues(base, l1), l1, n2, touchedValues(n2, l2));
    expect(movedBy(changedSince(base, l2, { touched: own, last: l2 }))).toBe(15);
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
    const r = conflictRefusal(changed, [{ clip: "title", path: ["duration"] }], now, REV);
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
