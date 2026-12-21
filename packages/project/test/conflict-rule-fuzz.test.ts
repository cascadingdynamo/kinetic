/**
 * The conflict rule stays fail-closed (#395, #404): after random edits by others, an agent write
 * of any value they changed is refused, and an agent's key either follows the clip's keys or is
 * refused; never written at a frame that followed nothing. And the property itself: a random agent
 * call, from its read or naming what it never read, that isn't refused changes no value others
 * changed or made since, but a member it adds to a container they made (#404) and a key frame of
 * a clip whose move it followed.
 *
 * `KINETIC_FUZZ_SEEDS=<n>` runs n times as many seeds.
 */
import { env } from "node:process";
import { describe, expect, it } from "vitest";
import { valueAt } from "../src/conflicts.js";
import {
  applyBatch,
  changedBetween,
  changedSince,
  conflictRefusal,
  followMoves,
  type OperationCall,
  type ProjectDoc,
  shiftsOf,
  type Touched,
  touchedValues,
  withFrameRate,
} from "../src/index.js";
import { isKeyFrameLeaf, isShiftMarker, touchesOverlap } from "../src/touched.js";
import { editingDoc } from "./fixtures.js";
import { testContext } from "./operation-kit.js";
import { clipOf, randomCall, seeded } from "./random-edits.js";

const SEEDS = 1500 * Number(env.KINETIC_FUZZ_SEEDS ?? 1);

type Obj = Record<string, unknown>;

/** Every key's frame of a clip by id. */
function keys(clip: Obj): Map<string, number> {
  const out = new Map<string, number>();
  const visit = (v: unknown) => {
    if (typeof v !== "object" || v === null) return;
    const ks = (v as Obj).keyframes;
    if (Array.isArray(ks))
      for (const k of ks as Obj[])
        if (typeof k.id === "string" && typeof k.frame === "number") out.set(k.id, k.frame);
  };
  for (const v of Object.values((clip.props as Obj | undefined) ?? {})) visit(v);
  for (const v of Object.values((clip.transform as Obj | undefined) ?? {})) visit(v);
  for (const m of (clip.modifiers as Obj[] | undefined) ?? [])
    for (const v of Object.values((m.props as Obj | undefined) ?? {})) visit(v);
  return out;
}

/** How far all the clip's keys on both sides moved: undefined with none, null when apart. */
function keysMoved(a: Obj, b: Obj): number | null | undefined {
  const kb = keys(b);
  let by: number | undefined;
  for (const [id, f] of keys(a)) {
    const g = kb.get(id);
    if (g === undefined) continue;
    if (by !== undefined && g - f !== by) return null;
    by = g - f;
  }
  return by;
}

const start = (c: Obj) => Number(c.from) - Number(c.offset ?? 0);

describe("the conflict rule after random edits by others", () => {
  it("refuses every changed value, and a key follows the clip's keys or is refused", () => {
    let checked = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const rnd = seeded(seed);
      const base = editingDoc();
      let now: ProjectDoc = base;
      for (let i = 0, n = 1 + Math.floor(rnd() * 4); i < n; i++) {
        const call = randomCall(now, rnd, i);
        const r = call && applyBatch(now, [call], testContext());
        if (r && !("problem" in r)) now = r.doc;
      }
      const changed = changedSince(base, now);
      const moved = shiftsOf(changed);
      for (const t of touchedValues(base, now, Number.POSITIVE_INFINITY)) {
        if ("file" in t || isShiftMarker(t)) continue;
        // a key's frame a followed move made passes, by design
        if (t.clip !== undefined && moved.has(t.clip) && isKeyFrameLeaf(t.path)) continue;
        expect(
          conflictRefusal(changed, [t], now),
          `seed ${seed}: ${JSON.stringify(t)}`,
        ).not.toBeNull();
        checked++;
      }
      // a frame rate change refuses every write with a frame (`withFrameRate`), tested apart
      if (changed.some((t) => !("file" in t) && t.path.join(".") === "settings.fps")) continue;
      for (const id of ["c1", "c2", "c3"]) {
        const a = clipOf(base, id);
        const b = clipOf(now, id);
        if (!a || !b) continue;
        const call: OperationCall = {
          type: "setKeyframe",
          payload: { clip: id, path: ["props", "x"], frame: 40, value: 1 },
        };
        const f = followMoves([call], changed);
        if (f === null) continue;
        const d = Number((f.calls[0]?.payload as Obj | undefined)?.frame) - 40;
        const k = keysMoved(a, b);
        const want = typeof k === "number" ? k : k === null ? 0 : start(b) - start(a);
        if (k === null) expect(Number(b.from) - Number(a.from), `seed ${seed} ${id}`).toBe(0);
        expect(d, `seed ${seed} ${id}`).toBe(want);
      }
    }
    expect(checked).toBeGreaterThan(SEEDS);
  });
});

