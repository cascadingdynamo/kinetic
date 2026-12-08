/**
 * Ripple edits as batches (plan Task 38, #11, owner answer 5): Delete and Close Gap and the
 * ripple trims are no new operation, only `removeClip`, `trimClip` and `moveClips` in one batch.
 * The clips after the cut on its track move by what was cut, each with its group (a linked sound
 * keeps in step). Nothing pre-checks a lock: a ripple that touches a locked clip is sent whole
 * and the operations refuse it whole, the lock its cause (#309's one lock rule).
 */
import {
  applyBatch,
  createOperationContext,
  type OperationCall,
  type ProjectDoc,
} from "@kinetic/project";
import { describe, expect, it } from "vitest";
import { buildTimeline } from "../../src/ui/panels/timeline/model/model.js";
import { rippleDeleteCalls, rippleTrimCalls } from "../../src/ui/panels/timeline/model/ripple.js";
import { timelineDoc } from "./helpers/timeline-doc.js";

type Obj = Record<string, unknown>;

/** The small project (main: a 0–30, b 60–90, c 100–110; over: d 40–50; sound: s 0–40; held,
    locked: e 200–210) with some members set on its clips. */
function docWith(members: Record<string, Obj> = {}): ProjectDoc {
  const doc = timelineDoc() as unknown as { tracks: { clips: Obj[] }[] };
  for (const t of doc.tracks)
    for (const c of t.clips) Object.assign(c, members[c.id as string] ?? {});
  return doc as unknown as ProjectDoc;
}

const ctx = () => createOperationContext(null);

function applied(doc: ProjectDoc, calls: readonly OperationCall[]): ProjectDoc {
  const r = applyBatch(doc, calls, ctx());
  if ("problem" in r) throw new Error(r.problem);
  return r.doc;
}

/** Each clip's [from, end) after the batch, by id. */
function spans(doc: ProjectDoc): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  for (const t of doc.tracks as { clips: Obj[] }[])
    for (const c of t.clips)
      out[c.id as string] = [Number(c.from), Number(c.from) + Number(c.duration)];
  return out;
}

describe("Delete and Close Gap", () => {
  it("removes the clip and moves the later clips of its track back by its length", () => {
    const doc = docWith();
    const calls = rippleDeleteCalls(buildTimeline(doc), ["b"]);
    expect(calls).toEqual([
      { type: "removeClip", payload: { clip: "b" } },
      { type: "moveClips", payload: { clips: ["c"], by: -30 } },
    ]);
    const after = spans(applied(doc, calls));
    expect(after.c).toEqual([70, 80]);
    expect(after.a).toEqual([0, 30]);
    expect(after.d).toEqual([40, 50]); // another track stays
    expect(after.b).toBeUndefined();
  });

  it("two cuts on one track: a clip after both moves back by both", () => {
    const doc = docWith();
    const after = spans(applied(doc, rippleDeleteCalls(buildTimeline(doc), ["a", "b"])));
    expect(after.c).toEqual([40, 50]);
  });

  it("a later clip's group comes with it, on another track too", () => {
    const doc = docWith({ c: { group: "g" }, d: { group: "g" } });
    const calls = rippleDeleteCalls(buildTimeline(doc), ["b"]);
    expect(calls).toContainEqual({ type: "moveClips", payload: { clips: ["c", "d"], by: -30 } });
    const after = spans(applied(doc, calls));
    expect(after.c).toEqual([70, 80]);
    expect(after.d).toEqual([10, 20]);
  });

  it("per track (M6): a clip after a moved group member on another track stays, so a gap opens there", () => {
    // c and d grouped; y follows d on Over (50–60). Deleting b moves c back 30 and d with it;
    // y is not after any cut on its own track, so it stays (the coordinator's per-track rule)
    const doc = docWith({ c: { group: "g" }, d: { group: "g" } }) as unknown as {
      tracks: { id: string; clips: Obj[] }[];
    };
    doc.tracks
      .find((t) => t.id === "over")
      ?.clips.push({ id: "y", component: "Rect", from: 50, duration: 10, props: {} });
    const d = doc as unknown as ProjectDoc;
    const after = spans(applied(d, rippleDeleteCalls(buildTimeline(d), ["b"])));
    expect(after.d).toEqual([10, 20]);
    expect(after.y).toEqual([50, 60]);
  });

  it("a moved group member that would land on a clip: refused whole, the clips named (M6)", () => {
    // c and d grouped; x sits on Over at 15–20, where d (40–50) would land moving back 30
    const doc = docWith({ c: { group: "g" }, d: { group: "g" } }) as unknown as {
      tracks: { id: string; clips: Obj[] }[];
    };
    doc.tracks
      .find((t) => t.id === "over")
      ?.clips.unshift({ id: "x", component: "Rect", from: 15, duration: 5, props: {} });
    const d = doc as unknown as ProjectDoc;
    const r = applyBatch(d, rippleDeleteCalls(buildTimeline(d), ["b"]), ctx());
    expect("refusal" in r && r.refusal.code).toBe("clip.overlap");
    expect("refusal" in r && r.refusal.message).toMatch(/Clip "d" would overlap clip "x"/);
  });

  it("a linked pair cut together closes each track's gap once", () => {
    // a and s are a linked pair at the start; b and d after them, linked too
    const doc = docWith({
      a: { group: "x" },
      s: { group: "x" },
      b: { group: "y" },
      d: { group: "y" },
    });
    const after = spans(applied(doc, rippleDeleteCalls(buildTimeline(doc), ["a", "s"])));
    expect(after.b).toEqual([30, 60]);
    expect(after.d).toEqual([10, 20]);
    expect(after.c).toEqual([70, 80]);
  });

  it("nothing after the cut: only the removal", () => {
    const doc = docWith();
    expect(rippleDeleteCalls(buildTimeline(doc), ["c"])).toEqual([
      { type: "removeClip", payload: { clip: "c" } },
    ]);
  });

  it("a locked clip in the ripple is not left out: the operations refuse the batch whole, the lock the cause", () => {
    // the cut on the locked track
    const doc = docWith();
    const cut = rippleDeleteCalls(buildTimeline(doc), ["e"]);
    expect(cut).toEqual([{ type: "removeClip", payload: { clip: "e" } }]);
    // a follower's group member on the locked track
    const linked = docWith({ c: { group: "g" }, e: { group: "g" } });
    const calls = rippleDeleteCalls(buildTimeline(linked), ["b"]);
    expect(calls).toContainEqual({ type: "moveClips", payload: { clips: ["c", "e"], by: -30 } });
    for (const [d, c] of [
      [doc, cut],
      [linked, calls],
    ] as const) {
      const r = applyBatch(d, c, ctx());
      expect("refusal" in r && r.refusal.code).toBe("track.locked");
    }
  });
});

