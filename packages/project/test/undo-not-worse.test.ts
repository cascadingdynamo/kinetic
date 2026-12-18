/**
 * A batch's undo keeps to what the whole batch changed (`netUndo`), yet it may never be worse than
 * every call's own undo, last first, which is what a batch's undo was before (`plainUndo`): for
 * the same batch and the same later change, it may not ask where that one doesn't, be refused where
 * that one isn't, or write over the later change where that one doesn't.
 *
 * `KINETIC_FUZZ_SEEDS=<n>` runs n times as many seeds.
 */
import { env } from "node:process";
import { describe, expect, it } from "vitest";
import {
  applyBatch,
  clashesWith,
  type OperationCall,
  type ProjectDoc,
  rebaseCalls,
  shiftsOf,
  type Touched,
  touchedValues,
  touchesOverlap,
  undoFootprint,
} from "../src/index.js";
import { firstDifference } from "../src/operations/self-check.js";
import { editingDoc } from "./fixtures.js";
import { noNewIds, testContext } from "./operation-kit.js";
import { plainUndo, randomCall, seeded } from "./random-edits.js";

const SEEDS = 4000 * Number(env.KINETIC_FUZZ_SEEDS ?? 1);

const run = (d: ProjectDoc, calls: readonly OperationCall[], ctx = testContext()) => {
  const r = applyBatch(d, calls, ctx);
  return "problem" in r ? null : r;
};

type Obj = Record<string, unknown>;

/** The value at `path` in clip `clip` of `doc`, a list with ids stepped by id. */
function valueAt(doc: ProjectDoc, clip: string, path: readonly string[]): unknown {
  const c = (doc.tracks as { clips: Obj[] }[]).flatMap((t) => t.clips).find((x) => x.id === clip);
  return path.reduce<unknown>((x, k) => {
    if (Array.isArray(x)) return x.find((i) => (i as Obj | null)?.id === k);
    return x && typeof x === "object" ? (x as Obj)[k] : undefined;
  }, c);
}

/** A keyframe's frame moved with its clip, by the clip's own delta: kept, not lost (a clip moves
    with its keyframes). */
function ridesClip(t: Touched, was: ProjectDoc, now: ProjectDoc): boolean {
  if ("file" in t || !t.clip || t.path.at(-1) !== "frame" || t.path.at(-3) !== "keyframes")
    return false;
  const d = (doc: ProjectDoc) => Number(valueAt(doc, t.clip as string, t.path));
  const from = (doc: ProjectDoc) => Number(valueAt(doc, t.clip as string, ["from"]));
  return d(now) - d(was) === from(now) - from(was);
}

/** What undoing with `inverse` after `later` does, as the history runs it; `later` lost leaves
    out keyframes it only carried along with their clip. */
type Outcome = { asks: true } | { asks: false; refused: boolean; lost: Touched[] };

function undoAfter(
  before: ProjectDoc,
  was: ProjectDoc,
  now: ProjectDoc,
  touched: Touched[],
  inverse: OperationCall[],
  later: Touched[],
): Outcome {
  if (clashesWith(undoFootprint(touched, inverse), later)) return { asks: true };
  const calls = rebaseCalls(inverse, shiftsOf(later));
  if (!calls) return { asks: true };
  const r = applyBatch(now, calls, noNewIds(), { judgedBy: before });
  const own = later.filter((t) => !ridesClip(t, was, now));
  if ("problem" in r) return { asks: false, refused: true, lost: [] };
  return {
    asks: false,
    refused: false,
    lost: touchedValues(now, r.doc).filter(
      (t) => !ridesClip(t, now, r.doc) && touchesOverlap([t], own),
    ),
  };
}

/** Why `mine` is worse than `theirs`, or null. */
function worse(mine: Outcome, theirs: Outcome): string | null {
  if (mine.asks) return theirs.asks ? null : "asks";
  // a refusal is better than a silent loss
  if (mine.refused)
    return theirs.asks || theirs.refused || theirs.lost.length > 0 ? null : "refused";
  if (mine.lost.length === 0) return null;
  if (theirs.asks || theirs.refused) return "lost";
  return mine.lost.every((t) => touchesOverlap([t], theirs.lost)) ? null : "lost";
}