/** A change of one key the document has, by id: its frame or value, or taking it out. */
function keyCall(doc: ProjectDoc, rnd: () => number): OperationCall | null {
  const found: { clip: string; path: string[]; key: string; frame: number; value: unknown }[] = [];
  for (const id of ["c1", "c2", "c3"]) {
    const c = clipOf(doc, id);
    for (const [where, members] of [
      ["props", c?.props],
      ["transform", c?.transform],
    ] as const)
      for (const [name, v] of Object.entries((members as Obj | undefined) ?? {}))
        for (const k of ((v as Obj | null)?.keyframes as Obj[] | undefined) ?? [])
          found.push({
            clip: id,
            path: [where, name],
            key: String(k.id),
            frame: Number(k.frame),
            value: k.value,
          });
  }
  const k = found[Math.floor(rnd() * found.length)];
  if (!k) return null;
  const { clip, path, key } = k;
  const r = rnd();
  if (r < 0.2) return { type: "removeKeyframe", payload: { clip, path, key } };
  if (r > 0.85) {
    const frame = k.frame + 1 + Math.floor(rnd() * 15);
    return { type: "setKeyframe", payload: { clip, path, frame, value: Math.floor(rnd() * 99) } };
  }
  const frame = r < 0.6 ? k.frame + Math.floor(rnd() * 21) - 10 : k.frame;
  const value = rnd() < 0.5 ? k.value : Math.floor(rnd() * 99);
  return { type: "setKeyframe", payload: { clip, path, key, frame, value } };
}

/** Others' edits from `base`: one to four random calls, some of them key changes. */
function othersEdit(base: ProjectDoc, rnd: () => number): ProjectDoc {
  let now = base;
  for (let i = 0, n = 1 + Math.floor(rnd() * 4); i < n; i++) {
    const call = rnd() < 0.3 ? keyCall(now, rnd) : randomCall(now, rnd, i);
    const r = call && applyBatch(now, [call], testContext());
    if (r && !("problem" in r)) now = r.doc;
  }
  return now;
}

describe("an agent write after random edits by others (the safety property)", () => {
  it("never changes a value others changed or made since the read without a refusal", () => {
    let written = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const rnd = seeded(seed);
      const base = editingDoc();
      const now = othersEdit(base, rnd);
      const changed = changedSince(base, now);
      // both callers' lists: kinetic apply's and the MCP server's
      const between = changedBetween(base, now);
      // the agent decides from its read, or names what it never read (an id it guessed): either way
      // the rule alone must stop it
      const from = rnd() < 0.7 ? base : now;
      const call = rnd() < 0.4 ? keyCall(from, rnd) : randomCall(from, rnd, 9);
      if (!call) continue;
      const refusedBy = (list: Touched[]): { refused: boolean; doc?: ProjectDoc } => {
        const f = followMoves([call], list);
        if (f === null) return { refused: true };
        const r = applyBatch(now, f.calls, testContext());
        if ("problem" in r) return { refused: true };
        const planned = withFrameRate(
          touchedValues(now, r.doc, Number.POSITIVE_INFINITY),
          [now, r.doc],
          testContext(),
        );
        return conflictRefusal(list, planned, now)
          ? { refused: true }
          : { refused: false, doc: r.doc };
      };
      const out = refusedBy(changed);
      if (between)
        expect(refusedBy(between).refused, `seed ${seed}: callers differ`).toBe(out.refused);
      if (out.refused || !out.doc) continue;
      written++;
      const moved = shiftsOf(changed);
      const theirs = touchedValues(base, now, Number.POSITIVE_INFINITY).filter(
        (t): t is { clip?: string; path: string[] } => !("file" in t) && !isShiftMarker(t),
      );
      const ours = touchedValues(now, out.doc, Number.POSITIVE_INFINITY).filter(
        (t): t is { clip?: string; path: string[] } => !("file" in t) && !isShiftMarker(t),
      );
      for (const c of theirs) {
        // a key's frame a followed move made: the agent's frames followed it, by design
        if (c.clip !== undefined && moved.has(c.clip) && isKeyFrameLeaf(c.path)) continue;
        for (const o of ours) {
          if (!touchesOverlap([c], [o])) continue;
          // a member added to a container others made (#404)
          const added =
            o.path.length > c.path.length &&
            valueAt(base, c) === undefined &&
            valueAt(now, o) === undefined;
          expect(
            added,
            `seed ${seed}: ${JSON.stringify(call)} wrote ${JSON.stringify(o)} over ${JSON.stringify(c)}`,
          ).toBe(true);
        }
      }
    }
    expect(written).toBeGreaterThan(SEEDS / 10);
  });
});