describe("ripple trim to the playhead", () => {
  it("end, shorter: the clip ends at the playhead and what follows comes back", () => {
    const doc = docWith();
    const calls = rippleTrimCalls(buildTimeline(doc), ["a"], "end", 20);
    expect(calls).toEqual([
      { type: "trimClip", payload: { clip: "a", edge: "end", frame: 20 } },
      { type: "moveClips", payload: { clips: ["b", "c"], by: -10 } },
    ]);
    const after = spans(applied(doc, calls));
    expect(after).toMatchObject({ a: [0, 20], b: [50, 80], c: [90, 100] });
  });

  it("end, longer: what follows is pushed on first, then the clip grows", () => {
    const doc = docWith();
    const calls = rippleTrimCalls(buildTimeline(doc), ["b"], "end", 95);
    expect(calls).toEqual([
      { type: "moveClips", payload: { clips: ["c"], by: 5 } },
      { type: "trimClip", payload: { clip: "b", edge: "end", frame: 95 } },
    ]);
    expect(spans(applied(doc, calls))).toMatchObject({ b: [60, 95], c: [105, 115] });
  });

  it("start, shorter: the part before the playhead goes and the clip keeps its first frame's place", () => {
    const doc = docWith();
    const calls = rippleTrimCalls(buildTimeline(doc), ["b"], "start", 70);
    expect(calls).toEqual([
      { type: "trimClip", payload: { clip: "b", edge: "start", frame: 70 } },
      { type: "moveClips", payload: { clips: ["b", "c"], by: -10 } },
    ]);
    expect(spans(applied(doc, calls))).toMatchObject({ b: [60, 80], c: [90, 100] });
  });

  it("start, longer: the clip and what follows move on, then its start comes back", () => {
    const doc = docWith();
    const calls = rippleTrimCalls(buildTimeline(doc), ["b"], "start", 50);
    expect(calls).toEqual([
      { type: "moveClips", payload: { clips: ["b", "c"], by: 10 } },
      { type: "trimClip", payload: { clip: "b", edge: "start", frame: 60 } },
    ]);
    expect(spans(applied(doc, calls))).toMatchObject({ b: [60, 100], c: [110, 120] });
  });

  it("a cut clip keeps its own move in a group whose members move differently (M5)", () => {
    // b 60–90 and d 40–50 grouped, both selected; the playhead at 45 is before b and inside d
    const doc = docWith({ b: { group: "g" }, d: { group: "g" } });
    const after = spans(applied(doc, rippleTrimCalls(buildTimeline(doc), ["b", "d"], "start", 45)));
    // d loses 40–45 and keeps its first frame's place; b shows 15 hidden frames, keeping its own
    expect(after.d).toEqual([40, 45]);
    expect(after.b).toEqual([60, 105]);
    expect(after.c).toEqual([115, 125]);
  });

  it("a playhead that would leave no clip trims nothing", () => {
    const m = buildTimeline(docWith());
    expect(rippleTrimCalls(m, ["b"], "end", 60)).toEqual([]);
    expect(rippleTrimCalls(m, ["b"], "start", 90)).toEqual([]);
    expect(rippleTrimCalls(m, ["b"], "end", 90)).toEqual([]);
  });

  it("a follower's group member on a locked track: refused whole, the lock the cause", () => {
    const doc = docWith({ c: { group: "g" }, e: { group: "g" } });
    const r = applyBatch(doc, rippleTrimCalls(buildTimeline(doc), ["a"], "end", 20), ctx());
    expect("refusal" in r && r.refusal.code).toBe("track.locked");
  });
});
