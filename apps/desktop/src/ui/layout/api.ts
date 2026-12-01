/**
 * The layout API behind index.ts (the only file other UI code imports from layout/). Everything
 * Dockview-specific stays behind it (see dockview-adapter.ts), so the docking library can be
 * swapped by rewriting the inside and keeping these functions.
 */
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { getPanel, getPanels } from "../panels/registry.js";
import { type Box, Dock } from "./dockview-adapter.js";
import { BUILT_IN_PRESETS, isBuiltInPreset, presetLayout } from "./presets.js";
import type { Choice } from "./regions.js";
import { TabMenu, type TabMenuItem } from "./TabMenu.js";
import { createBeside, type SerializedLayout, type Side } from "./tree.js";
import { validateLayout } from "./validate.js";

export type { SerializedLayout } from "./tree.js";
export { BUILT_IN_PRESETS, validateLayout };

/** Where to put a panel: a compass choice, aimed at a group (default: the panel's own group).
    For "stack", `index` is the tab slot (default: last). */
export type LayoutChoice = Pick<Choice, "k" | "side" | "scope"> & {
  group?: string;
  index?: number;
};

/** A choice's result, measured on the hidden twin before anything moves. */
export interface Plan {
  boxes: Box[];
  /** the box of the group the moved panel ends up in */
  moved: Box;
  /** the full layout for create choices (stacking uses Dockview's moveTo instead) */
  json?: SerializedLayout;
  signature: string;
}

export interface UserPreset {
  name: string;
  layout: unknown;
}

export const RESTORE_NOTICE = "Your saved layout couldn't be read, so the Edit layout is back.";

let dock: Dock | null = null;
let menuHost: { el: HTMLElement; root: Root } | null = null;
let userPresets: UserPreset[] = [];
let beforeFocus: SerializedLayout | null = null;
const changeListeners = new Set<() => void>();
const presetListeners = new Set<() => void>();

const known = () => getPanels().map((p) => p.id);
const titleOf = (id: string) => getPanel(id)?.title ?? id;

function need(): Dock {
  if (!dock) throw new Error("layout.mount() has not run");
  return dock;
}

function signature(boxes: Box[]): string {
  return boxes
    .map((b) => `${[b.x, b.y, b.w, b.h].map(Math.round).join(",")}:${b.panels.join(",")}`)
    .sort()
    .join("|");
}

/** Replaces the real layout with `j` (already validated). */
function load(j: SerializedLayout): void {
  const d = need();
  if (d.api.hasMaximizedGroup()) d.api.exitMaximizedGroup();
  d.api.fromJSON(j);
}

function presetJson(name: string): SerializedLayout | null {
  if (isBuiltInPreset(name)) return presetLayout(name, need().size(), known(), titleOf);
  const p = userPresets.find((u) => u.name === name);
  return p && validateLayout(p.layout, known()) ? p.layout : null;
}

function renderPanel(panelId: string, el: HTMLElement): () => void {
  const def = getPanel(panelId);
  if (!def) return () => {};
  const root = createRoot(el);
  root.render(createElement(def.component));
  return () => queueMicrotask(() => root.unmount());
}

function sideOfCentre(groupEl: HTMLElement, axis: "x" | "y"): Side {
  const g = groupEl.getBoundingClientRect();
  const d = need().el.getBoundingClientRect();
  if (axis === "x") return g.left + g.width / 2 < d.left + d.width / 2 ? "left" : "right";
  return g.top + g.height / 2 < d.top + d.height / 2 ? "top" : "bottom";
}

