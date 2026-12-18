import { quoted, type Sentence, say } from "@kinetic/engine";
import { z } from "zod";
import { withCheckList } from "./clip-mutes.js";
import { findClip, idField, isObj, noClip, type Obj } from "./clips.js";
import { restoreMembersCall } from "./members.js";
import { outsideClipsResultProblem } from "./rules.js";
import type { Operation, ProjectDoc } from "./types.js";

/** What a mute names: a check, and either a clip or a component file (never both). */
export interface MuteTargetPayload {
  /** The Live Checks check id. */
  check: string;
  clip?: string;
  /** A component file, from the project folder (`components/Title.ts`). */
  file?: string;
}

export interface MuteCheckPayload extends MuteTargetPayload {
  /** Why, in the user's words (agents read it). */
  reason: string;
}

/** The list of `checks` an entry for `p` goes in: by clip, or by component file. */
export const listName = (p: MuteTargetPayload) => (p.clip !== undefined ? "muted" : "mutedFiles");

/** The project's checks object and the list `name` in it, or the reason they can't be read. */
export function checkListOf(
  doc: ProjectDoc,
  name: ReturnType<typeof listName>,
): { checks: Obj; list: Obj[] } | Sentence {
  if (doc.checks !== undefined && !isObj(doc.checks))
    return say`checks in project.json is not an object`;
  const checks = isObj(doc.checks) ? doc.checks : {};
  if (checks[name] !== undefined && !Array.isArray(checks[name]))
    return say`checks.${name} in project.json is not a list`;
  return { checks, list: Array.isArray(checks[name]) ? (checks[name] as Obj[]) : [] };
}

export const isEntry = (m: unknown, p: MuteTargetPayload): boolean =>
  isObj(m) &&
  m.check === p.check &&
  (p.clip !== undefined ? m.clip === p.clip : p.file !== undefined && m.file === p.file);

const COMPONENT_FILE = /^components\/.+\.[cm]?[jt]sx?$/;

/** Why `file` is not a component file of the project, or null. */
function componentFileProblem(file: string): Sentence | null {
  const parts = file.split("/");
  const bad =
    !COMPONENT_FILE.test(file) ||
    file.includes("\\") ||
    parts.some((x) => x === "" || /^[. ]+$/.test(x));
  return bad
    ? say`file ${quoted(file)} must be a component file in the project folder, like "components/Title.ts"`
    : null;
}

/** Why the target can't be muted or unmuted (both or neither of clip and file, a bad file). */
export function targetProblem(p: MuteTargetPayload): Sentence | null {
  if ((p.clip === undefined) === (p.file === undefined))
    return say`Give clip (a check about a clip) or file (a suggestion about a component file), not both`;
  return p.file !== undefined ? componentFileProblem(p.file) : null;
}

/** "clip "c1"" or "file "components/Title.ts"", for refusals. */
export const targetWords = (p: MuteTargetPayload) =>
  p.clip !== undefined ? say`clip ${quoted(p.clip)}` : say`file ${quoted(p.file)}`;

export const targetFields = {
  check: z.string().min(1, { error: "check must be a check id" }),
  clip: idField.optional(),
  file: z.string({ error: "file must be text" }).min(1).optional(),
};

/**
 * Mutes a Live Checks result for one clip, or a suggestion for one component file, with the
 * user's reason (#15), saved in project.json so agents respect it (`checks.muted` by clip,
 * `checks.mutedFiles` by file). It changes no clip, so it works on a locked track. The inverse
 * puts the checks member back exactly (`restoreMembers`).
 */
export const muteCheck: Operation<MuteCheckPayload> = {
  type: "muteCheck",
  about: {
    summary:
      "Mutes one Live Checks result for one clip, or one suggestion for one component file, with the reason (agents read it). Undo unmutes it.",
    whenToUse:
      "To silence one warning or suggestion when it is intended, saying why (an empty reason is refused): Live Checks stops counting and listing it, and a check of the whole project marks it muted with the reason. Give clip for a check about a clip; give file for a suggestion about a component file that has no clip (such as literal-in-draw). An error is never muted (it still counts). unmuteCheck takes it back.",
    verify: { kind: "none", why: "A muted check draws nothing differently: nothing to render." },
    fields: {
      check:
        "The id of the check, as a problem names it (its `code`, like offscreen; an extension's check is <source id>/<code>).",
      clip: "The id of the clip (or give file).",
      file: 'The component file, from the project folder, like "components/Title.ts" (or give clip).',
      reason: "Why it is fine, in the user's words; not empty.",
    },
    example: { check: "offscreen", clip: "title", reason: "it flies in" },
    refusals: [
      {
        when: "it is already muted for that clip",
        payload: { check: "offscreen", clip: "box", reason: "again" },
      },
      {
        when: "the reason is empty",
        payload: { check: "offscreen", clip: "title", reason: " " },
      },
      {
        when: "both clip and file are given",
        payload: {
          check: "literal-in-draw",
          clip: "title",
          file: "components/Title.ts",
          reason: "the brand red",
        },
      },
    ],
  },
  schema: z.object({
    ...targetFields,
    reason: z.string({ error: "reason must be text" }).refine((s) => s.trim() !== "", {
      error: "reason must say why the check doesn't apply, in the user's words",
    }),
  }) as z.ZodType<MuteCheckPayload>,

  validate(doc, p) {
    const bad = targetProblem(p);
    if (bad !== null) return bad;
    const m = checkListOf(doc, listName(p));
    if (typeof m === "string") return m;
    if (p.clip !== undefined && !findClip(doc, p.clip)) return noClip(doc, p.clip);
    if (m.list.some((x) => isEntry(x, p)))
      return say`Check ${quoted(p.check)} is already muted for ${targetWords(p)}: unmuteCheck it first to give a new reason`;
    return null;
  },

  apply(doc, p) {
    const name = listName(p);
    const { checks, list } = checkListOf(doc, name) as { checks: Obj; list: Obj[] };
    const entry =
      p.clip !== undefined
        ? { check: p.check, clip: p.clip, reason: p.reason }
        : { check: p.check, file: p.file, reason: p.reason };
    return withCheckList(doc, checks, name, [...list, entry]);
  },

  check(before, _p, after, ctx) {
    return outsideClipsResultProblem(before, after, ctx);
  },

  invert(before) {
    return restoreMembersCall(before, [{ target: "project", names: ["checks"] }]);
  },
};
