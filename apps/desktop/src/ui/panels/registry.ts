/**
 * The panel registry: every dockable panel is one module registered here with its id, title,
 * component and default place. Registering it makes it appear in the Window menu, Ctrl+K
 * ("Show Live Checks"), the presets and layout validation. A panel reads and writes only the store.
 */
import { createElement, type FC, type ReactElement } from "react";
import type { UiText } from "../../shared/strings/index.js";

export type Placement = "left" | "centre" | "right" | "bottom";

export interface PanelDef<P extends object = object> {
  id: string;
  /** Its name: `t()` of a `panel.*` key for Kinetic's own (the literal-text guard finds anything
      else), an extension's `api.t` text (the host refuses any other). */
  title: string;
  component: FC<P>;
  /** Passed to `component` by the dock. */
  props?: P;
  /** Where "Show <panel>" puts it when it is closed. */
  defaultPlacement: Placement;
  /** The registered panel works without an open project, including on Start. */
  availableOnStart?: boolean;
  /**
   * Set only when the tab-switch scroll test (test/integration/app-panel-scroll.test.ts) cannot
   * cover this panel: the reason, which the test lists.
   */
  scrollCheckOptOut?: string;
  /**
   * The smallest drawn size of the panel's group, in CSS px, per axis; a missing axis gets
   * DEFAULT_PANEL_MIN's. A group's minimum is the largest of its tabs'. The dividers stop there
   * (every load stamps it). The drag planner refuses drops below it once it is wired in (Task 10).
   */
  minSize?: { width?: number; height?: number };
  /**
   * Drawn in the panel's tab, after its title: a kit `BadgeGroup` with `place="tab"`, one fixed
   * slot holding a count (or nothing). Its words become the tooltip and join the tab's name.
   * Gets the same `props` as `component`.
   */
  tabBadge?: FC<P>;
}

/** A panel's title as the kit takes it (a tab, a menu row): a reviewed name (see `title`). */
export const panelName = (title: string): UiText<"title"> => title as UiText<"title">;

/** The minimum of a panel that sets none: a tab strip plus a little body. */
export const DEFAULT_PANEL_MIN: Readonly<{ width: number; height: number }> = Object.freeze({
  width: 60,
  height: 60,
});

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

/** A panel's minimum drawn size, per axis: its `minSize`, else DEFAULT_PANEL_MIN (also for an id
    that is not registered). Read at call time, so a registration made later counts. */
export function minOf(panelId: string): { width: number; height: number } {
  const m = panels.get(panelId)?.minSize;
  return {
    width: m?.width ?? DEFAULT_PANEL_MIN.width,
    height: m?.height ?? DEFAULT_PANEL_MIN.height,
  };
}

/** Panel `panelId`'s tab badge, with its props; null when it has none (or is not registered). */
export function tabBadgeOf(panelId: string): ReactElement | null {
  const def = panels.get(panelId);
  return def?.tabBadge ? createElement(def.tabBadge, def.props ?? {}) : null;
}