/** The tab menu's entries for `panelId`, each already checked against the shadow twin. */
function tabMenuItems(panelId: string): (TabMenuItem | "separator")[] {
  const d = need();
  const panel = d.api.getPanel(panelId);
  if (!panel) return [];
  const group = panel.group;
  const item = (label: string, c: LayoutChoice): TabMenuItem => ({
    label,
    enabled: layout.previewChoice(panelId, c) !== null,
    run: () => layout.applyChoice(panelId, c),
  });
  const create = (label: string, side: Side, scope: "panel" | "span") =>
    item(label, { k: scope === "span" ? `${side}-span` : side, side, scope });
  const stacks = d.api.groups
    .filter((g) => g !== group)
    .map((g) =>
      item(`Stack with ${g.panels.map((p) => p.title ?? p.id).join(" · ")}`, {
        k: "stack",
        group: g.id,
      }),
    );
  const maximized = group.api.isMaximized();
  return [
    ...stacks,
    ...(stacks.length ? ["separator" as const] : []),
    create("New column left", "left", "panel"),
    create("New column right", "right", "panel"),
    create("New row above", "top", "panel"),
    create("New row below", "bottom", "panel"),
    create("Span full width", sideOfCentre(group.element, "y"), "span"),
    create("Span full height", sideOfCentre(group.element, "x"), "span"),
    "separator",
    {
      label: maximized ? "Restore size" : "Maximise",
      enabled: d.api.groups.length > 1 || maximized,
      run: () => (maximized ? layout.restore() : layout.maximize(panelId)),
      shortcut: "Double-click",
    },
    { label: "Close", enabled: true, run: () => layout.closePanel(panelId) },
    {
      label: "Close others",
      enabled: group.panels.length > 1,
      run: () => {
        for (const p of [...group.panels]) if (p.id !== panelId) p.api.close();
      },
    },
  ];
}

function openTabMenu(panelId: string, x: number, y: number): void {
  if (!menuHost) return;
  const close = () => menuHost?.root.render(null);
  menuHost.root.render(
    createElement(TabMenu, {
      key: `${panelId}:${x}:${y}:${Date.now()}`,
      at: { x, y },
      panelTitle: titleOf(panelId),
      items: tabMenuItems(panelId),
      onClose: close,
    }),
  );
}

/** Adds a closed panel at its default place, sized like the presets' side panels. */
function addAtDefault(id: string): void {
  const d = need();
  const def = getPanel(id);
  if (!def) return;
  const { width, height } = d.size();
  const base = { id, component: id, title: def.title };
  const preview = d.api.getPanel("preview");
  if (def.defaultPlacement === "centre") {
    d.api.addPanel(preview ? { ...base, position: { referencePanel: preview } } : base);
    return;
  }
  if (d.api.panels.length === 0) {
    d.api.addPanel(base);
    return;
  }
  const direction = { left: "left", right: "right", bottom: "below" } as const;
  const p = d.api.addPanel({ ...base, position: { direction: direction[def.defaultPlacement] } });
  if (def.defaultPlacement === "bottom") p.group.api.setSize({ height: Math.round(height * 0.3) });
  else p.group.api.setSize({ width: Math.round(width * 0.22) });
}

