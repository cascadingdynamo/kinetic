/**
 * The panel registry: every dockable panel is one module registered here with its id, title,
 * component and default place. Registering it makes it appear in the Window menu, Ctrl+K
 * ("Show Live Checks"), the presets and layout validation. A panel reads and writes only the store.
 */
import type { FC } from "react";

export type Placement = "left" | "centre" | "right" | "bottom";

export interface PanelDef<P extends object = object> {
  id: string;
  title: string;
  component: FC<P>;
  /** Passed to `component` by the dock. */
  props?: P;
  /** Where "Show <panel>" puts it when it is closed. */
  defaultPlacement: Placement;
  /**
   * Set only when the tab-switch scroll test (test/integration/app-panel-scroll.test.ts) cannot
   * cover this panel: the reason, which the test lists.
   */
  scrollCheckOptOut?: string;
}

// biome-ignore lint/suspicious/noExplicitAny: the registry holds panels of any props type
const panels = new Map<string, PanelDef<any>>();
const listeners = new Set<() => void>();
let version = 0;

function changed() {
  version++;
  for (const l of listeners) l();
}

/** Registers a panel; returns a function that removes it again (a no-op once the id is taken
    over by a newer registration). */
export function registerPanel<P extends object>(p: PanelDef<P>): () => void {
  if (panels.has(p.id)) throw new Error(`Panel "${p.id}" is already registered`);
  panels.set(p.id, p);
  changed();
  return () => {
    if (panels.get(p.id) !== p) return;
    panels.delete(p.id);
    changed();
  };
}

/** Subscribes to registrations and removals (for useSyncExternalStore and the layout). */
export function subscribePanels(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function getPanelsVersion(): number {
  return version;
}
/** Registered panels, in registration order. */
export function getPanels(): PanelDef[] {
  return [...panels.values()];
}

export function getPanel(id: string): PanelDef | undefined {
  return panels.get(id);
}
