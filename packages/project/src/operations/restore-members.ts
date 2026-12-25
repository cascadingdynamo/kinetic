import { quoted, type Sentence, say } from "@kinetic/engine";
import { z } from "zod";
import { isWritableJson } from "../plain-json.js";
import { isObj } from "./clips.js";
import {
  applyMembers,
  kindOf,
  type MemberChange,
  restoreMembersCall,
  type Target,
  type TargetKind,
  targetField,
  targetOf,
  withMembers,
} from "./members.js";
import { isReason } from "./refusal.js";
import { membersResultProblem } from "./rules.js";
import type { Operation } from "./types.js";
import { copyOf } from "./values.js";

export interface RestoreMembersPayload {
  restore: {
    target: Target;
    /** Each member as it was: `value` absent means the object didn't have it. */
    members: { name: string; value?: unknown; index: number }[];
  }[];
}

/** The members each kind of target may have put back: never values, clips or modifier props. */
const RESTORABLE: Record<TargetKind, readonly string[]> = {
  clip: ["name", "label", "enabled", "group", "modifiers", "volume", "asset"],
  modifier: ["enabled"],
  track: ["name", "locked", "hidden", "muted"],
  asset: ["path"],
  marker: ["name", "frame"],
  settings: ["width", "height", "fps", "durationFrames", "background"],
  project: ["checks"],
};

const KIND_NAME: Record<TargetKind, Sentence> = {
  clip: say`a clip`,
  modifier: say`a modifier`,
  track: say`a track`,
  asset: say`an asset`,
  marker: say`a marker`,
  settings: say`the settings`,
  project: say`the project`,
};

/**
 * Internal (the undo of setClipMeta, setClipGroup, setTrackMeta, setModifierEnabled, setAssetPath,
 * setMarkerName, moveMarker, updateSettings, muteCheck, unmuteCheck, and of adding or removing a
 * clip's only modifier):
 * puts members of objects back exactly as they were, at their places, or takes them out. Each
 * kind of object takes only its own members (`RESTORABLE`). An asset's path goes back as the file
 * held it, also one the shared rule refuses for a new one (`putsBackAssets`, #206). The inverse
 * puts back what it replaced.
 */
export const restoreMembers: Operation<RestoreMembersPayload> = {
  type: "restoreMembers",
  internal: true,
  putsBackAssets: true,
  schema: z.object({
    restore: z.array(
      z.object({
        target: targetField,
        members: z.array(
          z.object({
            name: z.string().min(1),
            value: z.unknown().optional(),
            index: z.number().int().min(0),
          }),
        ),
      }),
    ),
  }) as z.ZodType<RestoreMembersPayload>,

  validate(doc, p) {
    const seen = new Set<string>();
    for (const part of p.restore) {
      const key = JSON.stringify(part.target);
      if (seen.has(key)) return say`The target ${quoted(key)} is named twice`;
      seen.add(key);
      const t = targetOf(doc, part.target);
      if (isReason(t)) return t;
      const kind = kindOf(part.target);
      let obj = t.obj;
      for (const m of part.members) {
        if (!RESTORABLE[kind].includes(m.name))
          return say`${quoted(m.name)} can't be restored on ${KIND_NAME[kind]}`;
        if (m.value !== undefined && !isWritableJson(m.value))
          return say`The value of ${quoted(m.name)} is not plain JSON`;
        const others = Object.keys(obj).filter((k) => k !== m.name).length;
        if (m.value !== undefined && m.index > others)
          return say`index ${m.index} is past the end of the members beside ${quoted(m.name)} (${others})`;
        obj = withMembers(obj, [m as MemberChange]);
      }
      if (!isObj(obj)) return say`The target is not an object`;
    }
    return null;
  },

  apply(doc, p) {
    return applyMembers(
      doc,
      p.restore.map((r) => ({
        target: r.target,
        changes: r.members.map((m) => ({
          ...m,
          value: m.value === undefined ? undefined : copyOf(m.value),
        })),
      })),
    );
  },

  check(before, p, after, ctx) {
    return membersResultProblem(
      before,
      after,
      p.restore.map((r) => r.target),
      ctx,
    );
  },

  invert(before, p) {
    return restoreMembersCall(
      before,
      p.restore.map((r) => ({ target: r.target, names: r.members.map((m) => m.name) })),
    );
  },
};
