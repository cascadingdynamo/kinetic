/**
 * Whether a panel is on screen, as the registries ask it (value homes, panel-bound commands):
 * the registries' channel. UI code that re-renders on a change uses `layout.onScreenChange`. The
 * layout module answers (`layout.isPanelOnScreen`, installed by `api.ts`) and calls
 * `screenChanged` whenever an answer may have flipped. Kept apart from `api.ts` and free of the
 * dock and the DOM, so the registries that read it stay free of them too, and unit tests put in
 * their own answer with `setOnScreenQuery`.
 *
 * Its listeners outlive a dock: unmounting the layout drops `layout.onScreenChange`'s listeners,
 * not these (a registry subscribes once, at import or registration, never at mount).
 */
import { notifyAll, reportListener } from "../listeners.js";

export type OnScreenQuery = (panelId: string) => boolean;

/** Before the layout installs its answer (unit tests, the start of the page): nothing is. */
const NONE: OnScreenQuery = () => false;
let query: OnScreenQuery = NONE;
const listeners = new Set<() => void>();

/**
 * Sets who answers `isOnScreen`; the returned function puts the previous answer back (when no
 * later one replaced it meanwhile). Listeners hear of the change.
 */
export function setOnScreenQuery(q: OnScreenQuery): () => void {
  const prev = query;
  query = q;
  screenChanged();
  return () => {
    if (query !== q) return;
    query = prev;
    screenChanged();
  };
}

/** Whether the panel's content is showing now. A query that throws or answers anything but a
    boolean counts as not on screen (reported once), so a caller falls back instead of failing. */
export function isOnScreen(panelId: string): boolean {
  const q = query;
  try {
    const v: unknown = q(panelId);
    if (typeof v === "boolean") return v;
    reportListener(q, "on-screen query (not true or false)", v);
  } catch (e) {
    reportListener(q, "on-screen query", e);
  }
  return false;
}

/** The layout calls this when any panel's on-screen state may have changed. */
export function screenChanged(): void {
  notifyAll(listeners, "on-screen listener");
}

/** Subscribes to `screenChanged`. */
export function subscribeOnScreen(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
