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
  type OperationCall,
  type ProjectDoc,
  type Touched,
  touchedValues,
  touchesOverlap,
  undoFootprint,
} from "../src/index.js";
import { editingDoc } from "./fixtures.js";
import { testContext } from "./operation-kit.js";
import { randomCall, seeded } from "./random-edits.js";

const SEEDS = 4000 * Number(env.KINETIC_FUZZ_SEEDS ?? 1);

const run = (d: ProjectDoc, calls: OperationCall[]) => {
  const r = applyBatch(d, calls, testContext());
  return "problem" in r ? null : r;
};

type Obj = Record<string, unknown>;

/** The value at `path` in `v`, a list with ids stepped by id as `Touched` names them. */
const at = (v: unknown, path: readonly string[]): unknown =>
  path.reduce<unknown>((x, k) => {
    if (Array.isArray(x)) return x.find((i) => (i as Obj | null)?.id === k);
    return x && typeof x === "object" ? (x as Obj)[k] : undefined;
  }, v);

/** Clip `id` of `doc`, on whichever track it sits. */
const clipOf = (doc: ProjectDoc, id: string): Obj | undefined => {
  for (const tr of (doc as { tracks?: { clips?: Obj[] }[] }).tracks ?? []) {
    const c = tr.clips?.find((x) => x.id === id);
    if (c) return c;
  }
  return undefined;
};

/** A keyframe's frame moved by a clip move (`moveClip` shifts them all with the clip), by exactly
    the clip's own delta: anything else would be a loss the move hid. */
const ridesClip = (
  calls: readonly OperationCall[],
  t: Touched,
  before: ProjectDoc,
  after: ProjectDoc,
): boolean => {
  if ("file" in t || t.path.at(-1) !== "frame" || t.path.at(-3) !== "keyframes" || !t.clip)
    return false;
  const clip = t.clip;
  if (!calls.some((c) => c.type === "moveClip" && (c.payload as { clip?: string }).clip === clip))
    return false;
  const c0 = clipOf(before, clip);
  const c1 = clipOf(after, clip);
  const k0 = at(c0, t.path);
  const k1 = at(c1, t.path);
  return (
    typeof c0?.from === "number" &&
    typeof c1?.from === "number" &&
    typeof k0 === "number" &&
    typeof k1 === "number" &&
    k1 - k0 === c1.from - c0.from
  );
};

/** What running `calls` on `doc` wrote over the other track's `theirs`, keyframes riding aside. */
function lost(doc: ProjectDoc, calls: OperationCall[], theirs: Touched[]): Touched[] | null {
  const r = run(doc, calls);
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
    expect(checked).toBeGreaterThan(500);
    expect(losses).toEqual([]);
  }, 60_000);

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
