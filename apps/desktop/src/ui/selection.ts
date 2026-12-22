/**
 * The page's selection (plan Task 24): read, set and watch the store's `selection`. The shape
 * and the pure helpers (replace, add, toggle, clear, the primary clip) are in
 * `shared/selection.ts`; the store drops ids that leave the document after every change to it and
 * empties the selection on open and close (`ui/store.ts`).
 *
 * Setting it is never a project change: no history entry, no write. One setter and one
 * subscribe, over plain data, so a later bridge can mirror it into other windows.
 */
import { type ProjectSelection, pruneSelection, sameSelection } from "../shared/selection.js";
import { leaveDrafts } from "./look/kit/draft-guard.js";
import { useStore } from "./store.js";

/** What is selected now. */
export function getProjectSelection(): ProjectSelection {
  return useStore.getState().selection;
}

/**
 * Selects `s`, without the ids the shown document doesn't hold (nothing while no project is
 * open). A selection equal to the current one changes nothing and notifies nobody.
 */
export function setProjectSelection(s: ProjectSelection): void {
  const state = useStore.getState();
  const next = pruneSelection(s, state.project?.load.project ?? null);
  if (sameSelection(next, state.selection)) return;
  // what is typed and not yet written belongs to the clips selected until now
  if (next.clips.join() !== state.selection.clips.join()) leaveDrafts();
  useStore.setState({ selection: next });
}

/** Calls `fn` after each change of the selection (never for an equal one); returns the stop. */
export function subscribeProjectSelection(
  fn: (s: ProjectSelection, before: ProjectSelection) => void,
): () => void {
  return useStore.subscribe((now, prev) => {
    if (now.selection !== prev.selection) fn(now.selection, prev.selection);
  });
}
