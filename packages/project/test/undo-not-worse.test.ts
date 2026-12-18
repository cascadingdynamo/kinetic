/**
 * A batch's undo keeps to what the whole batch changed (`netUndo`) and puts items back by their
 * neighbours, yet it may never be worse than main's undo (`mainProject`: main's own operations,
 * reach and conflict rule): for the same batch and the same later change, it may not ask where
 * main's doesn't, be refused where main's isn't, or write over the later change where main's
 * doesn't.
 *
 * `KINETIC_FUZZ_SEEDS=<n>` runs n times as many seeds.
 */
import { env } from "node:process";
import { describe, expect, it } from "vitest";
import * as branch from "../src/index.js";
import {
  applyBatch,
  type OperationCall,
  type ProjectDoc,
  type Touched,
  touchedValues,
  touchesOverlap,
} from "../src/index.js";
import { firstDifference } from "../src/operations/self-check.js";
import { editingDoc } from "./fixtures.js";
import { mainProject } from "./main-oracle.js";
import { noNewIds, testContext } from "./operation-kit.js";
import { randomCall, seeded } from "./random-edits.js";

const main = await mainProject();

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

/** What undoing with `inverse` after `later` does, as the history runs it: whether it asks, and
    what running it anyway gives (`doc`, none when refused) and writes over `later` (`lost`,
    keyframes it only carried along with their clip left out). */
interface Outcome {
  asks: boolean;
  doc: ProjectDoc | null;
  lost: Touched[];
}

function undoAfter(
  P: typeof branch,
  before: ProjectDoc,
  was: ProjectDoc,
  now: ProjectDoc,
  touched: Touched[],
  inverse: OperationCall[],
  later: Touched[],
): Outcome {
  const calls = P.rebaseCalls(inverse, P.shiftsOf(later));
  const asks = !calls || P.clashesWith(P.undoFootprint(touched, inverse), later);
  const r = calls && P.applyBatch(now, calls, noNewIds(), { judgedBy: before });
  if (!r || "problem" in r) return { asks, doc: null, lost: [] };
  const own = later.filter((t) => !ridesClip(t, was, now));
  // a start put back moved by the later move (the undo follows it, #282) keeps that move
  const from = (doc: ProjectDoc, clip: string) => Number(valueAt(doc, clip, ["from"]));
  const keepsMove = (t: Touched) =>
    !("file" in t) &&
    t.clip !== undefined &&
    t.path.length === 1 &&
    t.path[0] === "from" &&
    from(r.doc, t.clip) - from(before, t.clip) === from(now, t.clip) - from(was, t.clip);
  const lost = touchedValues(now, r.doc).filter(
    (t) => !ridesClip(t, now, r.doc) && !keepsMove(t) && touchesOverlap([t], own),
  );
  return { asks, doc: r.doc, lost };
}

/** Why `mine` is worse than `theirs`, or null. Asking is worse only where `theirs` doesn't and
    gives back the very project `mine` would: an undo that misplaces nothing and loses nothing. */
function worse(mine: Outcome, theirs: Outcome): string | null {
  const clean = (o: Outcome) => o.doc !== null && o.lost.length === 0;
  if (mine.asks) {
    if (theirs.asks || !clean(theirs) || !mine.doc) return null;
    return firstDifference(mine.doc, theirs.doc as ProjectDoc) === null ? "asks" : null;
  }
  // a refusal is better than a silent loss
  if (!mine.doc) return theirs.asks || !clean(theirs) ? null : "refused";
  if (mine.lost.length === 0) return null;
  if (theirs.asks || !theirs.doc) return "lost";
  return mine.lost.every((t) => touchesOverlap([t], theirs.lost)) ? null : "lost";
}

/** The later change: half the time one that adds or takes out an item next to others, which a
    put-back's place depends on. */
const NEXT_TO = new Set(["removeClip", "removeModifier", "addModifier", "removeTrack", "addTrack"]);
function laterCall(doc: ProjectDoc, rnd: () => number): OperationCall | null {
  const want = rnd() < 0.5;
  for (let i = 0; i < 10; i++) {
    const c = randomCall(doc, rnd, 30);
    if (!want || (c && NEXT_TO.has(c.type))) return c;
  }
  return null;
}

/** A batch of one to four calls, now and then holding a call's own undo (a change taken back):
    as this branch writes it, and as main does (its own undo for that one). */
