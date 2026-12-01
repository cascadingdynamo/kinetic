/**
 * The panel registry: every dockable panel is one module registered here with its id, title,
 * component and default place. Registering it makes it appear in the Window menu, Ctrl+K
 * ("Show Problems"), the presets and layout validation. A panel reads and writes only the store.
 */
import type { FC } from "react";

export type Placement = "left" | "centre" | "right" | "bottom";

export interface PanelDef {
  id: string;
  title: string;
  component: FC;
  /** Where "Show <panel>" puts it when it is closed. */
  defaultPlacement: Placement;
}

const panels = new Map<string, PanelDef>();

export function registerPanel(p: PanelDef): void {
  if (panels.has(p.id)) throw new Error(`Panel "${p.id}" is already registered`);
  panels.set(p.id, p);
}

/** Registered panels, in registration order. */
export function getPanels(): PanelDef[] {
  return [...panels.values()];
}

export function getPanel(id: string): PanelDef | undefined {
  return panels.get(id);
}
