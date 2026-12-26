/**
 * A batch's undo keeps to what the whole batch changed (`netUndo`) and puts items back by their
 * neighbours, yet it may never be worse than main's undo (`mainProject`: main's own operations,
 * reach and conflict rule). A later removal of an explicitly named neighbour can require a
 * question even when main's index happens to work. Reject other extra questions, new refusals
 * and every silent overwrite of a later change.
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
import { isKeyFrameLeaf } from "../src/touched.js";
import { clip, editingDoc } from "./fixtures.js";
import { mainProject } from "./main-oracle.js";
import { noNewIds, testContext } from "./operation-kit.js";
import { randomCall as anyCall, clipOf, ridesClip, seeded } from "./random-edits.js";

const main = await mainProject();

/** A random call without markers or an asset's new file: main has neither to compare with. */
const randomCall = (d: ProjectDoc, rnd: () => number, n: number) => {
  const call = anyCall(d, rnd, n, false);
  return call?.type === "setAssetPath" ? null : call;
};

const SEEDS = 4000 * Number(env.KINETIC_FUZZ_SEEDS ?? 1);

const run = (d: ProjectDoc, calls: readonly OperationCall[], ctx = testContext()) => {
  const r = applyBatch(d, calls, ctx);
  return "problem" in r ? null : r;
};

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
  const shifts = P.shiftsOf(later);
  const calls = P.rebaseCalls(inverse, shifts);
  const asks = !calls || P.clashesWith(P.undoFootprint(touched, inverse), later);
  const r = calls && P.applyBatch(now, calls, noNewIds(), { judgedBy: before });
  if (!calls || !r || "problem" in r) return { asks, doc: null, lost: [] };
  const own = later.filter(
    (t) => "file" in t || !t.clip || !shifts.has(t.clip) || !isKeyFrameLeaf(t.path),
  );
  // a start put back moved by the later move (the undo follows it, #282) keeps that move
  const from = (doc: ProjectDoc, clip: string) => Number(clipOf(doc, clip)?.from);
  const keepsMove = (t: Touched) =>
    !("file" in t) &&
    t.clip !== undefined &&
    (P.isShiftMarker(t) || (t.path.length === 1 && t.path[0] === "from")) &&
    from(r.doc, t.clip) - from(before, t.clip) === from(now, t.clip) - from(was, t.clip);
  const lost = touchedValues(now, r.doc).filter(
    (t) => !ridesClip(calls, t, now, r.doc) && !keepsMove(t) && touchesOverlap([t], own),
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
  return mine.lost.length === 0 ? null : "lost";
}

/** The one extra question History promises (#78 P2). Check both the actual neighbour
    named in the inverse and the sole overlapping path, independently of the conflict rule. */
function removedNeighbour(
  inverse: OperationCall[],
  touched: Touched[],
  change: OperationCall,
  later: Touched[],
): boolean {
  const fields: Record<string, string> = {
    removeClip: "clip",
    removeTrack: "track",
    removeModifier: "modifier",
  };
  const field = fields[change.type];
  const id = field && (change.payload as Record<string, unknown>)[field];
  if (typeof id !== "string") return false;
  const [hit, ...others] = branch
    .undoFootprint(touched, inverse)
    .filter((t) => touchesOverlap([t], later));
  if (
    !hit ||
    others.length ||
    "file" in hit ||
    hit.path.at(-1) !== "#place" ||
    hit.path.at(-2) !== id
  )
    return false;
  return inverse.some(({ type, payload }) => {
    // a clip with a muted check goes back inside a restoreRemoved
    const put = type === "restoreRemoved" ? (payload as { call: OperationCall }).call : { payload };
    const place = put.payload as { after?: string; before?: string };
    return place.after === id || place.before === id;
  });
}

/** Whether main made another document only because it rounded a clip's offset and content length
    each on its own at a new frame rate (before 1dcd91a2), which is a frame at most: then its undo
    is another one too. */
