/**
 * The layout API behind index.ts (the only file other UI code imports from layout/). Everything
 * Dockview-specific stays behind it (see dockview-adapter.ts), so the docking library can be
 * swapped by rewriting the inside and keeping these functions.
 */

import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { t, type UiText, userText } from "../../shared/strings/index.js";
import { formatShortcut } from "../commands/keys.js";
import { commandStatesChanged, isTextEntry, runCommand } from "../commands/registry.js";
import { notifyAll } from "../listeners.js";
import { TABBABLE } from "../look/kit/Dialog.js";
import {
  insideMenu,
  isParkedFocus,
  keepFocusAcross,
  lastModality,
} from "../look/kit/focus-modality.js";
import { mainWindow } from "../look/kit/host-window.js";
import { screenChanged, setOnScreenQuery } from "../panels/on-screen.js";
import { PanelErrorBoundary } from "../panels/PanelErrorBoundary.js";
import { getPanel, getPanels, minOf, subscribePanels, tabBadgeOf } from "../panels/registry.js";
import { type PanelVisibility, PanelVisibilityContext } from "../panels/visibility.js";
import {
  type DockTree,
  floorOf,
  floorsFor,
  fromSerialized,
  keepShown,
  layoutRects,
  leavesOf,
  loadable,
  type SerializedLayout,
  shape,
  toSerialized,
} from "./dock-tree.js";
import { type Box, Dock, type StripBox } from "./dockview-adapter.js";
import {
  createDragMachine,
  type DragDeps,
  type DragGeometry,
  type DragMachine,
  dropView,
} from "./drag.js";
import { describe } from "./drop-words.js";
import { createOverlay, EMPTY_VIEW, type Overlay } from "./Overlay.js";
import { BUILT_IN_PRESETS, isBuiltInPreset, presetLayout } from "./presets.js";
import { type Drop, planTab } from "./seams.js";
import { TabMenu, type TabMenuItem } from "./TabMenu.js";
import {
  type DropTarget,
  dropTargets,
  type MoveStep,
  moveSteps,
  shownTabStep,
  type TargetDeps,
} from "./targets.js";
import { migrateLayout, validateLayout } from "./validate.js";

export type { SerializedLayout } from "./dock-tree.js";
export type { Drop } from "./seams.js";
export type { DropTarget } from "./targets.js";
export { BUILT_IN_PRESETS, validateLayout };

/** A drop's result, laid out on the pure tree before anything moves: where every group will be
    (window coordinates), with the same floors the dock is loaded with. */
export interface Plan {
  boxes: Box[];
  /** the box of the group the moved panel ends up in */
  moved: Box;
  signature: string;
}

export interface UserPreset {
  name: string;
  layout: unknown;
}

let dock: Dock | null = null;
let overlay: Overlay | null = null;
/** The overlay's React root is made on first use, so it costs nothing at startup. */
const ov = (): Overlay => {
  overlay ??= createOverlay({ strip: (group) => dragStrips.get(group) ?? null });
  return overlay;
};
let drag: DragMachine | null = null;
/** The panel being dragged (between the drag's `begin` and `end`). */
let dragging: string | null = null;
/** The tab strips the drag read at pick-up, by group: its hit test and the overlay's chip use
    the same boxes (read again mid-drag, the tabs making room would be read moved). */
let dragStrips = new Map<string, StripBox>();
let menuHost: { el: HTMLElement; root: Root } | null = null;
let offPanels: (() => void) | null = null;
let userPresets: UserPreset[] = [];
let beforeFocus: SerializedLayout | null = null;
const changeListeners = new Set<() => void>();
const screenListeners = new Set<() => void>();
/** The panel covering the whole window (Preview fullscreen), or null. */
let covering: string | null = null;
/** A closed panel covers nothing. Keep its request while a layout closes and reopens it. */
function coveringPanel(): string | null {
  return covering !== null && dock?.api.getPanel(covering) ? covering : null;
}
let coveringBody: HTMLElement | null = null;

function visibleStops(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.closest("[inert]") &&
      !el.matches(":disabled") &&
      el.checkVisibility({ visibilityProperty: true }),
  );
}

/** Chromium visits the page itself when Tab wraps. Wrap at the window's visible ends instead.
    The covered shell is inert, but notifications above the panel still take input. */
function wrapTab(e: KeyboardEvent): void {
  if (!coveringBody || e.key !== "Tab" || e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey)
    return;
  const doc = coveringBody.ownerDocument;
  if (insideMenu(e.target) || doc.querySelector("dialog:modal")) return;
  const stops = visibleStops(doc);
  const from = e.shiftKey ? stops[0] : stops.at(-1);
  const to = e.shiftKey ? stops.at(-1) : stops[0];
  if (e.target !== from || !to) return;
  e.preventDefault();
  to.focus();
}

/** Tells the UI's listeners, then the registries'. One that throws stops neither (reported once). */
const fireScreen = () => {
  notifyAll(screenListeners, "layout.onScreenChange listener");
  screenChanged();
};
const presetListeners = new Set<() => void>();

const known = () => getPanels().map((p) => p.id);
const titleOf = (id: string) => getPanel(id)?.title ?? id;

function need(): Dock {
  if (!dock) throw new Error("layout.mount() has not run");
  return dock;
}

/** The outer span line's hit lane (`--k-dock-edge-hit`, #94) as the dock sees it, in px; 0 when
    unset (the drag then keeps an ordinary band there). */
