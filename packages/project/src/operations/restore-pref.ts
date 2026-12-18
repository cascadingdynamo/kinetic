import { quoted, say } from "@kinetic/engine";
import { z } from "zod";
import { isWritableJson } from "../plain-json.js";
import { isSettingId, prefsOf, prefUndo } from "./set-project-pref.js";
import type { Operation, ProjectDoc } from "./types.js";
import { copyOf } from "./values.js";

export interface RestorePrefPayload {
  id: string;
  /** The value to put back. Left out: the pref is removed. */
  value?: unknown;
  /** Its place among the prefs. Default: where it is, else last. */
  index?: number;
  /** Where `prefs` goes among the document's members when it isn't there. Default: last. */
  at?: number;
  /** Removing the last pref keeps an empty `prefs` (a hand-written one) instead of removing it. */
  keep?: boolean;
}

/**
 * Internal (the undo of setProjectPref where a setProjectPref couldn't give the document back
 * exactly, #261): puts one pref back as the file held it, at its place, with `prefs` at its
 * place, or removes it and keeps a hand-written empty `prefs`. Unlike setProjectPref it puts back
 * a value over the depth and size limits (one the file held); it still refuses a value JSON can't
 * carry. Internal, so only an undo main issued runs it: agents and extensions still can't write
 * such a value. The inverse gives the document before back the same way.
 */
export const restorePref: Operation<RestorePrefPayload> = {
  type: "restorePref",
  internal: true,
  schema: z.object({
    id: z.string(),
    value: z.unknown().optional(),
    index: z.number().int().min(0).optional(),
    at: z.number().int().min(0).optional(),
    keep: z.boolean().optional(),
  }) as z.ZodType<RestorePrefPayload>,

  validate(doc, p) {
    if (!isSettingId(p.id)) return say`The pref id ${quoted(p.id)} is not <owner>.<section>.<name>`;
    if (doc.prefs !== undefined && prefsOf(doc) === undefined)
      return say`prefs in project.json is not an object`;
    if (p.value !== undefined && !isWritableJson(p.value))
      return say`The value of ${quoted(p.id)} is not plain JSON`;
    return null;
  },

  apply(doc, p) {
    // entries, not assignment: an own "__proto__" key stays data
    const entries = Object.entries(prefsOf(doc) ?? {});
    const was = entries.findIndex(([k]) => k === p.id);
    if (was >= 0) entries.splice(was, 1);
    if (p.value !== undefined) {
      const place = Math.min(p.index ?? (was >= 0 ? was : entries.length), entries.length);
      entries.splice(place, 0, [p.id, copyOf(p.value)]);
    }
    if (entries.length === 0 && p.keep !== true) {
      const next: ProjectDoc = { ...doc };
      delete next.prefs;
      return next;
    }
    const prefs = Object.fromEntries(entries);
    if (Object.hasOwn(doc, "prefs")) return { ...doc, prefs };
    const members = Object.entries(doc);
    members.splice(Math.min(p.at ?? members.length, members.length), 0, ["prefs", prefs]);
    return Object.fromEntries(members);
  },

  invert(before, p, after) {
    return prefUndo(before, after, p.id);
  },
};
