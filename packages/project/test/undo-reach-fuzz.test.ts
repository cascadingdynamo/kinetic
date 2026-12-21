/**
 * Seeded fuzz of the history's conflict rule (plan Task 18, fix round 2): change A, then another
 * track's change B; when A's footprint (`undoFootprint`) doesn't
 * overlap what B touched, undoing A must write none of B's values. The same for redo: A, its undo,
 * then B, then A's redo. A loss here means an Undo or Redo would silently take back the other
 * track's work. `KINETIC_FUZZ_SEEDS=<n>` runs n times as many seeds.
 *
 * Keyframes riding their clip are not a loss: moving a clip shifts every keyframe's frame with it,
 * so a keyframe the other track added keeps its value and its place on the clip (`ridesClip`).
 */
import { env } from "node:process";
import { describe, expect, it } from "vitest";
import {
  applyBatch,
  clashesWith,
  type OperationCall,
  type ProjectDoc,
  type Touched,
  touchedValues,
  touchesOverlap,
  undoFootprint,
} from "../src/index.js";
import { firstDifference } from "../src/operations/self-check.js";
import { editingDoc } from "./fixtures.js";
import { mainProject } from "./main-oracle.js";
import { testContext } from "./operation-kit.js";
import { clipOf, randomCall, ridesClip, seeded } from "./random-edits.js";

/** Where git has the baseline, also count how many losses the batch's undo prevented. */
const main = await mainProject();

const SEEDS = 4000 * Number(env.KINETIC_FUZZ_SEEDS ?? 1);

const run = (d: ProjectDoc, calls: OperationCall[], P = { applyBatch }) => {
  const r = P.applyBatch(d, calls, testContext());
  return "problem" in r ? null : r;
};

/** What running `calls` on `doc` wrote over the other track's `theirs`, keyframes riding aside. */
function lost(
  doc: ProjectDoc,
  calls: OperationCall[],
  theirs: Touched[],
  P = { applyBatch },
): Touched[] | null {
  const r = run(doc, calls, P);
  if (!r) return null;
  const wrote = touchedValues(doc, r.doc).filter((t) => !ridesClip(calls, t, doc, r.doc));
  return wrote.filter((t) => touchesOverlap([t], theirs));
}