function edgeHit(d: Dock): number {
  const v = Number.parseFloat(getComputedStyle(d.el).getPropertyValue("--k-dock-edge-hit"));
  return Number.isFinite(v) && v > 0 ? v : 0;
}

function signature(boxes: Box[]): string {
  return boxes
    .map((b) => `${[b.x, b.y, b.w, b.h].map(Math.round).join(",")}:${b.panels.join(",")}`)
    .sort()
    .join("|");
}

/** `j` (as Dockview's `toJSON` wrote it) made ready to load: at the dock's size now, stamped
    with the registry's minimums (`loadable`). */
function prepared(j: SerializedLayout): SerializedLayout {
  if (!holdsPanels(j)) return j; // nothing to stamp: a layout with no panels
  const d = need();
  return loadable(j, d.size(), d.gap(), minOf);
}

/** Does `j`'s grid hold at least one panel? */
function holdsPanels(j: SerializedLayout): boolean {
  type N = { type: string; data: unknown };
  const any = (n: N): boolean =>
    n.type === "leaf"
      ? ((n.data as { views?: unknown[] }).views?.length ?? 0) > 0
      : (n.data as N[]).some(any);
  return any(j.grid.root as unknown as N);
}

/** Replaces the real layout with `j` (already validated, and from `prepared`). Every panel is
    drawn anew, so the keyboard follows the control that had it (`keepFocusAcross`). */
function load(j: SerializedLayout): void {
  const d = need();
  keepFocusAcross(() => {
    if (d.api.hasMaximizedGroup()) d.api.exitMaximizedGroup();
    d.api.fromJSON(j);
  });
}

/** What `constrainGroups` last set on each group, so a group whose floor did not change is
    left alone (`setConstraints` always re-clamps and relays out the group's split). */
const constrained = new WeakMap<object, string>();

/** Sets each group's minimum to its floor in today's tree (`floorsFor`) as an explicit group
    constraint, which wins over the tabs' stamps. A load stamps the floors into the panels, but a
    change made without one (a tab drop with `stack`, a panel added or closed) leaves the stamps
    of the group's tabs as they were, and Dockview reads only the active tab's.
    It runs after every add, remove or move of a panel, and a load fires one add per panel, so
    after a load every new group gets the same numbers as its fresh stamps. Only a group whose
    floor differs from what was last set here is touched. */
function constrainGroups(): void {
  const d = dock;
  if (!d || d.api.groups.length === 0) return;
  const gap = d.gap();
  const tree = fromSerialized(d.api.toJSON(), gap);
  const floor = floorsFor(tree, minOf, gap);
  const ids = new Set(leavesOf(tree).map((l) => l.id));
  for (const g of d.api.groups) {
    if (!ids.has(g.id)) continue;
    const f = floor(g.id);
    const key = `${f.width}x${f.height}`;
    if (constrained.get(g) === key) continue;
    constrained.set(g, key);
    g.api.setConstraints({ minimumWidth: f.width, minimumHeight: f.height });
  }
}

/** A preset's layout, ready to load; null if there is none by that name (or it is broken). */
function presetJson(name: string): SerializedLayout | null {
  if (isBuiltInPreset(name)) {
    const d = need();
    return presetLayout(name, d.size(), known(), titleOf, d.gap(), minOf);
  }
  const p = userPresets.find((u) => u.name === name);
  if (!p) return null;
  const layoutJson = migrateLayout(p.layout);
  if (!validateLayout(layoutJson, known())) return null;
  try {
    return prepared(layoutJson);
  } catch {
    return null; // a layout the converters can't read is broken, as one that fails validation
  }
}

/** Each open panel's content root (Dockview's content element), for focusing it. */
const hosts = new Map<string, HTMLElement>();

/** The newest show; an older show's pending focus gives up when a newer one starts. */
let showToken = 0;

/** Puts the keyboard in panel `id`: its first `[data-autofocus]`, else its content root (made
    focusable with tabIndex -1). Only for a show the user asked for: not while they type in a field
    or the window is in the background, and never over a focus they moved since. Waits (up to about
    half a second) for the panel to draw and for a modal dialog, such as the palette that ran the
    show, to close. The focus is a script's, so a pointer-started show draws no focus ring
    (Chromium's :focus-visible rule). */
function focusPanel(id: string): void {
  const token = ++showToken;
  const modal = () => document.querySelector("dialog:modal");
  // the palette's own field doesn't count: the dialog is closing and gives focus back
  let from: Element | null = modal() ? null : document.activeElement;
  if (!document.hasFocus() || isTextEntry(from)) return;
  const attempt = (tries: number) => {
    if (token !== showToken) return;
    const host = hosts.get(id);
    const drawn =
      !!host?.isConnected && host.getClientRects().length > 0 && host.childElementCount > 0;
    if (from === null && !modal()) from = document.activeElement; // where the dialog put it back
    const now = document.activeElement;
    // moved by the user: not where it was, the page itself, a parked focus or the panel
    if (
      from !== null &&
      now !== from &&
      now !== document.body &&
      !isParkedFocus(now) &&
      !host?.contains(now)
    )
      return;
    if (host && drawn && !modal() && focusHost(host)) return;
    if (tries > 0) requestAnimationFrame(() => attempt(tries - 1));
  };
  attempt(30);
}

/** Puts the keyboard on the first `[data-autofocus]`, else the panel host itself. */
function focusHost(host: HTMLElement): boolean {
  const target = host.querySelector<HTMLElement>("[data-autofocus]") ?? host;
  target.focus({ preventScroll: true });
  return document.activeElement === target;
}

