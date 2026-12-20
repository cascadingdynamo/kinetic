/**
 * The conflict rule stays fail-closed (#395, #404): after random edits by others, an agent write
 * of any value they changed is refused, and an agent's key either follows the clip's keys or is
 * refused; never written at a frame that followed nothing.
 *
 * `KINETIC_FUZZ_SEEDS=<n>` runs n times as many seeds.
 */
import { env } from "node:process";
import { describe, expect, it } from "vitest";
import {
  applyBatch,
  changedSince,
  conflictRefusal,
  followMoves,
  type OperationCall,
  type ProjectDoc,
  shiftsOf,
  touchedValues,
} from "../src/index.js";
import { isKeyFrameLeaf, isShiftMarker } from "../src/touched.js";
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