/** A batch of two to four calls, now and then holding a call's own undo (a change taken back). */
function randomBatch(doc: ProjectDoc, rnd: () => number): OperationCall[] | null {
  const calls: OperationCall[] = [];
  let d = doc;
  const n = 2 + Math.floor(rnd() * 3);
  for (let i = 0; i < n; i++) {
    const c = randomCall(d, rnd, 20 + i);
    const r = c && run(d, [c]);
    if (!c || !r) continue;
    calls.push(c);
    d = r.doc;
    if (rnd() < 0.25) {
      const back = run(d, r.inverse, noNewIds());
      if (back) {
        calls.push(...r.inverse);
        d = back.doc;
      }
    }
  }
  return calls.length >= 2 ? calls : null;
}

describe("a batch's undo is never worse than every call's own undo", () => {
  it(`${SEEDS} seeded batches, each with a later change: no extra question, refusal or loss`, () => {
    const bad: unknown[] = [];
    let checked = 0;
    let differ = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const rnd = seeded(seed);
      let d = editingDoc() as ProjectDoc;
      for (let i = 0; i < 3; i++) {
        const c = randomCall(d, rnd, i);
        const r = c && run(d, [c]);
        if (r) d = r.doc;
      }
      const batch = randomBatch(d, rnd);
      const A = batch && run(d, batch);
      if (!batch || !A) continue;
      const tA = touchedValues(d, A.doc);
      if (tA.length === 0) continue;
      const main = plainUndo(d, batch);
      if (JSON.stringify(main) !== JSON.stringify(A.inverse)) differ++;
      // undone at once: back exactly, as the history runs it (with the document it returns to)
      const now = applyBatch(A.doc, A.inverse, noNewIds(), { returnsTo: d });
      const then = applyBatch(A.doc, main, noNewIds(), { returnsTo: d });
      if ("problem" in now && !("problem" in then)) bad.push({ seed, batch, at: "once" });
      else if (!("problem" in now) && firstDifference(now.doc, d) !== null)
        bad.push({
          seed,
          batch,
          at: "once",
          inexact: firstDifference(now.doc, d),
        });
      // undone after a later change
      const cb = randomCall(A.doc, rnd, 30);
      const B = cb && run(A.doc, [cb]);
      if (!cb || !B) continue;
      const tB = touchedValues(A.doc, B.doc);
      if (tB.length === 0) continue;
      checked++;
      const why = worse(
        undoAfter(d, A.doc, B.doc, tA, A.inverse, tB),
        undoAfter(d, A.doc, B.doc, tA, main, tB),
      );
      if (why) bad.push({ seed, batch, later: cb, why });
    }
    expect(checked).toBeGreaterThan(1000);
    expect(differ).toBeGreaterThan(100);
    expect(bad.map((b) => JSON.stringify(b).slice(0, 400))).toEqual([]);
  }, 300_000);

  it("an agent's clip put on a track it then removed: undo keeps your later rename", () => {
    const d0 = editingDoc() as ProjectDoc;
    const T = run(d0, [
      {
        type: "addTrack",
        payload: { track: { name: "Titles", kind: "visual" } },
      },
    ]);
    if (!T) throw new Error("addTrack refused");
    const d = T.doc;
    const tid = (d.tracks as { id: string }[]).at(-1)?.id as string;
    const A = run(d, [
      {
        type: "addClip",
        payload: {
          track: tid,
          clip: { component: "Box", from: 0, duration: 10, props: {} },
        },
      },
      { type: "removeTrack", payload: { track: tid } },
    ]);
    if (!A) throw new Error("batch refused");
    expect(A.inverse.map((c) => c.type)).not.toContain("replaceDocument");
    const B = run(A.doc, [{ type: "setClipMeta", payload: { clip: "s1", name: "Yours" } }]);
    if (!B) throw new Error("setClipMeta refused");
    const tB = touchedValues(A.doc, B.doc);
    const o = undoAfter(d, A.doc, B.doc, touchedValues(d, A.doc), A.inverse, tB);
    expect(o).toEqual({ asks: false, refused: false, lost: [] });
  });

  it("a timing change between trims, then an asset removed: undo gives back the project", () => {
    const d = editingDoc() as ProjectDoc;
    const A = run(d, [
      { type: "trimClip", payload: { clip: "s1", edge: "start", frame: 15 } },
      { type: "updateSettings", payload: { fps: 50 } },
      { type: "trimClip", payload: { clip: "s1", edge: "start", frame: 0 } },
      { type: "removeAsset", payload: { asset: "font" } },
    ]);
    if (!A) throw new Error("batch refused");
    for (const o of [{}, { returnsTo: d }]) {
      const u = applyBatch(A.doc, A.inverse, noNewIds(), o);
      if ("problem" in u) throw new Error(u.problem);
      expect(firstDifference(u.doc, d)).toBeNull();
    }
  });
});