function renderPanel(panelId: string, el: HTMLElement, visibility: PanelVisibility): () => void {
  const def = getPanel(panelId);
  if (!def) return () => {};
  hosts.set(panelId, el);
  // names whose UI a press lands in (an extension's own: extension-host/user-action.ts)
  el.dataset.panelHost = panelId;
  // A rebuild restores focus directly to the new host, without going through focusHost.
  el.tabIndex = -1;
  // Without a name Chromium reads the entire panel.
  el.setAttribute("role", "group");
  el.setAttribute("aria-label", def.title);
  const root = createRoot(el);
  root.render(
    createElement(
      PanelVisibilityContext.Provider,
      { value: visibility },
      createElement(
        PanelErrorBoundary,
        { panelId, title: def.title },
        createElement(def.component, def.props ?? {}),
      ),
    ),
  );
  return () => {
    if (hosts.get(panelId) === el) hosts.delete(panelId);
    queueMicrotask(() => root.unmount());
  };
}

/** Called when a drop in a menu is focused or hovered (null: the menu closed). */
export type DropHover = (panelId: string, drop: Drop | null) => void;
const hoverListeners = new Set<DropHover>();
const hover = (panelId: string, drop: Drop | null) => {
  for (const cb of hoverListeners) cb(panelId, drop);
};

/** The dock as it is now, as a pure tree (Dockview's live layout, net sizes). */
function liveTree(): DockTree {
  const d = need();
  return fromSerialized(d.api.toJSON(), d.gap());
}

/** A tree's arrangement, to tell whether a plan was made on the dock as it is now: its groups,
    their tabs and the split sizes (to 1/10000), but not which tab is shown. */
function treeKey(t: DockTree): string {
  return JSON.stringify(t, (k, v: unknown) =>
    k === "active"
      ? undefined
      : k === "sizes"
        ? (v as number[]).map((f) => Math.round(f * 1e4))
        : v,
  );
}

/** The tree a drop makes from `tree`: a tab drop is planned here; a split carries its tree, made
    on the tree its menu or drag measured, which is checked by arrangement only: it takes the
    shown tabs from `tree` (#91). */
function droppedTree(tree: DockTree, panelId: string, drop: Drop): DockTree | null {
  return drop.k === "tab"
    ? planTab(tree, panelId, drop.group, drop.index)
    : keepShown(drop.plan, tree, panelId);
}

/** Where every group of the tree `drop` makes from `tree` will be (window coordinates), laid out
    with the floors it is loaded with; null when the drop makes nothing. */
function planOf(tree: DockTree, panelId: string, drop: Drop): (Plan & { shape: string }) | null {
  const d = need();
  const next = droppedTree(tree, panelId, drop);
  if (!next) return null;
  const gap = d.gap();
  const rects = layoutRects(next, d.area(), gap, floorsFor(next, minOf, gap));
  const boxes = leavesOf(next).map((l): Box => {
    const r = rects.get(l.id) ?? { x: 0, y: 0, w: 0, h: 0 };
    return { group: l.id, ...r, panels: [...l.tabs], moved: l.tabs.includes(panelId) };
  });
  const moved = boxes.find((b) => b.moved);
  if (!moved) return null;
  return { boxes, moved, signature: signature(boxes), shape: shape(next) };
}

/** Does `drop` to `panelId`: a tab drop stacks it at its index (Dockview's moveTo), unless it
    empties the panel's group or raises the target group's floor; those, and a split, load the
    planned tree through `toSerialized` with the floors it was drawn with, so the planner's tree is
    the one truth. (Dockview's own removal of an emptied group evens out the whole row or column,
    and its clamp to a raised minimum takes the px where it likes: neither is what the plan drew.)
    `base`, the tree the drop was planned on (a menu's, a drag's): when the dock is no longer
    that tree, nothing is done. A chip still drawn (a drop through `applyDrop` mid-drag) is
    taken away first, so no tab is moved over for it while the tabs move and are measured. Then
    the groups slide (a new group fades in), the moved panel's group is made active, its tab gets
    the keyboard focus when the move came from the keyboard (`via`), and the result sentence is
    announced. Returns where the moved tab is drawn now (for the ghost to fly to; null when it
    isn't drawn yet), or null when the drop can't be done. */
