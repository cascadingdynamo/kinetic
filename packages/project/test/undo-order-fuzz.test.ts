/**
 * Seeded fuzz of undoing two tracks' changes out of order (#78 P2): change A, then another
 * track's change B; undo A, then undo B, each run as the history runs it (asked when its reach
 * clashes with what was written since, `clashesWith`; else its calls follow a later whole-clip
 * move, `rebaseCalls`). When neither asks, the project must come back exactly as it was before A,
 * the order of tracks, clips and assets included: a removed item goes back next to its neighbours,
 * not at an index the other change made stale.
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
  undoFootprint,
} from "../src/index.js";
import { firstDifference } from "../src/operations/self-check.js";
import { editingDoc } from "./fixtures.js";
import { noNewIds, testContext } from "./operation-kit.js";
import { randomCall, seeded } from "./random-edits.js";

const SEEDS = 4000 * Number(env.KINETIC_FUZZ_SEEDS ?? 1);

const run = (d: ProjectDoc, calls: OperationCall[], ctx = testContext()) => {
  const r = applyBatch(d, calls, ctx);
  return "problem" in r ? null : r;
};

/** The entry's undo as the history runs it after `later`, or null when the history asks. */
function undoAfter(
  doc: ProjectDoc,
  touched: Touched[],
  inverse: OperationCall[],
  later: Touched[],
): ProjectDoc | null {
  if (clashesWith(undoFootprint(touched, inverse), later)) return null;
  const calls = rebaseCalls(inverse, shiftsOf(later));
  return calls && (run(doc, calls, noNewIds())?.doc ?? null);
}

describe("two tracks' changes undone out of order", () => {
  it(`${SEEDS} seeded pairs: undo A, then B, gives back the project before A`, () => {
    const wrong: unknown[] = [];
    let checked = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const rnd = seeded(seed);
      let d = editingDoc() as ProjectDoc;
      for (let i = 0; i < 3; i++) {
        const c = randomCall(d, rnd, i);
        const r = c && run(d, [c]);
        if (r) d = r.doc;
      }
      const ca = randomCall(d, rnd, 10);
      const A = ca && run(d, [ca]);
      if (!ca || !A) continue;
      const cb = randomCall(A.doc, rnd, 11);
      const B = cb && run(A.doc, [cb]);
      if (!cb || !B) continue;
      const tA = touchedValues(d, A.doc);
      const tB = touchedValues(A.doc, B.doc);
      if (tA.length === 0 || tB.length === 0) continue;
      const uA = undoAfter(B.doc, tA, A.inverse, tB);
      if (!uA) continue;
      const uB = undoAfter(uA, tB, B.inverse, touchedValues(B.doc, uA));
      if (!uB) continue;
      checked++;
      const at = firstDifference(uB, d);
      if (at !== null) wrong.push({ seed, a: ca, b: cb, at });
    }
    expect(checked).toBeGreaterThan(1000);
    expect(wrong.slice(0, 5)).toEqual([]);
    // about 2 s alone
  }, 120_000);

  it("three tracks: yours and the agent's removals undone in the other order (#78 P2)", () => {
    const d0 = editingDoc() as ProjectDoc;
    const ids = (d: ProjectDoc) => (d.tracks as { id: string }[]).map((t) => t.id);
    const [first, , last] = ids(d0);
    const A = run(d0, [{ type: "removeTrack", payload: { track: first } }]);
    if (!A) throw new Error("removeTrack refused");
    const B = run(A.doc, [{ type: "removeTrack", payload: { track: last } }]);
    if (!B) throw new Error("removeTrack refused");
    const uA = run(B.doc, A.inverse, noNewIds());
    const uB = uA && run(uA.doc, B.inverse, noNewIds());
    expect(uB && ids(uB.doc)).toEqual(ids(d0));
  });
});
