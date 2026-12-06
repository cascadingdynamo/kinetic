import { z } from "zod";
import { isPlainJson } from "../plain-json.js";
import type { Operation, ProjectDoc } from "./types.js";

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

function prefsOf(doc: ProjectDoc): Prefs | undefined {
  return isObject(doc.prefs) ? doc.prefs : undefined;
}

/**
 * Sets one project pref (the `prefs` member of project.json), or removes it when `value` is left
 * out. Removing the last pref removes `prefs`. The inverse sets the old value, or removes the
 * pref if there was none.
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
      return `The pref id "${id}" is not <owner>.<section>.<name>, like "myext.view.zoom"`;
    if (doc.prefs !== undefined && !isObject(doc.prefs))
      return "prefs in project.json is not an object";
    if (value === undefined) return null;
    const shape = shapeProblem(value);
    if (shape === "cycle") return `The value of ${id} refers to itself`;
    if (shape === "deep")
      return `The value of ${id} is nested too deep (over ${MAX_PREF_DEPTH} levels)`;
    if (shape === "big") return `The value of ${id} is over ${MAX_PREF_BYTES / 1024} KiB`;
    if (!isPlainJson(value)) return `The value of ${id} is not plain JSON`;
    if (utf8Bytes(JSON.stringify(value)) > MAX_PREF_BYTES)
      return `The value of ${id} is over ${MAX_PREF_BYTES / 1024} KiB`;
    return null;
  },

  apply(doc, { id, value }) {
    const old = prefsOf(doc);
    // entries, not assignment: an own "__proto__" key stays data
    const entries = Object.entries(old ?? {});
    const at = entries.findIndex(([k]) => k === id);
    if (value === undefined) {
      if (at < 0) return { ...doc };
      entries.splice(at, 1);
    } else {
      const copy = JSON.parse(JSON.stringify(value)) as unknown;
      if (at < 0) entries.push([id, copy]);
      else entries[at] = [id, copy];
    }
    const next: ProjectDoc = { ...doc };
    if (entries.length === 0) delete next.prefs;
    else next.prefs = Object.fromEntries(entries);
    return next;
  },

  invert(before, { id }) {
    const old = prefsOf(before);
    return old && Object.hasOwn(old, id)
      ? { type: "setProjectPref", payload: { id, value: old[id] } }
      : { type: "setProjectPref", payload: { id } };
  },
};
