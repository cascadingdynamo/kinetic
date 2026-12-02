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

/** True when containers in `v` nest more than `max` deep; stops looking at `max + 1`. */
function tooDeep(v: unknown, max: number): boolean {
  if (typeof v !== "object" || v === null) return false;
  if (max === 0) return true;
  return Object.values(v).some((x) => tooDeep(x, max - 1));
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
  schema: z.object({
    id: z.string(),
    value: z.unknown().optional(),
  }) as z.ZodType<SetProjectPrefPayload>,

  validate(doc, { id, value }) {
    if (!isSettingId(id)) return `The pref id "${id}" is not <owner>.<section>.<name>`;
    if (doc.prefs !== undefined && !isObject(doc.prefs))
      return "prefs in project.json is not an object";
    if (value === undefined) return null;
    if (tooDeep(value, MAX_PREF_DEPTH))
      return `The value of ${id} is nested too deep (over ${MAX_PREF_DEPTH} levels)`;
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
