/**
 * The Modifiers section's model (plan Task 32), pure: a clip's modifiers as the list shows them,
 * and the operation each action calls. Every action is one batch through the history.
 */
import type { OperationCall } from "@kinetic/project";
import { type EditedClip, resetValueCalls } from "../../editing/edit-value.js";

export interface ListedModifier {
  id: string;
  type: string;
  enabled: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The clip's modifiers in their order (they apply in it); one without an id or type is left
    out (validation reports it). */
export function modifiersOf(clip: Readonly<Record<string, unknown>>): ListedModifier[] {
  const list = Array.isArray(clip.modifiers) ? clip.modifiers : [];
  return list.flatMap((m) =>
    isRecord(m) && typeof m.id === "string" && typeof m.type === "string"
      ? [{ id: m.id, type: m.type, enabled: m.enabled !== false }]
      : [],
  );
}

/** A new modifier of `type`, last (it gets its id from the operation). */
export const addCall = (clip: string, type: string): OperationCall => ({
  type: "addModifier",
  payload: { clip, modifier: { type } },
});

export const removeCall = (clip: string, modifier: string): OperationCall => ({
  type: "removeModifier",
  payload: { clip, modifier },
});

export const enableCall = (clip: string, modifier: string, enabled: boolean): OperationCall => ({
  type: "setModifierEnabled",
  payload: { clip, modifier, enabled },
});

/** Moves `modifier` one place up (-1) or down (1); undefined at that end. */
export function moveCall(
  clip: string,
  list: readonly ListedModifier[],
  modifier: string,
  by: -1 | 1,
): OperationCall | undefined {
  const at = list.findIndex((m) => m.id === modifier);
  const to = at + by;
  if (at < 0 || to < 0 || to >= list.length) return undefined;
  return { type: "moveModifier", payload: { clip, modifier, index: to } };
}

/** Every value of a modifier back to its default; a value with no default is left. */
export function resetCalls(
  clip: EditedClip,
  fields: readonly { path: readonly string[]; default: unknown }[],
  frame: number,
): OperationCall[] {
  return fields
    .filter((f) => f.default !== null && f.default !== undefined)
    .flatMap((f) => resetValueCalls({ clip, path: f.path, value: f.default, frame }));
}

/** Where a value sits in project.json (a modifier by its place): the shared reading
    (`ui/editing/keyframes.ts`). */
export { indexPath } from "../../editing/keyframes.js";