function doDrop(
  panelId: string,
  drop: Drop,
  via: MoveVia,
  base?: DockTree,
): { tab: { x: number; y: number } | null } | null {
  const d = need();
  const panel = d.api.getPanel(panelId);
  if (!panel) return null;
  const tree = liveTree();
  if (base && treeKey(base) !== treeKey(tree)) return null;
  const next = droppedTree(tree, panelId, drop);
  if (!next) return null;
  const from = panel.group.id;
  // a chip still drawn (a drag's, when this comes through applyDrop) has moved tabs over by a
  // transform: give the room back first, so the tabs move from, and are measured at, their own
  // places (the drag's end and a menu's close have already taken theirs away)
  ov().dropChip();
  const before = d.rectsByPanel();
  const gap = d.gap();
  const floors = floorsFor(next, minOf, gap);
  // a tab drop that leaves its group empty closes the group, and one that raises the target's
  // floor makes Dockview clamp: either way the px must go where the plan put them, so it is
  // loaded like a split
  const emptied = drop.k === "tab" && drop.group !== from && panel.group.panels.length === 1;
  const raised = (g: string) => {
    const was = floorOf(tree, g, minOf, gap);
    const now = floors(g);
    return now.width > was.width || now.height > was.height;
  };
  if (drop.k === "tab" && !emptied && !raised(drop.group)) {
    if (!d.stack(panelId, drop.group, drop.index)) return null;
    // stack is not a load: the target group keeps its old minimum. The microtask after the move
    // would do this too; here it runs before slideFrom reads the rects, so a clamp is part of
    // the slide.
    constrainGroups();
  } else {
    load(
      toSerialized(
        next,
        d.size(),
        gap,
        d.api.toJSON().panels,
        floors,
        drop.k === "tab" ? drop.group : drop.newId,
      ),
    );
  }
  d.api.getPanel(panelId)?.api.setActive();
  // read before the slide puts its start transform on the group
  const tabEl = d.el.querySelector(`.k-tab[data-panel="${CSS.escape(panelId)}"]`);
  const r = tabEl?.getBoundingClientRect();
  const fresh = drop.k === "split" && drop.newId !== from ? drop.newId : undefined;
  d.slideFrom(before, panelId, fresh);
  // the owner's Space rule: a move made with the keyboard leaves the keyboard on the moved tab
  // (its keys and ring); after one made with the pointer no tab takes it, so Space still plays
  if (via === "keyboard") focusTab(d.el, panelId);
  ov().announce(describe(tree, panelId, drop, titleOf));
  return { tab: r && r.width > 0 ? { x: r.left, y: r.top } : null };
}

/** A modal dialog (Settings, a prompt) is over the dock: its Ctrl shortcuts still run, but the
    dock behind it is not the user's to change then. The command palette doesn't count: it runs
    its command as it closes (`moveShownTab` waits for it). */
function modalOverDock(): boolean {
  const m = document.querySelector("dialog:modal");
  return !!m && !m.querySelector("[data-palette]");
}

/** Move tab left / right's move (#87): the shown tab of the group holding the keyboard (a tab or
    the panel in it), else of the active group, one place `dir`; null when it is at that end, alone,
    a group is maximised (the move chooser's rule) or a tab is being dragged. */
function shownTabMove(dir: -1 | 1): { panelId: string; drop: Drop } | null {
  const d = dock;
  if (!d || dragging || d.api.hasMaximizedGroup() || modalOverDock()) return null;
  const a = document.activeElement;
  const held = a && d.el.contains(a) ? d.api.groups.find((g) => g.element.contains(a)) : undefined;
  const gid = (held ?? d.api.activeGroup)?.id;
  return gid === undefined ? null : shownTabStep(liveTree(), gid, dir);
}

/** How a move was made: with the pointer (a drop, a menu item clicked) or the keyboard. Only a
    keyboard move puts the keyboard on the moved tab (the owner's Space rule). */
export type MoveVia = "pointer" | "keyboard";

/** The drag's window: geometry and effects for drag.ts's state machine. */
function dragDeps(): DragDeps {
  let lifted: HTMLElement | null = null;
  let measured: DockTree | undefined;
  return {
    begin(panelId, tabEl) {
      const d = need();
      dragging = panelId;
      menuWatch?.();
      menuHost?.root.render(null);
      document.body.classList.add("k-dragging");
      // the kit hides the toasts for the length of the drag (visibility only, kit.css)
      document.body.toggleAttribute("data-dragging", true);
      tabEl.classList.add("is-lifted");
      lifted = tabEl;
      const gap = d.gap();
      const tab = tabEl.getBoundingClientRect();
      const strips = d.strips();
      dragStrips = new Map(strips.map((st) => [st.group, st]));
      measured = liveTree();
      return {
        dock: d.area(),
        tree: measured,
        gap,
        edgeHit: edgeHit(d),
        strips,
        minOf,
        tab: { w: tab.width, h: tab.height },
        viewport: { w: innerWidth, h: innerHeight },
      };
    },
    title: titleOf,
    isMaximized: () => need().api.hasMaximizedGroup(),
    render: (v) => ov().render(v),
    end(e) {
      // the overlay as it is: none when the dock is being torn down (`unmount` disposes it
      // first, and nothing here may make a new one or render into React mid-teardown)
      const o = overlay;
      // the chip's room goes first: the tabs it moved over must be back at their places before
      // the drop moves them or the ghost's way home (a cancel's too) is measured
      o?.dropChip();
      document.body.classList.remove("k-dragging");
      document.body.toggleAttribute("data-dragging", false);
      lifted?.classList.remove("is-lifted");
      lifted = null;
      dragging = null;
      // on apply, what was drawn is done and the ghost flies to the moved tab; if it can no
      // longer be done, it flies back home instead
      const done = e.kind === "apply" ? doDrop(e.panelId, e.drop, "pointer", measured) : null;
      measured = undefined;
      if (done) {
        if (done.tab) ov().snapBack(done.tab);
        else ov().render(null);
        return;
      }
      if (!o) return;
      const tab = dock?.el.querySelector(`.k-tab[data-panel="${CSS.escape(e.panelId)}"]`);
      const r = tab?.getBoundingClientRect();
      o.snapBack(r ? { x: r.left, y: r.top } : null);
    },
    listen(h) {
      const key = (e: KeyboardEvent) => {
        if (e.key === "Escape") e.preventDefault();
        h.key(e);
      };
      // the dock is the main window's: its drag is heard there
      const main = mainWindow();
      main.addEventListener("pointermove", h.move);
      main.addEventListener("pointerup", h.up);
      main.addEventListener("pointercancel", h.cancel);
      main.addEventListener("keydown", key, true);
      main.addEventListener("blur", h.blur);
      // a layout change (Ctrl+B, a preset, a command) or a resize makes the measured boxes stale;
      // the drop's own change comes after this unsubscribes
      const offLayout = need().api.onDidLayoutChange(() => h.changed());
      const resize = () => h.changed();
      main.addEventListener("resize", resize);
      return () => {
        offLayout.dispose();
        main.removeEventListener("resize", resize);
        main.removeEventListener("pointermove", h.move);
        main.removeEventListener("pointerup", h.up);
        main.removeEventListener("pointercancel", h.cancel);
        main.removeEventListener("keydown", key, true);
        main.removeEventListener("blur", h.blur);
      };
    },
  };
}

