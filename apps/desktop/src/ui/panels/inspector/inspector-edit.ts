/**
 * How the Inspector's fields edit (plan Task 31): every edit is one batch of operations through
 * the history, as yours (hard rule 2), so a value set on several clips is one Undo step. A scrub
 * is one history gesture: its moves show without writing and its end writes once; a cancel (Esc,
 * a lost pointer) drops it.
 */
import type { OperationCall } from "@kinetic/project";
import {
  applyBatch,
  beginGesture,
  cancelGesture,
  commitGesture,
  type GestureId,
  previewGesture,
} from "../../history.js";

/** Writes `calls` as one change of yours; nothing for no calls. */
export function commitCalls(calls: OperationCall[]): void {
  if (calls.length > 0) void applyBatch(calls, { by: "you" });
}

/** What a number field (the kit's InlineNumber) calls, in the kit's order. */
export interface NumberEdit {
  onGestureStart(): void;
  onCommit(n: number, by?: number): void;
  onGestureEnd(kept: boolean): void;
}

/**
 * A number field's handlers: `callsFor(n, by)` are the calls that set the shown value `n` (or,
 * with `by`, move each clip's own value by that much). A commit outside a scrub writes at once;
 * inside one it only shows, and the scrub's end writes it.
 */
export function numberEdit(callsFor: (n: number, by?: number) => OperationCall[]): NumberEdit {
  let scrub: GestureId | null = null;
  return {
    onGestureStart() {
      scrub = beginGesture();
    },
    onCommit(n, by) {
      if (scrub === null) commitCalls(callsFor(n, by));
      else previewGesture(scrub, callsFor(n, by));
    },
    onGestureEnd(kept) {
      const id = scrub;
      scrub = null;
      if (id === null) return;
      if (kept) void commitGesture(id, { by: "you" });
      else cancelGesture(id);
    },
  };
}
