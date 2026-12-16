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
  type OperationCall,
  type ProjectDoc,
  refusalLint,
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
