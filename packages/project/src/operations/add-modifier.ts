import { z } from "zod";
import {
  clipResultProblem,
  findClip,
  idField,
  isKeyed,
  isObj,
  noClip,
  type Obj,
  takenIds,
} from "./clips.js";
import { freshId } from "./context.js";
import { applyMembers, restoreMembersCall } from "./members.js";
import { missingNeighbour, type Neighbours, neighbourFields, placeIn } from "./neighbours.js";
import { notFound } from "./refusal.js";
import type { Operation, ProjectDoc } from "./types.js";
import { copyOf } from "./values.js";

export interface AddModifierPayload extends Neighbours {
  clip: string;
  /** The modifier as it is written: `type` at least. Without an id it gets a new one, and so does each key without one; without props, `{}`. */
  modifier: Obj;
  /** Its place in the clip's modifiers (they apply in order). Default: last. */
  index?: number;
}

const listOf = (clip: Obj): Obj[] =>
  Array.isArray(clip.modifiers) ? (clip.modifiers as Obj[]) : [];

const placeOf = (doc: ProjectDoc, p: AddModifierPayload): number => {
  const at = findClip(doc, p.clip);
  const list = at ? listOf(at.clip) : [];
  return placeIn(list, p.index, p) ?? list.length;
};

/**
 * Adds a modifier to a visual clip (#71). Its type must be one the registry in the context has;
 * its props are checked by that type's definition. The inverse removes it (`removeModifier`), or
 * puts the clip's modifiers member back as it was when the clip had none (`restoreMembers`).
 */
export const addModifier: Operation<AddModifierPayload> = {
  type: "addModifier",
  about: {
    summary:
      "Adds a modifier (an effect such as Blur or Shadow) to a visual clip. Modifiers apply in list order. Without an id it gets a new one. Undo removes it.",
    whenToUse:
      "To add an effect (Blur, Shadow…) to a visual clip. To turn one off and on use setModifierEnabled; to change its settings use setProp with a modifiers path.",
    verify: { kind: "frames", why: "Render the frames of the clip it was added to." },
    fields: {
      clip: "The id of the clip.",
      modifier:
        "The modifier as project.json holds it: type at least (learn `modifier:<name>` for its props), and props (default: {}).",
      index: "Its place in the clip's modifiers, from 0. Default: last.",
      after:
        "The id of the clip's modifier it goes right after, or null for first. Wins over index when that modifier is there.",
      before:
        "The id of the clip's modifier it goes right before, or null for last, when after doesn't place it.",
    },
    example: { clip: "box", modifier: { type: "Blur", props: { radius: 4 } } },
    refusals: [
      { when: "the type is unknown", payload: { clip: "box", modifier: { type: "Glow" } } },
      { when: "the clip is an audio clip", payload: { clip: "song", modifier: { type: "Blur" } } },
    ],
  },
  schema: z.object({
    clip: idField,
    modifier: z.record(z.string(), z.unknown()),
    index: z.number().int().min(0).optional(),
    ...neighbourFields,
  }) as z.ZodType<AddModifierPayload>,

  validate(doc, p, ctx) {
    const at = findClip(doc, p.clip);
    if (!at) return noClip(doc, p.clip);
    if (at.track.kind !== "visual")
      return `Clip "${p.clip}" is an audio clip: only visual clips have modifiers`;
    const m = p.modifier;
    if (typeof m.type !== "string" || !ctx.modifiers.get(m.type))
      return notFound(
        "modifier.unknownType",
        "modifier type",
        String(m.type),
        [...ctx.modifiers.keys()],
        {
          field: "modifier.type",
          subject: `Kinetic doesn't know the modifier "${String(m.type)}".`,
        },
      );
    if (m.id !== undefined) {
      if (typeof m.id !== "string" || m.id === "")
        return "A modifier id must be a non-empty string";
      if (takenIds(doc).has(m.id)) return `The id "${m.id}" is already used in this project`;
    }
    if (m.props !== undefined && !isObj(m.props)) return "A modifier's props must be an object";
    if (at.clip.modifiers !== undefined && !Array.isArray(at.clip.modifiers))
      return `Clip "${p.clip}" has modifiers that are not a list`;
    const n = listOf(at.clip).length;
    const gone = missingNeighbour(listOf(at.clip), p.index, p);
    if (gone) return `There is no modifier "${gone.id}" on clip "${p.clip}" for ${gone.field}`;
    const place = placeIn(listOf(at.clip), p.index, p);
    if (place !== undefined && place > n)
      return `index ${place} is past the end of the modifiers of clip "${p.clip}": use 0 to ${n}`;
    return null;
  },

  apply(doc, p, ctx) {
    const at = findClip(doc, p.clip) as NonNullable<ReturnType<typeof findClip>>;
    const taken = takenIds(doc);
    let m = copyOf(p.modifier);
    if (m.id === undefined) m = { id: freshId(ctx, "m", taken), ...m };
    const props = isObj(m.props) ? m.props : {};
    m = {
      ...m,
      props: Object.fromEntries(
        Object.entries(props).map(([k, v]) => [
          k,
          isKeyed(v)
            ? {
                ...v,
                keyframes: v.keyframes.map((key) =>
                  key.id === undefined ? { id: freshId(ctx, "k", taken), ...key } : key,
                ),
              }
            : v,
        ]),
      ),
    };
    const list = [...listOf(at.clip)];
    list.splice(placeOf(doc, p), 0, m);
    return applyMembers(doc, [
      { target: { clip: p.clip }, changes: [{ name: "modifiers", value: list }] },
    ]);
  },

  check(before, p, after, ctx) {
    const at = findClip(after, p.clip);
    return clipResultProblem(before, after, new Set([p.clip]), new Set([at?.track.id ?? ""]), ctx);
  },

  invert(before, p, after) {
    const had = listOf((findClip(before, p.clip) as NonNullable<ReturnType<typeof findClip>>).clip);
    if (had.length === 0)
      return restoreMembersCall(before, [{ target: { clip: p.clip }, names: ["modifiers"] }]);
    const now = findClip(after, p.clip);
    const added = now ? listOf(now.clip)[placeOf(before, p)] : undefined;
    return { type: "removeModifier", payload: { clip: p.clip, modifier: String(added?.id) } };
  },
};
