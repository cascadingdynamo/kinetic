import { setMemberAt } from "../json-edit.js";
import { getOperation } from "./registry.js";
import type { OperationCall, ProjectDoc } from "./types.js";

export { getOperation, registerOperation } from "./registry.js";
export {
  isSettingId,
  MAX_PREF_BYTES,
  MAX_PREF_DEPTH,
  type SetProjectPrefPayload,
  setProjectPref,
} from "./set-project-pref.js";
export type { Operation, OperationCall, ProjectDoc } from "./types.js";

/**
 * Runs one operation on a parsed document: checks the payload's shape, then `validate`, then
 * `apply`. Returns the new document and the call that undoes it, or the reason it was refused.
 * The document given is never changed.
 */
export function applyOperation(
  doc: ProjectDoc,
  call: OperationCall,
): { doc: ProjectDoc; inverse: OperationCall } | { problem: string } {
  try {
    const op = getOperation(call.type);
    if (!op) return { problem: `Unknown operation "${call.type}"` };
    const parsed = op.schema.safeParse(call.payload);
    if (!parsed.success)
      return {
        problem: `Bad ${call.type} payload: ${parsed.error.issues[0]?.message ?? "wrong shape"}`,
      };
    const payload = parsed.data;
    const reason = op.validate(doc, payload);
    if (reason !== null) return { problem: reason };
    return { doc: op.apply(doc, payload), inverse: op.invert(doc, payload) };
  } catch (e) {
    return { problem: `${call.type} failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Deep equality of parsed JSON values; key order doesn't count. */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  const ob = b as Record<string, unknown>;
  return ka.every(
    (k) => Object.hasOwn(ob, k) && sameJson((a as Record<string, unknown>)[k], ob[k]),
  );
}

/**
 * The smallest set of member edits that turns `a` into `b`: where both are objects, only the keys
 * that differ, all the way down; anything else is replaced whole.
 */
function diff(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
  path: string[],
  out: { path: string[]; value: unknown }[],
): void {
  for (const k of Object.keys(a)) {
    if (!Object.hasOwn(b, k)) out.push({ path: [...path, k], value: undefined });
  }
  for (const k of Object.keys(b)) {
    const had = Object.hasOwn(a, k);
    const x = a[k];
    const y = b[k];
    if (had && sameJson(x, y)) continue;
    if (had && isObject(x) && isObject(y)) diff(x, y, [...path, k], out);
    else out.push({ path: [...path, k], value: y });
  }
}

/**
 * Runs one operation on the text of project.json and writes back only what changed: each member
 * whose value changed (down to the one key inside `prefs`) is rewritten through the minimal JSON
 * edit, every other byte stays as the user wrote it. Refuses text that is not a JSON object or
 * that has a key twice where the edit goes. The result is checked: it must parse to exactly the
 * operation's document, or nothing is returned but the reason.
 */
export function applyOperationToText(
  text: string,
  call: OperationCall,
): { text: string; inverse: OperationCall } | { problem: string } {
  const src = text.startsWith("﻿") ? text.slice(1) : text;
  let doc: unknown;
  try {
    doc = JSON.parse(src);
  } catch {
    return { problem: "project.json is not valid JSON" };
  }
  if (!isObject(doc)) return { problem: "project.json is not a JSON object" };
  const r = applyOperation(doc, call);
  if ("problem" in r) return r;

  const edits: { path: string[]; value: unknown }[] = [];
  try {
    diff(doc, r.doc, [], edits);
  } catch {
    return { problem: "The change is nested too deep to write" };
  }
  let out = text;
  for (const e of edits) {
    const step = setMemberAt(out, e.path, e.value);
    if ("problem" in step) return step;
    out = step.text;
  }
  try {
    if (!sameJson(JSON.parse(out.startsWith("﻿") ? out.slice(1) : out), r.doc))
      return { problem: "The edit didn't give the expected file; nothing was written" };
  } catch {
    return { problem: "The edit didn't give valid JSON; nothing was written" };
  }
  return { text: out, inverse: r.inverse };
}