/** What the open chooser previews on: the dock as it was when the chooser opened (the drops it
    lists were planned on it), with the strips and the moved tab's size for a tab drop's chip. */
let menuGeo: DragGeometry | null = null;

/** A drop in a menu is focused or hovered: draw it as the drag would, without bands or tracks
    (null: hide it). */
function previewHovered(panelId: string, drop: Drop | null): void {
  if (drag && drag.state().kind !== "idle") return;
  const v = drop && menuGeo ? dropView(menuGeo, panelId, drop, titleOf(panelId)) : null;
  if (!v) {
    overlay?.render(null);
    return;
  }
  // still: moving between items jumps the marks (no slide, no morphing bar)
  ov().render({ ...EMPTY_VIEW, ...v, still: true });
}

/** The planner's inputs for the dock now. */
function targetDeps(): TargetDeps {
  const d = need();
  return { area: d.area(), gap: d.gap(), minOf, titleOf };
}

/** The chooser's two steps for `panelId`, on `tree` (the dock as it is now). */
function stepsOf(panelId: string, tree: DockTree): MoveStep[] {
  if (!need().api.getPanel(panelId)) return [];
  return moveSteps(tree, panelId, targetDeps());
}

/** Step one: "In This Group…" (a reorder, when the group has another tab), "Tab with …" for
    each other group, then "Next to …" for each other open panel;
    choosing one opens step two at the same place. An entry with nothing there is disabled. */
function moveEntries(panelId: string, at: { x: number; y: number }): (TabMenuItem | "separator")[] {
  // a maximised group hides every other: nothing on screen to move next to, as the drag refuses
  if (need().api.hasMaximizedGroup()) return [];
  const base = liveTree();
  const steps = stepsOf(panelId, base);
  const entry = (st: MoveStep): TabMenuItem => ({
    id: st.id,
    label: st.label,
    enabled: st.items.length > 0,
    run: () => openChooser(panelId, st, at, base),
  });
  const tabs = steps.filter((st) => st.kind === "tab").map(entry);
  const next = steps.filter((st) => st.kind === "next").map(entry);
  return [...tabs, ...(tabs.length && next.length ? ["separator" as const] : []), ...next];
}

/** The tab's right-click menu: the move entries, then maximise and close. */
function tabMenuItems(
  panelId: string,
  at: { x: number; y: number },
): (TabMenuItem | "separator")[] {
  const d = need();
  const panel = d.api.getPanel(panelId);
  if (!panel) return [];
  const group = panel.group;
  const moves = moveEntries(panelId, at);
  const maximized = group.api.isMaximized();
  return [
    ...moves,
    ...(moves.length ? ["separator" as const] : []),
    {
      label: maximized ? t("layout.tab.restore") : t("layout.tab.maximize"),
      enabled: d.api.groups.length > 1 || maximized,
      run: () => (maximized ? layout.restore() : layout.maximize(panelId)),
      shortcut: t("layout.tab.doubleClick"),
    },
    {
      label: t("layout.tab.closeItem"),
      enabled: true,
      run: () => layout.closePanel(panelId),
      shortcut: formatShortcut("Delete"),
    },
    {
      label: t("command.layout.closeOthers"),
      enabled: group.panels.length > 1,
      // the command acts on the active panel: this tab's, made active first
      run: () => {
        panel.api.setActive();
        void runCommand("layout.closeOthers");
      },
    },
  ];
}

/** Stops the open layout menu's watch of the layout and the window (null: no menu open). */
let menuWatch: (() => void) | null = null;

/** Shows a layout menu. A layout change (Ctrl+B, a preset, a panel opened or closed) or a window
    resize closes it, as it cancels a drag: its items were made for the layout it opened on. */
function showMenu(
  label: UiText<"aria">,
  at: { x: number; y: number },
  items: (TabMenuItem | "separator")[],
  panelId: string,
): void {
  if (!menuHost) return;
  menuWatch?.();
  const d = need();
  const opened = treeKey(liveTree());
  const close = () => {
    unwatch();
    menuHost?.root.render(null);
    hover(panelId, null);
  };
  // a change of the shown tab or the active group alone is not a layout change
  const onLayout = d.api.onDidLayoutChange(() => {
    if (dock && treeKey(liveTree()) !== opened) close();
  });
  const unwatch = () => {
    onLayout.dispose();
    mainWindow().removeEventListener("resize", close);
    if (menuWatch === unwatch) menuWatch = null;
  };
  // the dock's tab menu is the main window's
  mainWindow().addEventListener("resize", close);
  menuWatch = unwatch;
  menuHost.root.render(
    createElement(TabMenu, { key: `${label}:${Date.now()}`, at, label, items, onClose: close }),
  );
}

