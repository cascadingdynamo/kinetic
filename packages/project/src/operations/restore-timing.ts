import { z } from "zod";
import { changedValues, type Touched } from "../touched.js";
import { isObj, type Obj } from "./clips.js";
import { documentResultProblem } from "./rules.js";
import type { Operation, OperationCall, ProjectDoc } from "./types.js";

/** One value as it was: where it sits (as `touchedValues` names it) and its value; without
    `value` the member wasn't there, so it goes. */
export interface TimingValue {
  clip?: string;
  path: string[];
  value?: unknown;
}

export interface RestoreTimingPayload {
  values: TimingValue[];
}

/** Where `v` sits in `doc`, as keys and list indexes from the top (the last one may not be
    there yet); null when the object or list holding it is gone. A list with ids is entered by
    the id `v` names. */
export function locateAt(doc: ProjectDoc, v: TimingValue): (string | number)[] | null {
  let at: unknown = doc;
  const out: (string | number)[] = [];
  if (v.clip !== undefined) {
    const tracks = Array.isArray(doc.tracks) ? doc.tracks : [];
    for (const [ti, t] of tracks.entries()) {
      if (!isObj(t) || !Array.isArray(t.clips)) continue;
      const ci = t.clips.findIndex((c) => isObj(c) && c.id === v.clip);
      if (ci < 0) continue;
      out.push("tracks", ti, "clips", ci);
      at = t.clips[ci];
      break;
    }
    if (out.length === 0) return null;
  }
  for (const key of v.path) {
    if (Array.isArray(at)) {
      const j = at.findIndex((x) => isObj(x) && x.id === key);
      if (j < 0) return null;
      out.push(j);
      at = at[j];
    } else if (isObj(at)) {
      out.push(key);
      at = at[key];
    } else return null;
  }
  return out;
}

/** `doc` with the value at `path` (from `locate`) set to `v.value`, or taken out without one:
    each object and list on the way is copied, the rest is shared. */
export function withValue(
  doc: ProjectDoc,
  path: readonly (string | number)[],
  v: TimingValue,
): ProjectDoc {
  const root: Obj = { ...doc };
  let holder: Obj | unknown[] = root;
  for (const k of path.slice(0, -1)) {
    const child: unknown = (holder as Obj)[k as string];
    const copy: Obj | unknown[] = Array.isArray(child) ? [...child] : { ...(child as Obj) };
    (holder as Obj)[k as string] = copy;
    holder = copy;
  }
  const last = path[path.length - 1] as string | number;
  if (Object.hasOwn(v, "value")) (holder as Obj)[last as string] = v.value;
  else if (Array.isArray(holder)) holder.splice(last as number, 1);
  else delete holder[last as string];
  return root as ProjectDoc;
}

/** Read the member named by a change, resolving clip and nested item ids in this document. */
export function valueAt(doc: ProjectDoc, v: TimingValue): unknown {
  const at = locateAt(doc, v);
  if (at === null) return undefined;
  let x: unknown = doc;
  for (const k of at)
    x = (isObj(x) || Array.isArray(x)) && Object.hasOwn(x, k) ? (x as Obj)[k as string] : undefined;
  return x;
}

export const valueLabel = (v: TimingValue) =>
  [...(v.clip ? [`clip "${v.clip}"`] : []), ...v.path].join(".");

/**
 * Internal (the undo and redo of a frame rate change, #107): puts back each value the rescale
 * changed, one by one, and nothing else, so a later change to another value (a clip added on
 * another track, the background) stays. A value whose clip or holder is gone refuses it; the
 * history asks first when a later change touched any frame value (`undoReach`: a rate change
 * changes the meaning of all timing). The inverse
 * puts back what it replaced, value by value.
 */
export const restoreTiming: Operation<RestoreTimingPayload> = {
  type: "restoreTiming",
  internal: true,
  rescalesTiming: true,
  schema: z.object({
    values: z.array(
      z.object({
        clip: z.string().optional(),
        path: z.array(z.string()),
        value: z.unknown().optional(),
      }),
    ),
  }) as z.ZodType<RestoreTimingPayload>,

  validate(doc, p) {
    for (const v of p.values)
      if (locateAt(doc, v) === null) return `${valueLabel(v)} is no longer in project.json`;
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
    return restoreTimingCall(before, after);
  },
};

/** Whether a changed value can be put back on its own: a value inside a clip or under the top,
    not a whole clip, a clip's place or a key order. */
const onItsOwn = (t: Exclude<Touched, { file: string }>) =>
  t.path.length > 0 && !t.path.some((k) => k.startsWith("#"));

/** Each value that differs from `from` to `to`, as it is in `from` (absent: it goes); null when
    one can't be put back on its own (a whole clip, a place, an order). */
export function valuesBack(from: ProjectDoc, to: ProjectDoc): TimingValue[] | null {
  const changed = changedValues(from, to);
  if (!changed.every(onItsOwn)) return null;
  return changed.map((t): TimingValue => {
    const v: TimingValue = t.clip === undefined ? { path: t.path } : { clip: t.clip, path: t.path };
    const x = valueAt(from, v);
    return x === undefined ? v : { ...v, value: x };
  });
}

/**
 * The call that turns `to` back into `from`, value by value: each value that differs, as it is in
 * `from`. A rate change only changes values, so this is the norm; were anything else to differ
 * (a whole clip, an order), the whole document is put back instead (`replaceDocument`, whose
 * undo reach is the whole project, so the history asks before it).
 */
export function restoreTimingCall(from: ProjectDoc, to: ProjectDoc): OperationCall {
  const values = valuesBack(from, to);
  if (values === null) return { type: "replaceDocument", payload: { doc: from } };
  return { type: "restoreTiming", payload: { values } };
}