describe("undo and redo never take back the other track's change unasked", () => {
  it(`${SEEDS} seeded pairs of changes: no loss on undo or redo`, () => {
    const losses: unknown[] = [];
    let checked = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const rnd = seeded(seed);
      let d = editingDoc() as ProjectDoc;
      for (let i = 0; i < 4; i++) {
        const c = randomCall(d, rnd, i);
        const r = c && run(d, [c]);
        if (r) d = r.doc;
      }
      const ca = randomCall(d, rnd, 10);
      const A = ca && run(d, [ca]);
      if (!ca || !A) continue;
      const tA = touchedValues(d, A.doc);
      if (tA.length === 0) continue;
      // undo: B after A
      const cb = randomCall(A.doc, rnd, 11);
      const B = cb && run(A.doc, [cb]);
      if (cb && B) {
        const tB = touchedValues(A.doc, B.doc);
        if (tB.length > 0) {
          checked++;
          const asks = touchesOverlap(undoFootprint(tA, A.inverse), tB);
          const l = asks ? null : lost(B.doc, A.inverse, tB);
          if (l && l.length > 0) losses.push({ seed, undo: [ca, cb], lost: l });
        }
      }
      // redo: A, its undo, then B, then A's redo
      const U = run(A.doc, A.inverse);
      if (!U) continue;
      const cb2 = randomCall(U.doc, rnd, 12);
      const B2 = cb2 && run(U.doc, [cb2]);
      if (!cb2 || !B2) continue;
      const tB2 = touchedValues(U.doc, B2.doc);
      if (tB2.length === 0) continue;
      const refuses = touchesOverlap(undoFootprint(tA, U.inverse), tB2);
      const l = refuses ? null : lost(B2.doc, U.inverse, tB2);
      if (l && l.length > 0) losses.push({ seed, redo: [ca, cb2], lost: l });
    }
    expect(checked).toBeGreaterThan(1000);
    expect(losses).toEqual([]);
    // about 3 s alone; more while the whole suite runs in parallel
  }, 60_000);

  it(`${SEEDS} seeded batches holding a call that changes nothing: its undo writes nothing (#78 P1)`, () => {
    const losses: unknown[] = [];
    let checked = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const rnd = seeded(seed);
      let d = editingDoc() as ProjectDoc;
      for (let i = 0; i < 4; i++) {
        const c = randomCall(d, rnd, i);
        const r = c && run(d, [c]);
        if (r) d = r.doc;
      }
      // a call that changes nothing: one that ran already, asked again
      const cn = randomCall(d, rnd, 9);
      const N = cn && run(d, [cn]);
      if (!cn || !N) continue;
      const ca = randomCall(N.doc, rnd, 10);
      const A = ca && run(N.doc, [ca, cn]);
      if (!ca || !A) continue;
      const tA = touchedValues(N.doc, A.doc);
      if (tA.length === 0) continue;
      const cb = randomCall(A.doc, rnd, 11);
      const B = cb && run(A.doc, [cb]);
      if (!cb || !B) continue;
      const tB = touchedValues(A.doc, B.doc);
      if (tB.length === 0 || touchesOverlap(undoFootprint(tA, A.inverse), tB)) continue;
      checked++;
      const l = lost(B.doc, A.inverse, tB);
      if (l && l.length > 0) losses.push({ seed, batch: [ca, cn], other: cb, lost: l });
    }
    expect(checked).toBeGreaterThan(400);
    expect(losses).toEqual([]);
  }, 60_000);

  it(`${SEEDS} seeded batches that change something and change it back: their undo writes only what the batch changed (#78 P1)`, () => {
    const losses: unknown[] = [];
    let checked = 0;
    let spared = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const rnd = seeded(seed);
      let d = editingDoc() as ProjectDoc;
      for (let i = 0; i < 4; i++) {
        const c = randomCall(d, rnd, i);
        const r = c && run(d, [c]);
        if (r) d = r.doc;
      }
      // a change and its own undo inside one batch, with another change before, between or after
      const cg = randomCall(d, rnd, 9);
      const G = cg && run(d, [cg]);
      if (!cg || !G) continue;
      const where = Math.floor(rnd() * 3);
      const cx = randomCall(where === 0 ? d : G.doc, rnd, 10);
      if (!cx) continue;
      const order = (back: OperationCall[]) =>
        where === 0 ? [cx, cg, ...back] : where === 1 ? [cg, cx, ...back] : [cg, ...back, cx];
      const batch = order(G.inverse);
      // as main writes it: main's own undo of cg
      const MG = main?.applyBatch(d, [cg], testContext());
      const M =
        MG && !("problem" in MG) ? main?.applyBatch(d, order(MG.inverse), testContext()) : null;
      const A = run(d, batch);
      if (!A) continue;
      const tA = touchedValues(d, A.doc);
      if (tA.length === 0) continue;
      const back = run(A.doc, A.inverse);
      if (!back || firstDifference(back.doc, d) !== null)
        losses.push({ seed, batch, inexact: true });
      const cb = randomCall(A.doc, rnd, 11);
      const B = cb && run(A.doc, [cb]);
      if (!cb || !B) continue;
      const tB = touchedValues(A.doc, B.doc);
      if (tB.length === 0 || touchesOverlap(undoFootprint(tA, A.inverse), tB)) continue;
      checked++;
      const l = lost(B.doc, A.inverse, tB);
      if (l && l.length > 0) losses.push({ seed, batch, other: cb, lost: l });
      const was =
        !main || !M || "problem" in M || firstDifference(M.doc, A.doc) !== null
          ? []
          : main.clashesWith(main.undoFootprint(tA, M.inverse), tB)
            ? []
            : lost(B.doc, M.inverse, tB, main);
      if ((was?.length ?? 0) > 0 && l?.length === 0) spared++;
    }
    expect(checked).toBeGreaterThan(500);
    if (main) expect(spared).toBeGreaterThan(10);
    expect(losses).toEqual([]);
  }, 120_000);

  it("an agent's order changed and changed back is not undone over your later order (#78 P1)", () => {
    const d = editingDoc() as ProjectDoc;
    const ids = (l: unknown) => (l as { id: string }[]).map((x) => x.id).join(",");
    const tracks = (x: ProjectDoc) => ids(x.tracks);
    const mods = (x: ProjectDoc) => ids(clipOf(x, "c2")?.modifiers);
    const cases: [OperationCall[], OperationCall, (x: ProjectDoc) => string][] = [
      [
        [
          { type: "reorderTracks", payload: { order: ["a3", "t1", "t2"] } },
          { type: "reorderTracks", payload: { order: ["t1", "t2", "a3"] } },
          { type: "setTrackMeta", payload: { track: "t1", name: "Agent" } },
        ],
        { type: "reorderTracks", payload: { order: ["t2", "a3", "t1"] } },
        tracks,
      ],
      [
        [
          { type: "moveModifier", payload: { clip: "c2", modifier: "m1", index: 1 } },
          { type: "moveModifier", payload: { clip: "c2", modifier: "m1", index: 0 } },
          { type: "setClipMeta", payload: { clip: "c1", name: "Agent" } },
        ],
        { type: "moveModifier", payload: { clip: "c2", modifier: "m2", index: 0 } },
        mods,
      ],
    ];
    for (const [agent, yours, show] of cases) {
      const A = run(d, agent);
      const B = A && run(A.doc, [yours]);
      if (!A || !B) throw new Error("refused");
      const tB = touchedValues(A.doc, B.doc);
      expect(touchesOverlap(undoFootprint(touchedValues(d, A.doc), A.inverse), tB)).toBe(false);
      const u = run(B.doc, A.inverse);
      expect(u && show(u.doc)).toBe(show(B.doc));
    }
  });

  // A batch can remove and re-add an item with the same id. If it has to put the old one
  // back whole, the inverse itself must protect these values even when the batch didn't touch them.
  const track = { type: "removeTrack", payload: { track: "t1" } };
  const rename = { type: "setClipMeta", payload: { clip: "c2", name: "Yours" } };
  it.each<[OperationCall, OperationCall]>([
    [track, { type: "setTrackMeta", payload: { track: "t1", hidden: true } }],
    [track, rename],
    [{ type: "removeClip", payload: { clip: "c2" } }, rename],
    [
      { type: "removeModifier", payload: { clip: "c2", modifier: "m1" } },
      { type: "setModifierEnabled", payload: { clip: "c2", modifier: "m1", enabled: false } },
    ],
  ])("the inverse of %j protects a later %j", (remove, change) => {
    const d = editingDoc() as ProjectDoc;
    const removed = run(d, [remove]);
    const later = run(d, [change]);
    if (!removed || !later) throw new Error("refused");
    expect(clashesWith(undoFootprint([], removed.inverse), touchedValues(d, later.doc))).toBe(true);
  });

  it("undoing an added modifier after the other one was removed leaves an empty list", () => {
    const d = editingDoc() as ProjectDoc;
    const one = run(d, [{ type: "removeModifier", payload: { clip: "c2", modifier: "m2" } }]);
    const A =
      one &&
      run(one.doc, [
        { type: "addModifier", payload: { clip: "c2", modifier: { type: "Shadow" } } },
      ]);
    const B =
      A && run(A.doc, [{ type: "removeModifier", payload: { clip: "c2", modifier: "m1" } }]);
    if (!B || !A) throw new Error("refused");
    const u = run(B.doc, A.inverse);
    expect(u && clipOf(u.doc, "c2")?.modifiers).toEqual([]);
    // and the redo of a removal that left others
    const R = run(d, [{ type: "removeModifier", payload: { clip: "c2", modifier: "m2" } }]);
    const U = R && run(R.doc, R.inverse);
    const B2 =
      U && run(U.doc, [{ type: "removeModifier", payload: { clip: "c2", modifier: "m1" } }]);
    if (!B2 || !U) throw new Error("refused");
    const redo = run(B2.doc, U.inverse);
    expect(redo && clipOf(redo.doc, "c2")?.modifiers).toEqual([]);
  });

  it("a batch keeps no undo of a call that changed nothing (#78 P1)", () => {
    const d0 = editingDoc() as ProjectDoc;
    const trim = { type: "trimClip", payload: { clip: "c2", edge: "end", frame: 73 } };
    const T = run(d0, [trim]);
    if (!T) throw new Error("trimClip refused");
    const A = run(T.doc, [{ type: "setTrackMeta", payload: { track: "a3", name: "x" } }, trim]);
    expect(A?.inverse.map((c) => c.type)).not.toContain("trimClip");
    expect(A?.inverse).toHaveLength(1);
  });

  it("your added track's undo asks about the agent's clip put in it", () => {
    const d0 = editingDoc() as ProjectDoc;
    const A = run(d0, [{ type: "addTrack", payload: { track: { name: "Mine", kind: "visual" } } }]);
    if (!A) throw new Error("addTrack refused");
    const tid = (A.doc.tracks as { id: string }[]).at(-1)?.id as string;
    const B = run(A.doc, [
      {
        type: "addClip",
        payload: { track: tid, clip: { component: "Box", from: 7, duration: 15, props: {} } },
      },
    ]);
    if (!B) throw new Error("addClip refused");
    const tA = touchedValues(d0, A.doc);
    const tB = touchedValues(A.doc, B.doc);
    expect(touchesOverlap(undoFootprint(tA, A.inverse), tB)).toBe(true);
  });
});
