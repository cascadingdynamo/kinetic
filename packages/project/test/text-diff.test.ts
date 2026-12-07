/**
 * The id-matched text diff (Task 17): a write changes only the members and items the operation
 * changed. Moving one clip rewrites only its `from` (or, across tracks, the two clip lists' items
 * that changed); items that change place by id move as their own bytes; arrays without ids are
 * edited at their ends; and the self-check still reads back every write.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyOperationToText, type OperationCall, type ProjectDoc } from "../src/index.js";
import { removeElementAt } from "../src/json-edit.js";
import { diffDocuments, MAX_EDITS_PER_VALUE } from "../src/text-diff.js";
import { clip, editingDoc } from "./fixtures.js";
import { testContext } from "./operation-kit.js";
import { untouchedByteProblems } from "./untouched-bytes.js";

type Obj = Record<string, unknown>;

function written(text: string, call: OperationCall): string {
  const r = applyOperationToText(text, call, testContext());
  if ("problem" in r) throw new Error(`unexpected problem: ${r.problem}`);
  return r.text;
}

/** The one run of `before` that `after` replaced, and what replaced it. */
function changed(before: string, after: string): { was: string; now: string } {
  let a = 0;
  while (a < before.length && before[a] === after[a]) a++;
  let b = 0;
  while (
    b < before.length - a &&
    b < after.length - a &&
    before[before.length - 1 - b] === after[after.length - 1 - b]
  )
    b++;
  return { was: before.slice(a, before.length - b), now: after.slice(a, after.length - b) };
}

/** editingDoc with t2 unlocked and a third clip on t1. */
function doc(): ProjectDoc {
  const d = editingDoc();
  const [t1, t2] = d.tracks as Obj[];
  delete (t2 as Obj).locked;
  ((t1 as Obj).clips as Obj[]).push(clip("c4", 120, 10, { props: { size: 7 } }));
  return d;
}

const LAYOUTS: [string, (d: ProjectDoc) => string][] = [
  ["indent 2", (d) => `${JSON.stringify(d, null, 2)}\n`],
  ["tabs, CRLF", (d) => JSON.stringify(d, null, "\t").replace(/\n/g, "\r\n")],
  ["one line", (d) => JSON.stringify(d)],
];

describe("moving one clip", () => {
  for (const [layout, write] of LAYOUTS) {
    it(`in time rewrites only its from (${layout})`, () => {
      const start = write(doc());
      const out = written(start, { type: "moveClip", payload: { clip: "c4", from: 150 } });
      expect(changed(start, out)).toEqual({ was: "2", now: "5" });
    });

    it(`to another track touches only the two clip lists (${layout})`, () => {
      const start = write(doc());
      const out = written(start, {
        type: "moveClip",
        payload: { clip: "c4", track: "t2", from: 200 },
      });
      expect(untouchedByteProblems(start, out)).toEqual([]);
      // with c4 taken out of each, the two texts are the same: nothing else moved
      const without = (t: string, path: (string | number)[], i: number) => {
        const r = removeElementAt(t, path, i);
        if ("problem" in r) throw new Error(r.problem);
        return r.text;
      };
      expect(without(out, ["tracks", 1, "clips"], 1)).toBe(
        without(start, ["tracks", 0, "clips"], 2),
      );
    });
  }

  it("keeps a hand-written clip's own spacing when another clip moves", () => {
    const start = readFileSync(
      new URL("./fixtures/v1-migrated/keyframes-everywhere.json", import.meta.url),
      "utf8",
    );
    const first = (JSON.parse(start).tracks as Obj[])[0] as Obj;
    // the clip that starts last, so moving it one frame later overlaps nothing
    const c = (first.clips as Obj[]).reduce((a, b) => (Number(b.from) > Number(a.from) ? b : a));
    const out = written(start, {
      type: "moveClip",
      payload: { clip: c.id, from: Number(c.from) + 1 },
    });
    expect(untouchedByteProblems(start, out)).toEqual([]);
    // only the clip's own text changed: its from and its keys' frames
    const span = JSON.stringify(c).length;
    const { was, now } = changed(start, out);
    expect(was.length).toBeLessThan(span);
    expect(now.length).toBe(was.length);
  });
});

