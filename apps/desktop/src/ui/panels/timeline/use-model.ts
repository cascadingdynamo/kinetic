/**
 * The Timeline's model of the shown document, rebuilt only for what each change touched: the
 * panel hands `updateTimeline` the model and document it had and the new document (documents are
 * never changed in place: the store's are the history's copies, `ui/history.ts`).
 */
import { useRef } from "react";
import { type TimelineModel, updateTimeline } from "./model/model.js";

export function useTimelineModel(doc: unknown): TimelineModel {
  const last = useRef<{ doc: unknown; model: TimelineModel } | null>(null);
  const had = last.current;
  if (!had || had.doc !== doc)
    last.current = { doc, model: updateTimeline(had?.model ?? null, had?.doc, doc) };
  return (last.current as { model: TimelineModel }).model;
}
