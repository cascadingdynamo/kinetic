/**
 * Whether a panel's tab is the one shown in its group, from the dock's own visibility events
 * (not a guess from the panel's size). The panel host provides it to every panel; a panel reads
 * it with `usePanelVisible()` or subscribes with `usePanelVisibility()`. Scroll positions need
 * none of this: the host keeps them (layout/keep-scroll.ts).
 */
import { createContext, useContext, useSyncExternalStore } from "react";

export interface PanelVisibility {
  /** True while the panel's tab is the shown one in its group. */
  visible(): boolean;
  /** Called after each change, once the panel's content is back in the page (or has left it). */
  subscribe(onChange: () => void): () => void;
}

/** Outside a dock (tests, the kit page) a panel counts as always shown. */
const ALWAYS: PanelVisibility = { visible: () => true, subscribe: () => () => {} };

export const PanelVisibilityContext = createContext<PanelVisibility>(ALWAYS);

export function usePanelVisibility(): PanelVisibility {
  return useContext(PanelVisibilityContext);
}

/** True while this panel's tab is shown; re-renders when that changes. */
export function usePanelVisible(): boolean {
  const v = usePanelVisibility();
  return useSyncExternalStore(v.subscribe, v.visible);
}
