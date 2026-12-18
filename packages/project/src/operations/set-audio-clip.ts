import { joined, NO_SOUND_YET, quoted, say } from "@kinetic/engine";
import { z } from "zod";
import { clipResultProblem, findClip, idField, isObj, noClip } from "./clips.js";
import { applyMembers, type MemberChange, restoreMembersCall } from "./members.js";
import type { Operation, ProjectDoc } from "./types.js";

export interface SetAudioClipPayload {
  clip: string;
  /** A multiplier, 0 to 2 (1 is the sound as recorded); null takes it out (as recorded). */
  volume?: number | null;
  /** The id of an audio asset the clip plays. */
  asset?: string;
}

function changes(p: SetAudioClipPayload): MemberChange[] {
  const out: MemberChange[] = [];
  if (p.volume !== undefined) out.push({ name: "volume", value: p.volume ?? undefined });
  if (p.asset !== undefined) out.push({ name: "asset", value: p.asset });
  return out;
}

const audioAssets = (doc: ProjectDoc): string[] =>
  (Array.isArray(doc.assets) ? doc.assets : []).flatMap((a) =>
    isObj(a) && a.type === "audio" && typeof a.id === "string" ? [a.id] : [],
  );

/**
 * Sets an audio clip's volume and the asset it plays, each only when given (review I3: the
 * Inspector's Audio section). A new member goes last; one the clip has stays where it is. The
 * inverse puts the old members back exactly (`restoreMembers`).
 */
export const setAudioClip: Operation<SetAudioClipPayload> = {
  type: "setAudioClip",
  about: {
    summary:
      "Sets an audio clip's volume (0 to 2, 1 as recorded) or the audio asset it plays. Undo puts them back.",
    whenToUse:
      "To make an audio clip louder or quieter, or to play another sound in its place. To move or trim it use moveClip or trimClip.",
    verify: {
      kind: "read",
      why: `Sound isn't in the frames: read the clip back. ${NO_SOUND_YET}.`,
    },
    fields: {
      clip: "The id of an audio clip.",
      volume:
        "A multiplier from 0 to 2, where 1 is the sound as recorded; null takes it out (as recorded).",
      asset: "The id of one of the project's audio assets.",
    },
    example: { clip: "song", volume: 0.5 },
    refusals: [
      { when: "nothing to change is given", payload: { clip: "song" } },
      { when: "the clip is not an audio clip", payload: { clip: "title", volume: 0.5 } },
    ],
  },
  schema: z.object({
    clip: idField,
    volume: z
      .number({ error: "volume must be a number from 0 to 2, or null to take it out" })
      .min(0, { error: "volume must be from 0 to 2" })
      .max(2, { error: "volume must be from 0 to 2" })
      .nullable()
      .optional(),
    asset: idField.optional(),
  }) as z.ZodType<SetAudioClipPayload>,

  validate(doc, p) {
    if (changes(p).length === 0) return say`Give the clip a volume or asset to change`;
    const at = findClip(doc, p.clip);
    if (!at) return noClip(doc, p.clip);
    if (at.track.kind !== "audio")
      return say`Clip ${quoted(p.clip)} is not an audio clip: give the id of a clip on an audio track`;
    const all = audioAssets(doc);
    if (p.asset !== undefined && !all.includes(p.asset))
      return all.length > 0
        ? say`${quoted(p.asset)} is not an audio asset of the project. Use one of: ${joined(all.map(quoted), ", ")}`
        : say`${quoted(p.asset)} is not an audio asset of the project. Add the sound with addAsset first`;
    return null;
  },

  apply(doc, p) {
    return applyMembers(doc, [{ target: { clip: p.clip }, changes: changes(p) }]);
  },

  check(before, p, after, ctx) {
    return clipResultProblem(before, after, new Set([p.clip]), new Set(), ctx);
  },

  invert(before, p) {
    return restoreMembersCall(before, [
      { target: { clip: p.clip }, names: changes(p).map((c) => c.name) },
    ]);
  },
};