const roundedOtherwise = (batch: OperationCall[], theirs: ProjectDoc, mine: ProjectDoc) => {
  const frames = (doc: ProjectDoc) =>
    clipsOf(doc).flatMap((c) => [Number(c.offset ?? 0), Number(c.contentLength ?? 0)]);
  const rest = (doc: ProjectDoc) =>
    JSON.stringify(doc, (k, v) => (k === "offset" || k === "contentLength" ? undefined : v));
  const ours = frames(mine);
  return (
    batch.some((c) => c.type === "updateSettings" && "fps" in (c.payload as object)) &&
    rest(theirs) === rest(mine) &&
    frames(theirs).every((f, i) => Math.abs(f - (ours[i] ?? Number.NaN)) <= 1)
  );
};
const clipsOf = (doc: ProjectDoc) =>
  (doc.tracks as { clips: Record<string, unknown>[] }[]).flatMap((t) => t.clips);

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
    `${SEEDS} seeded batches, each with a later change: no extra question except for a removed neighbour, no new refusal or loss`,
    () => {
      if (!main) return;
      const bad: unknown[] = [];
      let checked = 0;
      let differ = 0;
      const excused: number[] = [];
      const wrapped: number[] = [];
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
          if ("problem" in M || !roundedOtherwise(batch, M.doc, A.doc))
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
        const mine = undoAfter(branch, d, A.doc, B.doc, tA, A.inverse, tB);
        let why = worse(mine, theirs);
        // asking first is right where main's undo, then the later change's own undo, doesn't
        // give back the project before both (a put-back place the later change made ambiguous)
        if (why === "asks" && theirs.doc) {
          const MB = main.applyBatch(A.doc, [cb], testContext());
          const tU = touchedValues(B.doc, theirs.doc);
          const next =
            "problem" in MB ? null : undoAfter(main, A.doc, B.doc, theirs.doc, tB, MB.inverse, tU);
          if (!next || next.asks || !next.doc || firstDifference(next.doc, d) !== null) why = null;
        }
        if (
          why === "asks" &&
          mine.doc &&
          mine.lost.length === 0 &&
          removedNeighbour(A.inverse, tA, cb, tB)
        ) {
          excused.push(seed);
          if (A.inverse.some((c) => c.type === "restoreRemoved")) wrapped.push(seed);
          continue;
        }
        if (why) bad.push({ seed, batch, later: cb, why, inv: A.inverse });
      }
      expect(checked).toBeGreaterThan(1000);
      expect(differ).toBeGreaterThan(100);
      expect(bad.map((b) => JSON.stringify(b))).toEqual([]);
      // the allowed extra questions stay as rare as in 400,000 seeds: 25, 3 of them for a clip
      // with a muted check; none in the default 4000
      expect(excused.length, `${excused}`).toBeLessThanOrEqual(Math.floor((25 * SEEDS) / 400_000));
      expect(wrapped.length, `${wrapped}`).toBeLessThanOrEqual(Math.floor((3 * SEEDS) / 400_000));
    },
    300_000,
  );

  it.each([false, true])(
    "removing a named neighbour needs a question (split first: %s)",
    (split) => {
      // Without the question, the two undos either misorder c1 and c2 (23994, 349521)
      // or the second depends on a clip the first took away (194771).
      const initial = editingDoc() as ProjectDoc;
      const extra = run(initial, [
        {
          type: "addClip",
          payload: { track: "t1", clip: clip("last", 120, 10) },
        },
      ]);
      if (!extra) throw new Error("addClip refused");
      const d = split ? initial : extra.doc;
      const remove = { type: "removeClip", payload: { clip: "c2" } };
      const yours = { type: "removeClip", payload: { clip: "c1" } };
      const A = run(
        d,
        split ? [{ type: "splitClip", payload: { clip: "c2", at: 65 } }, remove] : [remove],
      );
      const B = A && run(A.doc, [yours]);
      if (!A || !B) throw new Error("refused");
      const a = touchedValues(d, A.doc);
      const b = touchedValues(A.doc, B.doc);
      expect(removedNeighbour(A.inverse, a, yours, b)).toBe(true);
      expect(removedNeighbour(A.inverse, a, yours, [...b, ...a])).toBe(false);
      const forced = undoAfter(branch, d, A.doc, B.doc, a, A.inverse, b);
      expect(forced).toMatchObject({ asks: true, lost: [] });
      if (!forced.doc) throw new Error("first undo refused");
      const next = undoAfter(
        branch,
        A.doc,
        B.doc,
        forced.doc,
        b,
        B.inverse,
        touchedValues(B.doc, forced.doc),
      );
      if (!next.doc) throw new Error("second undo refused");
      expect(next.asks).toBe(split);
      expect(firstDifference(next.doc, d)).toEqual(split ? null : ["tracks", 0, "clips", 0]);
    },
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