function openTabMenu(panelId: string, x: number, y: number): void {
  const at = { x, y };
  showMenu(
    t("layout.tab.menu", { panel: userText(titleOf(panelId)) }),
    at,
    tabMenuItems(panelId, at),
    panelId,
  );
}

/** Step two: the drops of one step-one entry, planned on `base`. Focusing or hovering one draws
    it; choosing it does it (nothing when the dock is no longer `base`), and only a choice made
    with the keyboard leaves the keyboard on the moved tab. */
function openChooser(
  panelId: string,
  step: MoveStep,
  at: { x: number; y: number },
  base: DockTree,
): void {
  const d = need();
  // read once, before any preview makes room in a strip (a later read would see tabs moved)
  const strips = d.strips();
  dragStrips = new Map(strips.map((st) => [st.group, st]));
  const tab = d.el.querySelector(`.k-tab[data-panel="${CSS.escape(panelId)}"]`);
  const r = tab?.getBoundingClientRect();
  menuGeo = {
    dock: d.area(),
    tree: base,
    gap: d.gap(),
    edgeHit: edgeHit(d),
    strips,
    touch: false,
    minOf,
    tab: { w: r?.width ?? 0, h: r?.height ?? 0 },
    viewport: { w: innerWidth, h: innerHeight },
  };
  const items = step.items.map(
    (t, i): TabMenuItem => ({
      id: `${step.id}:${i}`,
      label: t.label,
      enabled: true,
      run: () => {
        doDrop(panelId, t.drop, lastModality() === "keyboard" ? "keyboard" : "pointer", base);
      },
      hover: () => hover(panelId, t.drop),
    }),
  );
  showMenu(step.chooser, at, items, panelId);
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
  // Output opens as a tab beside the Timeline, not as a new row.
  const timeline = def.defaultPlacement === "bottom" ? d.api.getPanel("timeline") : undefined;
  if (timeline) {
    d.api.addPanel({ ...base, position: { referencePanel: timeline } });
    return;
  }
  const direction = { left: "left", right: "right", bottom: "below" } as const;
  const p = d.api.addPanel({ ...base, position: { direction: direction[def.defaultPlacement] } });
  if (def.defaultPlacement === "bottom") p.group.api.setSize({ height: Math.round(height * 0.3) });
  else p.group.api.setSize({ width: Math.round(width * 0.22) });
}

/** Puts keyboard focus on a panel's tab (a rebuilt dock loses it): on the tab cell, where Tab
    puts it, so the tab's keys and its inset ring apply; retries on the next frame when the
    rebuilt tab is not in the DOM yet. */
function focusTab(el: HTMLElement, panelId: string, retry = true): void {
  const tab = el
    .querySelector<HTMLElement>(`.k-tab[data-panel="${CSS.escape(panelId)}"]`)
    ?.closest<HTMLElement>(".dv-tab");
  if (!tab) {
    if (retry) requestAnimationFrame(() => focusTab(el, panelId, false));
    return;
  }
  tab.focus({ preventScroll: true });
}

/**
 * Dockview's `toJSON()` holds fields set to `undefined`, which a JSON file drops. The saved form is
 * plain JSON, so what is written is what comes back (main refuses anything else).
 */
export function plainLayout(l: SerializedLayout): SerializedLayout {
  return JSON.parse(JSON.stringify(l)) as SerializedLayout;
}

