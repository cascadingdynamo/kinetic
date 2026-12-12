/**
 * How the Inspector's fields edit (plan Task 31): every edit is one batch of operations through
 * the history, as yours (hard rule 2), so a value set on several clips is one Undo step. A scrub
 * is one history gesture: its moves show without writing and its end writes once; a cancel (Esc,
 * a lost pointer) drops it.
 */
import type { OperationCall } from "@kinetic/project";
import { valueMergeKey } from "../../editing/edit-value.js";
import {
  applyBatch,
  beginGesture,
  cancelGesture,
  commitGesture,
  type GestureId,
  previewGesture,
} from "../../history.js";

/** Writes `calls` as one change of yours; nothing for no calls. Edits with the same `merge`
    key within the history's window join one entry (a held arrow, quick typing). */
export function commitCalls(calls: OperationCall[], merge?: string): void {
  if (calls.length > 0)
    void applyBatch(calls, {
      by: "you",
      ...(merge !== undefined ? { merge: valueMergeKey(merge, calls) } : {}),
    });
}

/** What a field that scrubs or drags (the kit's InlineNumber, ColorField) calls, in the kit's
    order; `A` is what one change carries. */
export interface GestureEdit<A extends unknown[]> {
  onGestureStart(): void;
  onCommit(...change: A): void;
  onGestureEnd(kept: boolean): void;
}

/** A number field's: the value shown and, on a mixed field's step or scrub, how far it moved. */
export type NumberEdit = GestureEdit<[n: number, by?: number]>;

/**
 * A field's handlers. `callsNow()` gives the field's calls as of the document now:
 * `callsFor(...change)` are the calls one change makes (a number: set the shown value `n` or,
 * with `by`, move each clip's own value by that much). A change outside a gesture writes at once,
 * joining the entry of earlier ones with the same `merge` key within the history's window.
 *
 * Inside a gesture (a scrub, a picker drag) a change only shows, and the gesture's end writes it
 * as one entry. Its calls all come from the document as it was when the gesture began: `callsNow`
 * is read once, at the start (review N1). A preview changes the shown document, so calls made from
 * the values of now would add a mixed scrub's distance (measured from the start) on top of the
 * last preview, once per move.
 */
export function gestureEdit<A extends unknown[]>(
  callsNow: () => (...change: A) => OperationCall[],
  /** The merge key (`mergeKey`) of what a change edits, read when it is written. */
  merge?: (...change: A) => string | undefined,
): GestureEdit<A> {
  let gesture: { id: GestureId; callsFor: (...change: A) => OperationCall[] } | null = null;
  return {
    onGestureStart() {
      gesture = { id: beginGesture(), callsFor: callsNow() };
    },
    onCommit(...change) {
      if (gesture === null) commitCalls(callsNow()(...change), merge?.(...change));
      else previewGesture(gesture.id, gesture.callsFor(...change));
    },
    onGestureEnd(kept) {
      const id = gesture?.id;
      gesture = null;
      if (id === undefined) return;
      if (kept) void commitGesture(id, { by: "you" });
      else cancelGesture(id);
    },
  };
}
