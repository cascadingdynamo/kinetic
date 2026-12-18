import { joined, named, type Quoted, quoted, type Sentence, say } from "@kinetic/engine";
import {
  audioClipSchema,
  audioTrackSchema,
  projectSchema,
  visualClipSchema,
  visualTrackSchema,
} from "../schema.js";
import { isObj, type Obj } from "./clips.js";
import type { Refusal } from "./refusal.js";
import { getOperation } from "./registry.js";
import type { OperationCall } from "./types.js";

type Shape = { shape: object };
/** A member no one reads: where it is, whose it isn't, and what that one has. */
type Unknown = { at: string; name: string; what: Sentence | Quoted; members: string[] };

const asset = projectSchema.shape.assets.element;
const modifier = visualClipSchema.shape.modifiers.unwrap().element;

function outside(
  value: Obj,
  members: string[],
  at: string,
  what: Sentence | Quoted,
): Unknown | null {
  const name = Object.keys(value).find((k) => !members.includes(k));
  return name === undefined ? null : { at: `${at}${name}`, name, what, members };
}

/** The first unknown member of an item given whole, or of one in it. Props, transform values and
    keys are checked with the document, which warns of an unknown one or refuses it. */
function inItem(kind: string, value: unknown, at: string): Unknown | null {
  if (!isObj(value)) return null;
  const check = ({ shape }: Shape) =>
    outside(
      value,
      Object.keys(shape),
      `${at}.`,
      kind === "asset" ? say`an asset` : say`a ${named(kind)}`,
    );
  const each = (key: string, item: string) => {
    const list = value[key];
    for (const [i, x] of Array.isArray(list) ? list.entries() : []) {
      const found = inItem(item, x, `${at}.${key}.${i}`);
      if (found) return found;
    }
    return null;
  };
  if (kind === "clip")
    return (
      check("asset" in value ? audioClipSchema : visualClipSchema) ?? each("modifiers", "modifier")
    );
  if (kind === "track")
    return (
      check(value.kind === "audio" ? audioTrackSchema : visualTrackSchema) ?? each("clips", "clip")
    );
  if (kind === "modifier") return check(modifier);
  return kind === "asset" ? check(asset) : null;
}

/**
 * The refusal of a call from an agent with a member its operation doesn't have, or null: it would be
 * dropped, or kept in project.json unread, and the agent told that all went well. Only for a call as
 * it comes in: an undo puts back whatever the file held.
 */
export function unknownMember({ type, payload }: OperationCall): Refusal | null {
  const fields = getOperation(type)?.about?.fields;
  if (!fields || !isObj(payload)) return null;
  // an item given whole is in the member named after its kind
  const found =
    outside(payload, Object.keys(fields), "", named(type)) ??
    Object.entries(payload)
      .map(([kind, value]) => inItem(kind, value, kind))
      .find((x) => x !== null);
  if (!found) return null;
  const name = found.name.length > 40 ? `${found.name.slice(0, 39)}…` : found.name;
  return {
    code: `${type}.badPayload`,
    message: say`There is no ${quoted(name)} in ${found.what}. Give only: ${joined(found.members.map(named), ", ")}.`,
    field: found.at.slice(0, 200),
  };
}
