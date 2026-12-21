/**
 * What `api.project.applyOperations` checks before a batch reaches the history (M3 Task 30): the
 * calls (only public operations, never `setProjectPref`; copied as plain JSON) and the refusals it
 * answers with. Every message here is a `Refusal`'s English for the extension that called, never
 * shown to the user (docs/guide/ax.md), so the literal-text guard leaves this file alone.
 */
import { quoted, say } from "@kinetic/engine";
import {
  getOperation,
  type OperationCall,
  publicOperationTypes,
  type Refusal,
  unknownMember,
} from "@kinetic/project";
import type { ShownRefusal } from "../../shared/bridge.js";
import { ipcMessage } from "../../shared/project-error.js";
import type { ApiRefusal } from "../extension-api/index.js";
import { copyList } from "../extension-host/copy-list.js";

const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

export const READ_ONLY: Refusal = {
  code: "project.readOnly",
  message: say`The project was saved by a newer Kinetic, so it is read-only`,
};

/** The label isn't a strings key of the owner's with English text. */
export const badLabel = (owner: string): Refusal => ({
  code: "batch.badLabel",
  message: say`Name the change with { label: ${quoted(`${owner}.<key>`)} }, a strings key of the owner's in the menu slot, with English text and no placeholders`,
  field: "label",
});

/** A batch that failed past the checks (the bridge, main), as a refusal. */
export const batchFailed = (e: unknown): Refusal => ({
  code: "batch.failed",
  // main's words, without Electron's wrapper and the thrown class's name
  message: say`The change failed: ${quoted(ipcMessage(e))}`,
});

/** The most calls one `applyOperations` batch may hold. */
export const MAX_BATCH = 1000;

/** A refusal as `applyOperations` rejects with it: an Error that is also an `ApiRefusal`. */
export function refusalError(r: ShownRefusal & { index?: number }): Error & ApiRefusal {
  const e = new Error(r.message) as Error & { -readonly [K in keyof ApiRefusal]: ApiRefusal[K] };
  e.code = r.code;
  if (r.field !== undefined) e.field = r.field;
  if (r.accepted !== undefined) e.accepted = r.accepted;
  if (r.index !== undefined) e.index = r.index;
  return e;
}

/**
 * The calls of an `applyOperations` batch, checked and copied as plain JSON (only `type` and
 * `payload`, each read once), or a refusal: only public operations, never `setProjectPref`
 * (project settings go through `settings.set`, which checks the setting's owner and kind).
 */
export function checkedCalls(calls: unknown): OperationCall[] {
  // one copy, by index, before anything else: the extension's list is never read again
  const copy = copyList(calls, MAX_BATCH);
  if ("problem" in copy && copy.problem === "tooLong")
    throw refusalError({
      code: "batch.tooLong",
      message: say`A batch has at most ${MAX_BATCH} calls; this one has ${copy.length}`,
    });
  if ("problem" in copy)
    throw refusalError({
      code: "batch.notList",
      message: say`The calls must be a list, each { type: <operation>, payload: { … } }`,
    });
  const list = copy.list;
  if (list.length === 0)
    throw refusalError({
      code: "batch.empty",
      message: say`The batch has no calls: nothing to apply`,
    });
  const pub = publicOperationTypes();
  return list.map((item, index) => {
    const o = obj(item);
    // each member read once; a getter that throws makes it no call
    let type: unknown;
    let payload: unknown;
    try {
      type = o?.type;
      payload = o?.payload;
    } catch {
      type = undefined;
    }
    if (!o || typeof type !== "string")
      throw refusalError({
        code: "batch.notCall",
        message: say`Each call is an object with a "type" (the operation) and a "payload"`,
        index,
      });
    if (type === "setProjectPref")
      throw refusalError({
        code: "operation.notForExtensions",
        message: say`An extension stores its project settings with api.settings.set, which checks the setting's owner and kind`,
        index,
      });
    if (!pub.includes(type)) {
      const internal = getOperation(type) !== undefined;
      throw refusalError({
        code: internal ? "operation.internal" : "operation.unknown",
        message: internal
          ? say`${quoted(type)} is internal to Kinetic (its own undo steps and outside edits). Use a public operation`
          : say`There is no operation ${quoted(type)} (docs/generated/operations.md)`,
        accepted: pub.filter((t) => t !== "setProjectPref"),
        index,
      });
    }
    if (!obj(payload))
      throw refusalError({
        code: "batch.noPayload",
        message: say`The call has no payload object: give payload: { … }`,
        field: "payload",
        index,
      });
    let copy: unknown;
    try {
      copy = JSON.parse(JSON.stringify(payload)) as unknown;
    } catch {
      throw refusalError({
        code: "batch.notJson",
        message: say`The payload must be plain JSON (no cycles, functions or big integers)`,
        field: "payload",
        index,
      });
    }
    // as for agents: a member the operation doesn't have (an undo-only one included) is refused
    const unknown = unknownMember({ type, payload: copy });
    if (unknown) throw refusalError({ ...unknown, index });
    return { type, payload: copy };
  });
}