describe("reordering by id", () => {
  for (const [layout, write] of LAYOUTS) {
    it(`moves each track as its own bytes (${layout})`, () => {
      const start = write(doc());
      const out = written(start, { type: "reorderTracks", payload: { order: ["a3", "t1", "t2"] } });
      expect(untouchedByteProblems(start, out)).toEqual([]);
      expect(out.length).toBe(start.length);
    });

    it(`moves a modifier as its own bytes and undoes to the same bytes (${layout})`, () => {
      const start = write(doc());
      const r = applyOperationToText(
        start,
        { type: "moveModifier", payload: { clip: "c2", modifier: "m2", index: 0 } },
        testContext(),
      );
      if ("problem" in r) throw new Error(r.problem);
      expect(untouchedByteProblems(start, r.text)).toEqual([]);
      expect(written(r.text, r.inverse)).toBe(start);
    });
  }

  it("keeps the most items in place: one move is one cut and one paste", () => {
    const ids = ["a", "b", "c", "d", "e"].map((id) => ({ id }));
    const edits = diffDocuments({ xs: ids }, { xs: [ids[4], ...ids.slice(0, 3)] });
    expect(edits.map((e) => e.op)).toEqual(["cut", "remove", "paste"]);
  });

  it("the same items in a new order: one reorder edit, then each item's own edits", () => {
    const ids = ["a", "b", "c"].map((id) => ({ id, v: 0 }));
    const edits = diffDocuments({ xs: ids }, { xs: [{ id: "c", v: 1 }, ids[0], ids[1]] });
    expect(edits).toEqual([
      { op: "reorder", path: ["xs"], order: [2, 0, 1] },
      { op: "set", path: ["xs", 0, "v"], value: 1 },
    ]);
  });

  it("never replaces a list with ids whole: only its changed items are edited, however many", () => {
    const a = Array.from({ length: 100 }, (_, i) => ({ id: `x${i}`, v: 0 }));
    const b = a.map((x, i) => (i < MAX_EDITS_PER_VALUE + 1 ? { ...x, v: 1 } : x));
    const edits = diffDocuments({ xs: a }, { xs: b });
    expect(edits).toHaveLength(MAX_EDITS_PER_VALUE + 1);
    expect(edits.every((e) => e.op === "set" && e.path[2] === "v")).toBe(true);
  });

  it("replaces an object or a list without ids whole past MAX_EDITS_PER_VALUE changes", () => {
    const n = MAX_EDITS_PER_VALUE + 1;
    const o = Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, 0]));
    const o2 = Object.fromEntries(Object.keys(o).map((k) => [k, 1]));
    expect(diffDocuments({ o }, { o: o2 })).toEqual([{ op: "set", path: ["o"], value: o2 }]);
    const xs = Array.from({ length: n }, () => 0);
    const ys = xs.map(() => 1);
    expect(diffDocuments({ xs }, { xs: ys })).toEqual([{ op: "set", path: ["xs"], value: ys }]);
  });
});

describe("arrays without ids", () => {
  it("are edited at their ends when only the end changed", () => {
    expect(diffDocuments({ xs: [1, 2] }, { xs: [1, 2, 3] })).toEqual([
      { op: "insert", path: ["xs"], index: 2, value: 3 },
    ]);
    expect(diffDocuments({ xs: [1, 2, 3] }, { xs: [1] })).toEqual([
      { op: "remove", path: ["xs"], index: 2 },
      { op: "remove", path: ["xs"], index: 1 },
    ]);
  });

  it("are edited item by item when the length stayed", () => {
    expect(diffDocuments({ xs: [1, { a: 1, b: 2 }] }, { xs: [1, { a: 1, b: 3 }] })).toEqual([
      { op: "set", path: ["xs", 1, "b"], value: 3 },
    ]);
  });

  it("are replaced whole otherwise", () => {
    expect(diffDocuments({ xs: [1, 2, 3] }, { xs: [2, 3] })).toEqual([
      { op: "set", path: ["xs"], value: [2, 3] },
    ]);
  });
});