function randomBatch(
  doc: ProjectDoc,
  rnd: () => number,
  M: typeof branch,
): [OperationCall[], OperationCall[]] | null {
  const calls: OperationCall[] = [];
  const theirs: OperationCall[] = [];
  let d = doc;
  const n = 1 + Math.floor(rnd() * 4);
  for (let i = 0; i < n; i++) {
    const c = randomCall(d, rnd, 20 + i);
    const r = c && run(d, [c]);
    if (!c || !r) continue;
    const m = M.applyBatch(d, [c], testContext());
    if ("problem" in m) return null;
    calls.push(c);
    theirs.push(c);
    d = r.doc;
    if (rnd() < 0.25) {
      const back = run(d, r.inverse, noNewIds());
      if (back) {
        calls.push(...r.inverse);
        theirs.push(...m.inverse);
        d = back.doc;
      }
    }
  }
  return calls.length > 0 ? [calls, theirs] : null;
}

describe("a batch's undo is never worse than main's", () => {
  it.skipIf(!main)(
    `${SEEDS} seeded batches, each with a later change: no extra question, refusal or loss`,
    () => {
      if (!main) return;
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
        const both = randomBatch(d, rnd, main);
        if (!both) continue;
        const [batch, mainBatch] = both;
        const A = run(d, batch);
        if (!A) continue;
        const tA = touchedValues(d, A.doc);
        if (tA.length === 0) continue;
        const M = main.applyBatch(d, mainBatch, testContext());
        if ("problem" in M || firstDifference(M.doc, A.doc) !== null) {
          bad.push({ seed, batch, at: "apply" });
          continue;
        }
        const mainUndo = M.inverse;
        if (JSON.stringify(mainUndo) !== JSON.stringify(A.inverse)) differ++;
        // undone at once: back exactly, as the history runs it (with the document it returns to)
        const now = applyBatch(A.doc, A.inverse, noNewIds(), { returnsTo: d });
        const then = main.applyBatch(A.doc, mainUndo, noNewIds(), { returnsTo: d });
        if ("problem" in now && !("problem" in then)) bad.push({ seed, batch, at: "once" });
        else if (!("problem" in now) && firstDifference(now.doc, d) !== null)
          bad.push({
            seed,
            batch,
            at: "once",
            inexact: firstDifference(now.doc, d),
          });
        // undone after a later change
        const cb = laterCall(A.doc, rnd);
        const B = cb && run(A.doc, [cb]);
        if (!cb || !B) continue;
        const tB = touchedValues(A.doc, B.doc);
        if (tB.length === 0) continue;
        checked++;
        const theirs = undoAfter(main, d, A.doc, B.doc, tA, mainUndo, tB);
        let why = worse(undoAfter(branch, d, A.doc, B.doc, tA, A.inverse, tB), theirs);
        // asking first is right where main's undo, then the later change's own undo, doesn't
        // give back the project before both (a put-back place the later change made ambiguous)
        if (why === "asks" && theirs.doc) {
          const MB = main.applyBatch(A.doc, [cb], testContext());
          const tU = touchedValues(B.doc, theirs.doc);
          const next =
            "problem" in MB ? null : undoAfter(main, A.doc, B.doc, theirs.doc, tB, MB.inverse, tU);
          if (!next || next.asks || !next.doc || firstDifference(next.doc, d) !== null) why = null;
        }
        if (why) bad.push({ seed, batch, later: cb, why, inv: A.inverse });
      }
      expect(checked).toBeGreaterThan(1000);
      expect(differ).toBeGreaterThan(100);
      expect(bad.map((b) => JSON.stringify(b))).toEqual([]);
    },
    300_000,
  );

  it.each([
    [
      "an agent's split, then your removal of the clip before it",
      { type: "splitClip", payload: { clip: "c2", at: 75 } },
      { type: "removeClip", payload: { clip: "c1" } },
    ],
    [
      "an agent's modifier moved, then your modifier added",
      { type: "moveModifier", payload: { clip: "c2", modifier: "m1", index: 1 } },
      { type: "addModifier", payload: { clip: "c2", modifier: { type: "Shadow" } } },
    ],
  ] as [string, OperationCall, OperationCall][])(
    "%s: Undo Agent Change doesn't ask, and both undos give back the project",
    (_, agent, yours) => {
      const d = editingDoc() as ProjectDoc;
      const A = run(d, [agent]);
      const B = A && run(A.doc, [yours]);
      if (!A || !B) throw new Error("refused");
      const tB = touchedValues(A.doc, B.doc);
      const u = undoAfter(branch, d, A.doc, B.doc, touchedValues(d, A.doc), A.inverse, tB);
      expect(u).toMatchObject({ asks: false, lost: [] });
      const tU = touchedValues(B.doc, u.doc as ProjectDoc);
      const back = undoAfter(branch, A.doc, B.doc, u.doc as ProjectDoc, tB, B.inverse, tU);
      expect(back.asks).toBe(false);
      expect(firstDifference(back.doc as ProjectDoc, d)).toBeNull();
    },
  );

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
    const o = undoAfter(branch, d, A.doc, B.doc, touchedValues(d, A.doc), A.inverse, tB);
    expect(o).toMatchObject({ asks: false, lost: [] });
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
