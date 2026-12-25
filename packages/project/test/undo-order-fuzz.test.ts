/**
 * Seeded fuzz of undoing two tracks' changes out of order (#78 P2): change A, then another
 * track's change B; undo A, then undo B, each run as the history runs it (asked when its reach
 * clashes with what was written since, `clashesWith`; else its calls follow a later whole-clip
 * move, `rebaseCalls`). When neither asks, the project must come back exactly as it was before A,
 * the order of tracks, clips and assets included: a removed item goes back next to its neighbours,
 * not at an index the other change made stale. Markers have no order (ADR 0021): theirs, and their
 * list's place in the file, may differ, but the undo of one never asks about another.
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
import { clipOf, randomCall, seeded } from "./random-edits.js";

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

type Edit = (d: ProjectDoc, rnd: () => number, n: number) => OperationCall[];

const single: Edit = (d, rnd, n) => {
  const c = randomCall(d, rnd, n);
  return c ? [c] : [];
};

/** Up to three edits made as one change, each fitting what the one before it made. */
const batchOf =
  (next: Edit): Edit =>
  (doc, rnd, n) => {
    const calls: OperationCall[] = [];
    let d = doc;
    const size = 1 + Math.floor(rnd() * 3);
    for (let i = 0; i < size; i++) {
      const c = next(d, rnd, n + i);
      const r = c.length > 0 && run(d, c, authorContext(`${n + i}`));
      if (!r) continue;
      calls.push(...c);
      d = r.doc;
    }
    return calls;
  };

/** Moves or removes one of clip c2's modifiers, track t1's clips or the tracks. */
const listEdit: Edit = (d, rnd) => {
  const pick = (n: number) => Math.floor(rnd() * n);
  const tracks = d.tracks as { id: string; clips: { id: string; from: number }[] }[];
  const clips = tracks.find((t) => t.id === "t1")?.clips ?? [];
  const mods = (clipOf(d, "c2")?.modifiers ?? []) as { id: string }[];
  const move = rnd() < 0.5;
  const kind = pick(3);
  if (kind === 0) {
    const m = mods[pick(mods.length)];
    const p = { clip: "c2", modifier: m?.id };
    if (!m) return [];
    return move
      ? [{ type: "moveModifier", payload: { ...p, index: pick(mods.length) } }]
      : [{ type: "removeModifier", payload: p }];
  }
  if (kind === 1) {
    const c = clips[pick(clips.length)];
    if (!c) return [];
    return move
      ? [{ type: "moveClip", payload: { clip: c.id, from: c.from, index: pick(clips.length) } }]
      : [{ type: "removeClip", payload: { clip: c.id } }];
  }
  const t = tracks[pick(tracks.length)];
  if (!t) return [];
  if (!move) return [{ type: "removeTrack", payload: { track: t.id } }];
  const order = tracks.flatMap((x) => (x === t ? [] : [x.id]));
  order.splice(pick(tracks.length), 0, t.id);
  return [{ type: "reorderTracks", payload: { order } }];
};

/** Ids no other author makes: a removed item's id is never given to a new one. */
function authorContext(author: string) {
  let n = 0;
  return { ...testContext(), newId: (prefix: string) => `${prefix}_${author}_${++n}` };
}

/** editingDoc with five modifiers on c2 and five clips on t1, so a list edit has neighbours. */
function longLists(): ProjectDoc {
  const r = run(
    editingDoc() as ProjectDoc,
    [0, 1, 2].flatMap((i) => [
      { type: "addModifier", payload: { clip: "c2", modifier: { type: "Shadow" } } },
      {
        type: "addClip",
        payload: {
          track: "t1",
          clip: { component: "Box", from: 200 + i * 30, duration: 10, props: {} },
        },
      },
    ]),
  );
  if (!r) throw new Error("adds refused");
  return r.doc;
}

/** `d` with its markers by id at the end: neither their order nor the list's place says anything. */
function unordered({ markers, ...d }: ProjectDoc): ProjectDoc {
  const list = (markers ?? []) as { id: string }[];
  return list.length > 0
    ? { ...d, markers: list.toSorted((a, b) => (a.id < b.id ? -1 : 1)) }
    : (d as ProjectDoc);
}

