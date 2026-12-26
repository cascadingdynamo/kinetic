import { say } from "@kinetic/engine";
import { z } from "zod";
import { isObj, type Obj } from "./clips.js";
import { createOperationContext } from "./context.js";
import {
  locateAt,
  restoreTimingCall,
  type TimingValue,
  valueLabel,
  valuesBack,
  withValue,
} from "./restore-timing.js";
import { documentResultProblem } from "./rules.js";
import type { Operation, OperationCall, ProjectDoc } from "./types.js";

export interface RestoreValuesPayload {
  values: TimingValue[];
}

const fpsOf = (doc: ProjectDoc): unknown => (isObj(doc.settings) ? doc.settings.fps : undefined);

/**
 * The undo of a change worked out from the documents before and after it (an agent's save from
 * another process, `kinetic apply`; #282): each value it changed put back on its own
 * (`restoreValues`), so a later change to another value stays and the history can follow a later
 * whole-clip move. A frame rate change keeps its own put-back (`restoreTiming`: a rate change
 * changes the meaning of every frame); a change no value-by-value put-back can express (a whole
 * clip added or removed, a clip's track, an order) puts the whole document back
 * (`replaceDocument`, which asks before any later change).
 */
export function valueUndoCall(from: ProjectDoc, to: ProjectDoc): OperationCall {
  if (fpsOf(from) !== fpsOf(to)) return restoreTimingCall(from, to);
  const whole: OperationCall = { type: "replaceDocument", payload: { doc: from } };
  const values = valuesBack(from, to);
  if (values === null) return whole;
  const payload: RestoreValuesPayload = { values: withLists(values, from, to) };
  // only when it gives back exactly `from`, key order included (a member put back lands last)
  if (restoreValues.validate(to, payload, NO_CONTEXT) !== null) return whole;
  const back = restoreValues.apply(to, payload, NO_CONTEXT);
  return JSON.stringify(back) === JSON.stringify(from) ? { type: "restoreValues", payload } : whole;
}

/** The ids of the items it names never reach `apply`: it makes none. */
const NO_CONTEXT = createOperationContext(null);

const under = (a: TimingValue, b: TimingValue): boolean =>
  a.clip === b.clip && a.path.length > b.path.length && b.path.every((k, i) => a.path[i] === k);

/**
 * `values`, with an item added to or taken out of a list with ids (a key, a modifier, an asset)
 * put back as its whole list: a put-back finds a value by its id, so an item that isn't there
 * can't be put back at its place on its own. Values inside a list put back whole go.
 */
function withLists(values: TimingValue[], from: ProjectDoc, to: ProjectDoc): TimingValue[] {
  const out: TimingValue[] = [];
  for (const v of values) {
    let path = v.path;
    const at = (p: string[]) => {
      const x: TimingValue = v.clip === undefined ? { path: p } : { clip: v.clip, path: p };
      return locateAt(from, x) !== null && locateAt(to, x) !== null;
    };
    while (path.length > 1 && !at(path)) path = path.slice(0, -1);
    if (path === v.path) out.push(v);
    else {
      const w: TimingValue = v.clip === undefined ? { path } : { clip: v.clip, path };
      out.push({ ...w, value: valueAt(from, w) });
    }
  }
  const kept = out.filter((v) => !out.some((o) => under(v, o)));
  const seen = new Set<string>();
  return kept.filter((v) => {
    const k = JSON.stringify([v.clip, v.path]);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function valueAt(doc: ProjectDoc, v: TimingValue): unknown {
  const at = locateAt(doc, v);
  let x: unknown = doc;
  for (const k of at ?? []) x = isObj(x) || Array.isArray(x) ? (x as Obj)[k as string] : undefined;
  return x;
}

/**
 * Internal (the undo of a change worked out from two documents, `valueUndoCall`): puts back each
 * value as it was, at its path, one by one, and nothing else. A value whose clip or holder is
 * gone refuses it. The inverse puts back what it replaced, the same way.
 */
export const restoreValues: Operation<RestoreValuesPayload> = {
  type: "restoreValues",
  internal: true,
  putsBackAssets: true,
  schema: z.object({
    values: z.array(
      z.object({
        clip: z.string().optional(),
        path: z.array(z.string()).min(1),
        value: z.unknown().optional(),
      }),
    ),
  }) as z.ZodType<RestoreValuesPayload>,

  validate(doc, p) {
    for (const v of p.values) {
      if (v.path.some((k) => k.startsWith("#"))) return say`${valueLabel(v)} is not a value`;
      if (locateAt(doc, v) === null) return say`${valueLabel(v)} is no longer in project.json`;
    }
    return null;
  },

  apply(doc, p) {
    let out: ProjectDoc = doc;
    for (const v of p.values) {
      const at = locateAt(out, v);
      if (at === null) throw new Error(`${valueLabel(v)} is no longer in project.json`);
      out = withValue(out, at, v);
    }
    return out;
  },

  check(before, _p, after, ctx) {
    return documentResultProblem(before, after, ctx);
  },

  invert(before, _p, after) {
    return valueUndoCall(before, after);
  },
};
