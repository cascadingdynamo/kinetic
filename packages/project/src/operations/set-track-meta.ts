import { say } from "@kinetic/engine";
import { z } from "zod";
import { findTrack, idField, noTrack } from "./clips.js";
import { applyMembers, type MemberChange, restoreMembersCall } from "./members.js";
import { outsideClipsResultProblem } from "./rules.js";
import type { Operation } from "./types.js";

export interface SetTrackMetaPayload {
  track: string;
  name?: string;
  /** true: the track's clips can't be changed. false takes the flag out (absent means false). */
  locked?: boolean;
  /** Visual tracks only: not drawn in the Preview or the export. */
  hidden?: boolean;
  /** Audio tracks only: not heard in the Preview or the export. */
  muted?: boolean;
}

function changes(p: SetTrackMetaPayload): MemberChange[] {
  const out: MemberChange[] = [];
  if (p.name !== undefined) out.push({ name: "name", value: p.name });
  for (const flag of ["locked", "hidden", "muted"] as const)
    if (p[flag] !== undefined) out.push({ name: flag, value: p[flag] ? true : undefined });
  return out;
}

const flag = (name: string) => z.boolean({ error: `${name} must be true or false` }).optional();

/**
 * Sets a track's name and its lock, hide and mute toggles (#55), each only when given. Allowed on
 * a locked track: it changes no clip. The inverse puts the old members back exactly
 * (`restoreMembers`).
 */
export const setTrackMeta: Operation<SetTrackMetaPayload> = {
  type: "setTrackMeta",
  about: {
    summary:
      "Renames a track, or sets its locked, hidden (visual tracks) or muted (audio tracks) flag. A locked track's clips can't be changed. Undo puts them back.",
    whenToUse:
      "To rename a track or set its locked, hidden or muted flag. A lock is the user's: unlock a track only when the user asks. To change the layer order use reorderTracks.",
    verify: {
      kind: "frames",
      why: "A name or a lock draws nothing; hiding a track changes the frames of its clips: render those.",
    },
    fields: {
      track: "The id of the track.",
      name: "Its new name.",
      locked: "true: its clips can't be changed; false: they can.",
      hidden: "Visual tracks only: true: not drawn in the Preview or the export.",
      muted: "Audio tracks only: true: not heard in the Preview or the export.",
    },
    example: { track: "main", name: "Titles" },
    refusals: [
      { when: "an audio track is hidden", payload: { track: "audio", hidden: true } },
      { when: "nothing to change is given", payload: { track: "main" } },
    ],
  },
  schema: z.object({
    track: idField,
    name: z.string({ error: "name must be text" }).optional(),
    locked: flag("locked"),
    hidden: flag("hidden"),
    muted: flag("muted"),
  }) as z.ZodType<SetTrackMetaPayload>,

  validate(doc, p) {
    if (changes(p).length === 0)
      return say`Give the track a name, locked, hidden or muted to change`;
    const found = findTrack(doc, p.track);
    if (!found) return noTrack(doc, p.track);
    // false only takes a stray flag out, which any track may lose
    if (p.hidden === true && found.track.kind !== "visual")
      return say`Only a visual track can be hidden; this is an audio track`;
    if (p.muted === true && found.track.kind !== "audio")
      return say`Only an audio track can be muted; this is a visual track`;
    return null;
  },

  apply(doc, p) {
    return applyMembers(doc, [{ target: { track: p.track }, changes: changes(p) }]);
  },

  check(before, _p, after, ctx) {
    return outsideClipsResultProblem(before, after, ctx);
  },

  invert(before, p) {
    return restoreMembersCall(before, [
      { target: { track: p.track }, names: changes(p).map((c) => c.name) },
    ]);
  },
};