describe("two tracks' changes undone out of order", () => {
  it.each<[string, Edit, () => ProjectDoc]>([
    ["single edits", single, editingDoc],
    ["batches", batchOf(single), editingDoc],
    ["batches of moves and removals in one project's lists", batchOf(listEdit), longLists],
  ])(
    `${SEEDS} seeded pairs of %s: undo A, then B, gives back the project before A`,
    (_, edit, start) => {
      const wrong: unknown[] = [];
      let checked = 0;
      for (let seed = 1; seed <= SEEDS; seed++) {
        const rnd = seeded(seed);
        let d = start();
        for (let i = 0; i < 3; i++) {
          const c = randomCall(d, rnd, i);
          const r = c && run(d, [c]);
          if (r) d = r.doc;
        }
        const ca = edit(d, rnd, 10);
        const A = ca.length > 0 && run(d, ca);
        if (!A) continue;
        const cb = edit(A.doc, rnd, 20);
        const B = cb.length > 0 && run(A.doc, cb, authorContext("b"));
        if (!B) continue;
        const tA = touchedValues(d, A.doc);
        const tB = touchedValues(A.doc, B.doc);
        if (tA.length === 0 || tB.length === 0) continue;
        const uA = undoAfter(B.doc, tA, A.inverse, tB);
        if (!uA) continue;
        const uB = undoAfter(uA, tB, B.inverse, touchedValues(B.doc, uA));
        if (!uB) continue;
        checked++;
        const at = firstDifference(unordered(uB), unordered(d));
        if (at !== null) wrong.push({ seed, a: ca, b: cb, at });
      }
      expect(checked).toBeGreaterThan(1000);
      expect(wrong.slice(0, 5)).toEqual([]);
      // a few seconds each alone
    },
    300_000,
  );

  it(`${SEEDS} seeded pairs of marker changes: each undone and redone after the other's, without a question about another marker`, () => {
    const wrong: unknown[] = [];
    let checked = 0;
    /** The next marker edit of a random call, now and then a removal of all of them. */
    const markerEdit: Edit = (d, rnd, n) => {
      const all = (d.markers ?? []) as { id: string }[];
      if (rnd() < 0.15)
        return all.map((m) => ({ type: "removeMarker", payload: { marker: m.id } }));
      for (;;) {
        const c = randomCall(d, rnd, n);
        if (c?.type.endsWith("Marker") || c?.type === "setMarkerName") return [c];
      }
    };
    const about = (t: Touched[]) => t.map((x) => ("path" in x ? x.path[1] : undefined));
    for (let seed = 1; seed <= SEEDS; seed++) {
      const rnd = seeded(seed);
      const pick = (n: number) => Math.floor(rnd() * n);
      const members = Object.entries(editingDoc());
      const list = Array.from({ length: pick(5) }, (_, i) => ({ id: `mk_${i}s`, frame: i }));
      if (list.length > 0) members.splice(pick(members.length + 1), 0, ["markers", list]);
      const d = Object.fromEntries(members) as ProjectDoc;
      const edit = rnd() < 0.5 ? markerEdit : batchOf(markerEdit);
      const ca = edit(d, rnd, 10);
      const A = ca.length > 0 && run(d, ca, authorContext("a"));
      if (!A) continue;
      const tA = touchedValues(d, A.doc);
      const U = run(A.doc, A.inverse, noNewIds());
      if (!U || firstDifference(U.doc, d) !== null) wrong.push({ seed, a: ca, exact: false });
      if (!U || tA.length === 0) continue;
      /** B after `from`, then `calls` (A's undo or redo), then B's undo: back to `to`. */
      const between = (from: ProjectDoc, calls: OperationCall[], to: ProjectDoc) => {
        const cb = edit(from, rnd, 20);
        const B = cb.length > 0 && run(from, cb, authorContext("b"));
        const tB = B ? touchedValues(from, B.doc) : [];
        if (!B || tB.length === 0 || about(tA).some((id) => about(tB).includes(id))) return;
        checked++;
        const uA = undoAfter(B.doc, tA, calls, tB);
        const uB = uA && undoAfter(uA, tB, B.inverse, touchedValues(B.doc, uA));
        if (!uB || firstDifference(unordered(uB), unordered(to)) !== null)
          wrong.push({ seed, a: ca, b: cb, asked: !uB });
      };
      between(A.doc, A.inverse, d);
      between(d, U.inverse, A.doc);
    }
    expect(checked).toBeGreaterThan(1000);
    expect(wrong.slice(0, 5)).toEqual([]);
  }, 60_000);

  it.each<[string, OperationCall[], OperationCall]>([
    [
      "modifiers: one moved past a neighbour, which is then removed",
      [
        { type: "moveModifier", payload: { clip: "c2", modifier: "m1", index: 1 } },
        { type: "removeModifier", payload: { clip: "c2", modifier: "m2" } },
      ],
      { type: "removeModifier", payload: { clip: "c2", modifier: "m_1" } },
    ],
    [
      "clips: one moved past a neighbour, which is then removed",
      [
        { type: "moveClip", payload: { clip: "c1", from: 0, index: 1 } },
        { type: "removeClip", payload: { clip: "c2" } },
      ],
      { type: "removeClip", payload: { clip: "c_2" } },
    ],
    [
      "modifiers: two moves that leave one past the item removed later",
      [
        { type: "moveModifier", payload: { clip: "c2", modifier: "m1", index: 1 } },
        { type: "moveModifier", payload: { clip: "c2", modifier: "m2", index: 2 } },
      ],
      { type: "removeModifier", payload: { clip: "c2", modifier: "m_1" } },
    ],
    [
      "modifiers: one moved, the next one removed, then the first moved again",
      [
        { type: "moveModifier", payload: { clip: "c2", modifier: "m_5", index: 1 } },
        { type: "removeModifier", payload: { clip: "c2", modifier: "m_1" } },
        { type: "moveModifier", payload: { clip: "c2", modifier: "m_5", index: 2 } },
      ],
      { type: "removeModifier", payload: { clip: "c2", modifier: "m_5" } },
    ],
  ])("%s: the batch's undo asks once the next item is removed", (_, agent, yours) => {
    const d = longLists();
    const A = run(d, agent);
    const B = A && run(A.doc, [yours]);
    if (!A || !B) throw new Error("refused");
    const undone = run(A.doc, A.inverse, noNewIds());
    expect(undone && firstDifference(undone.doc, d)).toBeNull();
    const reach = undoFootprint(touchedValues(d, A.doc), A.inverse);
    expect(clashesWith(reach, touchedValues(A.doc, B.doc))).toBe(true);
  });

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