export const layout = {
  /** Creates the dock in `el` (once). */
  mount(el: HTMLElement): void {
    if (dock) return;
    dock = new Dock(el, {
      render: renderPanel,
      tabs: {
        menu: openTabMenu,
        press: (e, panelId, tabEl) => drag?.press(e, panelId, tabEl),
        slot: tabBadgeOf,
        onSlotsChange: subscribePanels,
      },
    });
    drag = createDragMachine(dragDeps());
    hoverListeners.add(previewHovered);
    // a panel unregistered at run time closes if it is open
    const d = dock;
    // a panel added, closed or moved without a load, or a registry change: the groups' minimums follow (once per task)
    let queued = false;
    const later = () => {
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        constrainGroups();
      });
    };
    offPanels = subscribePanels(() => {
      const ids = new Set(known());
      for (const p of [...d.api.panels]) if (!ids.has(p.id)) p.api.close();
      later(); // `minOf` reads the registry at call time
    });
    dock.api.onDidLayoutChange(() => {
      for (const cb of changeListeners) cb();
    });
    dock.api.onDidLayoutChange(fireScreen);
    dock.api.onDidActivePanelChange(fireScreen);
    dock.api.onDidMaximizedGroupChange(fireScreen);
    dock.api.onDidAddPanel(fireScreen);
    dock.api.onDidRemovePanel(fireScreen);
    dock.api.onDidMovePanel(fireScreen);
    dock.api.onDidAddPanel(later);
    dock.api.onDidRemovePanel(later);
    dock.api.onDidMovePanel(later);
    const host = document.createElement("div");
    host.className = "k-layout-layer";
    document.body.append(host);
    menuHost = { el: host, root: createRoot(host) };
  },

  /** Tears the dock down (tests, hot reload). */
  unmount(): void {
    // This runs in the Dock's effect cleanup, inside React's commit: nothing here may flush a
    // render or unmount a React root synchronously (React warns of both, and the root's unmount
    // could race the commit). So the overlay is let go before the drag ends (the drag's end then
    // skips its chip drop, a flushSync, and its snap-back), and its root and the menu host's are
    // unmounted in a microtask, as the panel hosts are.
    const o = overlay;
    overlay = null;
    drag?.cancel("blur");
    drag = null;
    offPanels?.();
    offPanels = null;
    hoverListeners.delete(previewHovered);
    menuWatch?.();
    const m = menuHost;
    menuHost = null;
    queueMicrotask(() => {
      o?.dispose();
      m?.root.unmount();
      m?.el.remove();
    });
    dock?.dispose();
    dock = null;
    covering = null;
    screenListeners.clear();
    // no dock: every panel is off screen now (the registries' listeners outlive the dock)
    screenChanged();
  },

  /** Opens the move chooser for `panelId` (default: the panel whose tab has the keyboard, else
      the active one) below its tab; nothing while a group is maximised. */
  openMoveChooser(panelId?: string): void {
    // run from the palette, the palette is still closing: wait for it to give focus back, so the
    // tab the keyboard was on is the one moved
    const go = (tries: number) => {
      const d = dock;
      if (!d) return;
      if (document.querySelector("dialog:modal") && tries > 0) {
        requestAnimationFrame(() => go(tries - 1));
        return;
      }
      if (d.api.hasMaximizedGroup()) return; // nothing on screen to move next to
      const focused = document.activeElement
        ?.closest(".dv-tab")
        ?.querySelector<HTMLElement>(".k-tab");
      const fromFocus = focused && d.el.contains(focused) ? focused.dataset.panel : undefined;
      const id = panelId ?? fromFocus ?? d.api.activePanel?.id;
      const tab = id && d.el.querySelector(`.k-tab[data-panel="${CSS.escape(id)}"]`);
      if (!id || !tab) return;
      const r = tab.getBoundingClientRect();
      const at = { x: r.left, y: r.bottom };
      showMenu(
        t("layout.chooser.move", { panel: userText(titleOf(id)) }),
        at,
        moveEntries(id, at),
        id,
      );
    };
    go(30);
  },

  /** Puts the keyboard in the active panel, as showing it does; false when none is shown or can
      take it (no project: the dock is inert). Where a closing dialog sends the keyboard when what
      opened it is gone. */
  focusActivePanel(): boolean {
    if (coveringPanel() !== null) {
      const first = coveringBody && visibleStops(coveringBody)[0];
      first?.focus({ preventScroll: true });
      return !!first && first.ownerDocument.activeElement === first;
    }
    const id = dock?.api.activePanel?.id;
    const host = id ? hosts.get(id) : undefined;
    if (!host?.isConnected || host.getClientRects().length === 0) return false;
    return focusHost(host);
  },

  /** Can Move tab left (-1) / right (+1) move a shown tab now? */
  canMoveShownTab(dir: -1 | 1): boolean {
    return shownTabMove(dir) !== null;
  },

  /** Move tab left (-1) / right (+1): the focused group's shown tab one place, through the drop
      path (`doDrop`: the slide, the announcement, the saved layout). The keyboard stays on the
      moved tab when it was on a tab; otherwise it stays where it was. Run from the palette, it
      waits for the palette to close and give focus back first; behind any other modal dialog it
      is off, and a dialog still open after the wait leaves the dock alone. */
  moveShownTab(dir: -1 | 1): void {
    const go = (tries: number) => {
      const d = dock;
      if (!d) return;
      if (document.querySelector("dialog:modal")) {
        // the palette still closing; one that stays (or another dialog) leaves the dock alone
        if (tries > 0) requestAnimationFrame(() => go(tries - 1));
        return;
      }
      const m = shownTabMove(dir);
      if (!m) return;
      const a = document.activeElement;
      const onTab = !!a && d.el.contains(a) && !!a.closest(".dv-tab");
      doDrop(m.panelId, m.drop, onTab ? "keyboard" : "pointer");
    };
    go(30);
  },

  /** A group is maximised (the others are hidden): no move can be offered. */
  hasMaximized(): boolean {
    return !!dock?.api.hasMaximizedGroup();
  },

  /** Subscribes to the drops focused or hovered in the menus (the overlay draws them). */
  onDropHover(cb: DropHover): () => void {
    hoverListeners.add(cb);
    return () => hoverListeners.delete(cb);
  },

  /**
   * True while the panel is open and its content is actually showing: not a background tab, not
   * in a group hidden behind a maximized one (focus mode closes the other panels, so they are
   * simply not open). Read fresh from the dock each time. A covering panel (setCovering) is the
   * only one on screen.
   */
  isPanelOnScreen(id: string): boolean {
    if (!dock) return false;
    const p = dock.api.getPanel(id);
    if (!p) return false;
    const full = coveringPanel();
    if (full !== null) return id === full;
    const away = dock.api.hasMaximizedGroup() && !p.group.api.isMaximized();
    return !away && p.api.isVisible && p.group.api.isVisible;
  },

  coveringPanel,

  /** Ref for the panel's portal. The dock host underneath it is inert. */
  mountCoveringBody(body: HTMLElement | null) {
    if (!body) return;
    coveringBody = body;
    body.ownerDocument.addEventListener("keydown", wrapTab);
    return () => {
      if (coveringBody === body) coveringBody = null;
      // A replacement may already be using the same document listener.
      if (coveringBody?.ownerDocument === body.ownerDocument) return;
      body.ownerDocument.removeEventListener("keydown", wrapTab);
    };
  },

  /** A panel covers the whole window (Preview fullscreen) until `setCovering(null)`: only it
      counts as on screen meanwhile, whatever its dock tab says. */
  setCovering(panelId: string | null): void {
    if (covering === panelId) return;
    covering = panelId;
    fireScreen();
  },

  /** Subscribes to changes that may flip any panel's on-screen state (tab shown, maximize,
      panel opened, closed or moved, layout loaded). */
  onScreenChange(cb: () => void): () => void {
    screenListeners.add(cb);
    return () => screenListeners.delete(cb);
  },

  /** Ids of the panels open now. */
  openPanels(): string[] {
    return dock ? dock.api.panels.map((p) => p.id) : [];
  },

  /** Shows the panel (adding it at its default place when it is closed) and puts the keyboard in
      it: its `[data-autofocus]`, else its content. `window.show.<id>` runs this. */
  showPanel(id: string): void {
    const d = need();
    if (!d.api.getPanel(id)) addAtDefault(id);
    const p = d.api.getPanel(id);
    if (!p) return;
    if (d.api.hasMaximizedGroup() && !p.group.api.isMaximized()) d.api.exitMaximizedGroup();
    p.api.setActive();
    focusPanel(id);
  },

  closePanel(id: string): void {
    need().api.getPanel(id)?.api.close();
  },

  /** Whether the active panel's group has other tabs for Close Others to close. */
  canCloseOthers(): boolean {
    return (dock?.api.activePanel?.group.panels.length ?? 0) > 1;
  },

  /** Close Others: every other tab of the active panel's group closes; it stays. */
  closeOthers(): void {
    const keep = dock?.api.activePanel;
    if (!keep) return;
    for (const p of [...keep.group.panels]) if (p !== keep) p.api.close();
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
    commandStatesChanged(); // Focus Mode's check may have gone off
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
    const entry = { name: n, layout: plainLayout(need().api.toJSON()) };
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

  /** True while Ctrl+B's Focus layout is on (Ctrl+B again goes back): Focus Mode's check. */
  inFocusMode(): boolean {
    return beforeFocus !== null;
  },

  /** Ctrl+B: switch to Focus, or back to the layout from before it. */
  toggleFocus(): void {
    const d = need();
    if (beforeFocus) {
      const back = beforeFocus;
      beforeFocus = null;
      if (validateLayout(back, known())) load(prepared(back));
      commandStatesChanged();
      return;
    }
    const was = d.api.toJSON();
    const j = presetJson("Focus");
    if (!j) return;
    load(j);
    beforeFocus = was;
    commandStatesChanged(); // once, with Focus Mode on (applyPreset would say it with it off)
  },

  /** The current layout as plain JSON: what the state file stores and gives back. */
  serialize(): SerializedLayout {
    return plainLayout(need().api.toJSON());
  },

  /** Restores a saved layout, or the Edit preset when there is none. Anything invalid also gets
      the Edit preset, plus a one-line notice to show. */
  restoreOrDefault(savedRaw: unknown): { notice?: UiText<"toast"> } {
    if (savedRaw === undefined || savedRaw === null) {
      layout.reset();
      return {};
    }
    const saved = migrateLayout(savedRaw); // a layout saved under an old panel id still loads
    if (validateLayout(saved, known())) {
      try {
        load(prepared(saved));
        // Dockview clears the layout when its own check fails; treat that as broken too.
        if (need().api.panels.length > 0) return {};
      } catch {
        // falls through to the default
      }
    }
    layout.reset();
    return { notice: t("layout.restore.failed", { preset: t("layout.preset.edit") }) };
  },

  onChange(cb: () => void): () => void {
    changeListeners.add(cb);
    return () => changeListeners.delete(cb);
  },

  /** What `drop` would do to `panelId`: every group's planned box; null when it makes nothing.
      The drag draws its slot from the same plan. */
  previewDrop(panelId: string, drop: Drop): Plan | null {
    if (!need().api.getPanel(panelId)) return null;
    const p = planOf(liveTree(), panelId, drop);
    return p && { boxes: p.boxes, moved: p.moved, signature: p.signature };
  },

  /** Does exactly what `previewDrop` planned, then slides the panels into place, makes the moved
      panel's group active (its tab takes the keyboard only `via` the keyboard) and announces the
      result. */
  applyDrop(panelId: string, drop: Drop, via: MoveVia = "pointer"): boolean {
    return doDrop(panelId, drop, via) !== null;
  },

  /** Every drop the planner can make for `panelId` now, each with its words: exactly what the
      drag can reach (the tab menu and Move panel… list them in two steps). */
  targets(panelId: string): DropTarget[] {
    if (!need().api.getPanel(panelId)) return [];
    return dropTargets(liveTree(), panelId, targetDeps());
  },
};

// The registries' on-screen answer (value homes, panel-bound commands) is the layout's.
setOnScreenQuery((id) => layout.isPanelOnScreen(id));

/** For the integration tests only (on `window.__kineticLayout` with the rest). */
export const layoutTestHooks = {
  /** The drop a release would make now, while a panel is dragged (null otherwise, or over
      nothing): what was drawn is what lands. */
  pendingDrop(): { panelId: string; drop: Drop } | null {
    const st = drag?.state();
    if (!dragging || st?.kind !== "dragging") return null;
    const t = st.target;
    if (t.k === "tab")
      return { panelId: dragging, drop: { k: "tab", group: t.group, index: t.index } };
    if (t.k === "seam" && t.at === "split")
      return {
        panelId: dragging,
        drop: { k: "split", plan: t.plan, newId: t.newId, cand: t.cand },
      };
    return null;
  },
};

export type Layout = typeof layout;
