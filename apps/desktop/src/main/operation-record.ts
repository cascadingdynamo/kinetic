/**
 * What a crash report keeps about each change written to project.json (spec §4.3, plan Task 18;
 * `Diagnostics.recordOperation`, the last 50): its operation types, the ids it named and who made
 * it, and whether it was a change, an undo or a redo. Never a value: only the members that name
 * something (a clip, a track, a key, a modifier, an asset, a pref id) are read, and of a clip or
 * modifier given whole only its own id.
 */
import type { OperationCall } from "@kinetic/project";

export type OperationStep = "change" | "undo" | "redo";

/** Payload members that name a thing by id. */
const ID_KEYS = ["clip", "track", "id", "key", "modifier", "asset", "group"] as const;

function idsIn(payload: unknown, out: string[]): void {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return;
  const p = payload as Record<string, unknown>;
  for (const k of ID_KEYS) {
    const v = p[k];
    if (typeof v === "string") out.push(v);
    else if (typeof v === "object" && v !== null && !Array.isArray(v)) {
      const id = (v as { id?: unknown }).id;
      if (typeof id === "string") out.push(id);
    }
  }
}

export function operationRecord(
  calls: readonly OperationCall[],
  by: string,
  step: OperationStep,
): { op: string; ids: string[]; by: string; step: OperationStep } {
  const ids: string[] = [];
  for (const c of calls) idsIn(c.payload, ids);
  return {
    op: calls.map((c) => c.type).join("+"),
    // a long batch keeps its first ids: the record stays small
    ids: [...new Set(ids)].slice(0, 20),
    by,
    step,
  };
}

/**
 * The record of another program's save of project.json (plan Task 19): what happened (`op`
 * "outsideSave", never its undo's calls) and the clips and tracks it touched, never a value.
 */
export function outsideRecord(
  touched: readonly ({ clip?: string; path: readonly string[] } | { file: string })[],
  /** The agent that wrote it from another process (`kinetic apply`), else another program. */
  by = "outside",
): { op: string; ids: string[]; by: string; step: OperationStep } {
  const ids: string[] = [];
  for (const t of touched) {
    if ("file" in t) continue;
    if (t.clip !== undefined) ids.push(t.clip);
    else if (t.path[0] === "tracks" && t.path[1] !== undefined && t.path[1] !== "#order")
      ids.push(t.path[1]);
  }
  return { op: "outsideSave", ids: [...new Set(ids)].slice(0, 20), by, step: "change" };
}
