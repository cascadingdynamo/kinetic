/**
 * The Timeline's model of the shown document, rebuilt only for what each change touched: the
 * last document and its model are kept, and `updateTimeline` gets them with the new document
 * (documents are never changed in place: the store's are the history's copies, `ui/history.ts`).
 * One cache for the panel and the Timeline's commands, so a key press reads the model the panel
 * drew rather than building its own.
 */
import { BUILTIN_COMPONENTS } from "@kinetic/engine";
import { useSyncExternalStore } from "react";
import { isProjectComponent } from "../../../shared/component-table.js";
import { pageComponents, subscribePageComponents } from "../../page-components.js";
import { useStore } from "../../store.js";
import { type TimelineModel, updateTimeline } from "./model/model.js";

let last: { doc: unknown; replaced: string; model: TimelineModel } | null = null;

/** Kinetic's components the project has its own of: they decide the names clips show. The table
    itself is a new one at each load of the code, also when these names stay the same. */
const replacedNames = (): string =>
  [...BUILTIN_COMPONENTS.keys()].filter((n) => isProjectComponent(pageComponents(), n)).join();

/** The model of `doc`, updated from the last one asked for. */
export function timelineModelOf(doc: unknown): TimelineModel {
  const replaced = replacedNames();
  if (!last || last.doc !== doc || last.replaced !== replaced) {
    const prev = last?.replaced === replaced ? last : null;
    const model = updateTimeline(prev?.model ?? null, prev?.doc, doc, pageComponents());
    last = { doc, replaced, model };
  }
  return last.model;
}

/** The model of the open project's document (the one the store shows). */
export const currentTimelineModel = (): TimelineModel =>
  timelineModelOf(useStore.getState().project?.load.project);

export function useTimelineModel(doc: unknown): TimelineModel {
  useSyncExternalStore(subscribePageComponents, replacedNames);
  return timelineModelOf(doc);
}
