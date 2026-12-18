import { quoted, type Sentence, say } from "@kinetic/engine";
import { z } from "zod";
import { isPlainJson } from "../plain-json.js";
import { sameDocument } from "./self-check.js";
import type { Operation, OperationCall, ProjectDoc } from "./types.js";
import { copyOf } from "./values.js";

/**
 * `<owner>.<section>.<name>`. The settings registry (`apps/desktop/src/shared/settings/define.ts`)
 * has the same rule; a desktop unit test keeps the two copies equal.
 */
const SETTING_ID = /^[a-z][a-z0-9-]*(\.[a-zA-Z0-9-]+){2,}$/;

/** Whether `id` has the shape of a setting id (`<owner>.<section>.<name>`). */
export function isSettingId(id: string): boolean {
  return SETTING_ID.test(id);
}

/** A pref's value, as JSON in UTF-8, is at most this many bytes. */
export const MAX_PREF_BYTES = 64 * 1024;
/** Arrays and objects inside a pref's value nest at most this deep. */
export const MAX_PREF_DEPTH = 100;

export interface SetProjectPrefPayload {
  id: string;
  /** Left out: the pref is removed. */
  value?: unknown;
}

type Prefs = Record<string, unknown>;

const isObject = (v: unknown): v is Prefs =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** UTF-8 length of a string, without TextEncoder (not in every runtime this package targets). */
function utf8Bytes(s: string): number {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

/**
 * One bounded walk before the other checks: a value that refers to itself, nests deeper than
 * `MAX_PREF_DEPTH`, or has more than `MAX_PREF_BYTES` nodes (each costs at least one byte of
 * JSON, and a shared object is counted each time it would be written) is refused here. So the
 * later checks, and `JSON.stringify`, never see a cycle or walk a huge shared structure.
 */
function shapeProblem(v: unknown): "cycle" | "deep" | "big" | null {
  let nodes = 0;
  const path = new Set<object>();
  const walk = (x: unknown, depth: number): "cycle" | "deep" | "big" | null => {
    if (++nodes > MAX_PREF_BYTES) return "big";
    if (typeof x !== "object" || x === null) return null;
    if (path.has(x)) return "cycle";
    if (depth >= MAX_PREF_DEPTH) return "deep";
    path.add(x);
    for (const c of Object.values(x)) {
      const p = walk(c, depth + 1);
      if (p) return p;
    }
    path.delete(x);
    return null;
  };
  return walk(v, 0);
}

/** Why setProjectPref won't write `value` for pref `id`, or null (none: a removal). */
function valueProblem(id: string, value: unknown): Sentence | null {
  if (value === undefined) return null;
  const shape = shapeProblem(value);
  if (shape === "cycle") return say`The value of ${quoted(id)} refers to itself`;
  if (shape === "deep")
    return say`The value of ${quoted(id)} is nested too deep (over ${MAX_PREF_DEPTH} levels)`;
  if (shape === "big") return say`The value of ${quoted(id)} is over ${MAX_PREF_BYTES / 1024} KiB`;
  if (!isPlainJson(value)) return say`The value of ${quoted(id)} is not plain JSON`;
  if (utf8Bytes(JSON.stringify(value)) > MAX_PREF_BYTES)
    return say`The value of ${quoted(id)} is over ${MAX_PREF_BYTES / 1024} KiB`;
  return null;
}

export function prefsOf(doc: ProjectDoc): Prefs | undefined {
  return isObject(doc.prefs) ? doc.prefs : undefined;
}

/** setProjectPref's change: `id` set to `value` (in place, else last), or removed when `value`
    is left out; removing the last pref removes `prefs`. */
function applyPref(doc: ProjectDoc, id: string, value: unknown): ProjectDoc {
  const old = prefsOf(doc);
  // entries, not assignment: an own "__proto__" key stays data
  const entries = Object.entries(old ?? {});
  const at = entries.findIndex(([k]) => k === id);
  if (value === undefined) {
    if (at < 0) return { ...doc };
    entries.splice(at, 1);
  } else {
    const copy = copyOf(value);
    if (at < 0) entries.push([id, copy]);
    else entries[at] = [id, copy];
  }
  const next: ProjectDoc = { ...doc };
  if (entries.length === 0) delete next.prefs;
  else next.prefs = Object.fromEntries(entries);
  return next;
}

/**
 * The call that takes `after` back to `before` for pref `id` exactly (#261): a setProjectPref of
 * the old value (or its removal) when that gives `before` back and its rules take the value,
 * else the internal restorePref, which also puts a removed pref back at its place, `prefs` back
 * at its place among the document's members, keeps a hand-written empty `prefs`, and puts back a
 * value over setProjectPref's limits.
 */
export function prefUndo(before: ProjectDoc, after: ProjectDoc, id: string): OperationCall {
  const old = prefsOf(before);
  const had = old !== undefined && Object.hasOwn(old, id);
  const simple = had ? { id, value: old[id] } : { id };
  // a setProjectPref when it gives `before` back and its own rules take the old value; a value
  // over its limits (deeper than 100 levels, over 64 KiB) the file held goes back by restorePref,
  // which doesn't hold it to them, so the undo also runs where main has no kept bytes (#261)
  if (
    valueProblem(id, simple.value) === null &&
    sameDocument(applyPref(after, id, simple.value), before)
  )
    return { type: "setProjectPref", payload: simple };
  const payload: Record<string, unknown> = { ...simple };
  if (had) payload.index = Object.keys(old).indexOf(id);
  if (old !== undefined) {
    payload.keep = true;
    payload.at = Object.keys(before).indexOf("prefs");
  }
  return { type: "restorePref", payload };
}

/**
 * The pref a setProjectPref or restorePref call writes: its id, and its value when it sets one
 * (no `value` member: it removes the pref); null for any other call or a payload without an id.
 * One place for main's and the page's checks of pref calls.
 */
export function prefCallOf(call: OperationCall): { id: string; value?: unknown } | null {
  if (call.type !== "setProjectPref" && call.type !== "restorePref") return null;
  const p = call.payload as { id?: unknown; value?: unknown } | null;
  if (typeof p?.id !== "string") return null;
  return p.value === undefined ? { id: p.id } : { id: p.id, value: p.value };
}

/**
 * Sets one project pref (the `prefs` member of project.json), or removes it when `value` is left
 * out. Removing the last pref removes `prefs`. The inverse (`prefUndo`) gives the document back
 * exactly: the old value set again, or the pref removed if there was none, or restorePref.
 */
export const setProjectPref: Operation<SetProjectPrefPayload> = {
  type: "setProjectPref",
  about: {
    summary:
      "Sets one project setting kept in project.json's prefs (an extension's or a Kinetic project setting), or removes it. Undo puts the old value back.",
    whenToUse:
      "To store a project-level option of Kinetic's or an extension's. For the project's size, frame rate, length or background use updateSettings.",
    verify: { kind: "none", why: "A pref draws nothing: nothing to render." },
    fields: {
      id: "The setting id, <owner>.<section>.<name> (like myplugin.view.zoom).",
      value: "Its new value, plain JSON. Left out: the setting is removed.",
    },
    example: { id: "myplugin.view.zoom", value: 2 },
    refusals: [
      { when: "the id is not <owner>.<section>.<name>", payload: { id: "zoom", value: 2 } },
    ],
  },
  schema: z.object({
    id: z.string(),
    value: z.unknown().optional(),
  }) as z.ZodType<SetProjectPrefPayload>,

  validate(doc, { id, value }) {
    if (!isSettingId(id))
      return say`The pref id ${quoted(id)} is not <owner>.<section>.<name>, like "myext.view.zoom"`;
    if (doc.prefs !== undefined && !isObject(doc.prefs))
      return say`prefs in project.json is not an object`;
    return valueProblem(id, value);
  },

  apply(doc, { id, value }) {
    return applyPref(doc, id, value);
  },

  invert(before, { id }, after) {
    return prefUndo(before, after, id);
  },
};