export const layout = {
  /** Creates the dock in `el` (once). */
  mount(el: HTMLElement): void {
    if (dock) return;
    dock = new Dock(el, {
      render: renderPanel,
      tabs: { menu: openTabMenu },
    });
    dock.api.onDidLayoutChange(() => {
      for (const cb of changeListeners) cb();
    });
    const host = document.createElement("div");
    host.className = "k-layout-layer";
    document.body.append(host);
    menuHost = { el: host, root: createRoot(host) };
  },

  /** Tears the dock down (tests, hot reload). */
  unmount(): void {
    menuHost?.root.unmount();
    menuHost?.el.remove();
    menuHost = null;
    dock?.dispose();
    dock = null;
  },

  /** Ids of the panels open now. */
  openPanels(): string[] {
    return dock ? dock.api.panels.map((p) => p.id) : [];
  },

  /** Focuses the panel if it is open; otherwise adds it at its default place. */
  showPanel(id: string): void {
    const d = need();
    if (!d.api.getPanel(id)) addAtDefault(id);
    const p = d.api.getPanel(id);
    if (!p) return;
    if (d.api.hasMaximizedGroup() && !p.group.api.isMaximized()) d.api.exitMaximizedGroup();
    p.api.setActive();
  },

  closePanel(id: string): void {
    need().api.getPanel(id)?.api.close();
  },

  maximize(id: string): void {
    const p = need().api.getPanel(id);
    if (p && !p.group.api.isMaximized()) p.group.api.maximize();
  },

  restore(): void {
    const d = need();
    if (d.api.hasMaximizedGroup()) d.api.exitMaximizedGroup();
  },

  isMaximized(id: string): boolean {
    return need().api.getPanel(id)?.group.api.isMaximized() ?? false;
  },

  /** Applies a built-in or saved preset; false if there is none by that name (or it is broken). */
  applyPreset(name: string): boolean {
    const j = presetJson(name);
    if (!j) return false;
    beforeFocus = null;
    load(j);
    return true;
  },

  presetNames(): string[] {
    return [...BUILT_IN_PRESETS, ...userPresets.map((p) => p.name)];
  },

  userPresets(): UserPreset[] {
    return userPresets;
  },

  /** Sets the saved presets (from settings). */
  setUserPresets(list: UserPreset[]): void {
    userPresets = list.filter((p) => !isBuiltInPreset(p.name));
    for (const cb of presetListeners) cb();
  },

  /** Saves the current layout under `name` (replacing one of that name). Built-in names are
      reserved: returns false for them. */
  savePreset(name: string): boolean {
    const n = name.trim();
    if (!n || isBuiltInPreset(n)) return false;
    const entry = { name: n, layout: need().api.toJSON() };
    const i = userPresets.findIndex((p) => p.name === n);
    userPresets = i < 0 ? [...userPresets, entry] : userPresets.with(i, entry);
    for (const cb of presetListeners) cb();
    return true;
  },

  onPresetsChange(cb: () => void): () => void {
    presetListeners.add(cb);
    return () => presetListeners.delete(cb);
  },

  /** Back to the default (Edit) layout. */
  reset(): void {
    layout.applyPreset("Edit");
  },

  /** Ctrl+B: switch to Focus, or back to the layout from before it. */
  toggleFocus(): void {
    const d = need();
    if (beforeFocus) {
      const back = beforeFocus;
      beforeFocus = null;
      if (validateLayout(back, known())) load(back);
      return;
    }
    const was = d.api.toJSON();
    if (layout.applyPreset("Focus")) beforeFocus = was;
  },

  serialize(): SerializedLayout {
    return need().api.toJSON();
  },

  /** Restores a saved layout, or the Edit preset when there is none. Anything invalid also gets
      the Edit preset, plus a one-line notice to show. */
  restoreOrDefault(saved: unknown): { notice?: string } {
    if (saved === undefined || saved === null) {
      layout.reset();
      return {};
    }
    if (validateLayout(saved, known())) {
      try {
        load(saved);
        // Dockview clears the layout when its own check fails; treat that as broken too.
        if (need().api.panels.length > 0) return {};
      } catch {
        // falls through to the default
      }
    }
    layout.reset();
    return { notice: RESTORE_NOTICE };
  },

  onChange(cb: () => void): () => void {
    changeListeners.add(cb);
    return () => changeListeners.delete(cb);
  },

  /** What `choice` would do to `panelId`, measured on the shadow twin; null if nothing would
      change (or the choice is impossible). Shared by the drag overlay and the tab menu. */
  previewChoice(panelId: string, choice: LayoutChoice): Plan | null {
    const d = need();
    const panel = d.api.getPanel(panelId);
    if (!panel) return null;
    const group = choice.group ?? panel.group.id;
    const snap = d.api.toJSON();
    let boxes: Box[] | null;
    let json: SerializedLayout | undefined;
    if (choice.k === "stack") {
      if (group === panel.group.id && choice.index === undefined) return null;
      boxes = d.measureStack(snap, panelId, group, choice.index);
    } else {
      if (!choice.side || !choice.scope) return null;
      const j = createBeside(snap, panelId, group, choice.side, choice.scope);
      if (!j) return null;
      json = j;
      boxes = d.measure(j, panelId);
    }
    if (!boxes) return null;
    const sig = signature(boxes);
    if (sig === signature(d.currentBoxes())) return null;
    const moved = boxes.find((b) => b.moved);
    if (!moved) return null;
    return { boxes, moved, signature: sig, ...(json ? { json } : {}) };
  },

  /** Does exactly what `previewChoice` showed, then slides the panels into place. */
  applyChoice(panelId: string, choice: LayoutChoice): boolean {
    const d = need();
    const plan = layout.previewChoice(panelId, choice);
    if (!plan) return false;
    const before = d.rectsByPanel();
    if (plan.json) load(plan.json);
    else d.stack(panelId, plan.moved.group, choice.index);
    d.api.getPanel(panelId)?.api.setActive();
    d.slideFrom(before, panelId);
    return true;
  },
};

export type Layout = typeof layout;
