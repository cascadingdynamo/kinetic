/**
 * The layout API behind index.ts (the only file other UI code imports from layout/). Everything
 * Dockview-specific stays behind it (see dockview-adapter.ts), so the docking library can be
 * swapped by rewriting the inside and keeping these functions.
 */
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { lastInputWasKeyboard } from "../look/kit/Menu.js";
import { PanelErrorBoundary } from "../panels/PanelErrorBoundary.js";
import { getPanel, getPanels, minOf, subscribePanels, tabBadgeOf } from "../panels/registry.js";
import { type PanelVisibility, PanelVisibilityContext } from "../panels/visibility.js";
import {
  type DockSide,
  type DockTree,
  floorsFor,
  fromSerialized,
  layoutRects,
  leavesOf,
  loadable,
  type SerializedLayout,
  shape,
  toSerialized,
} from "./dock-tree.js";
import { type Box, Dock, type StripBox } from "./dockview-adapter.js";
import {
  aftersOf,
  createDragMachine,
  type DragDeps,
  type DragMachine,
  freshId,
  type SlotEdge,
} from "./drag.js";
import { createOverlay, type DrawnView, EMPTY_VIEW, type Overlay } from "./Overlay.js";
import { BUILT_IN_PRESETS, isBuiltInPreset, presetLayout } from "./presets.js";
import { type Drop, describe, planSplit, planTab, seamLines } from "./seams.js";
import { TabMenu, type TabMenuItem } from "./TabMenu.js";
import { migrateLayout, validateLayout } from "./validate.js";

export type { SerializedLayout } from "./dock-tree.js";
export type { Drop } from "./seams.js";
export { BUILT_IN_PRESETS, validateLayout };

type Side = DockSide;
type Scope = "panel" | "span";

/* The tab menu's choices (until Task 11 builds the menus from the seam planner): stack with a
   panel, a new column or row beside it, or one spanning that whole edge. */
type ChoiceKey = "stack" | Side | `${Side}-span`;
interface Choice {
  k: ChoiceKey;
  side?: Side;
  scope?: Scope;
}
const MENU_CHOICES: readonly Choice[] = [
  { k: "stack" },
  { k: "left", side: "left", scope: "panel" },
  { k: "right", side: "right", scope: "panel" },
  { k: "top", side: "top", scope: "panel" },
  { k: "bottom", side: "bottom", scope: "panel" },
  { k: "left-span", side: "left", scope: "span" },
  { k: "right-span", side: "right", scope: "span" },
  { k: "top-span", side: "top", scope: "span" },
  { k: "bottom-span", side: "bottom", scope: "span" },
];

/** Where to put a panel: a menu choice, aimed at a group (default: the panel's own group).
    For "stack", `index` is the tab slot (default: last). */
export type LayoutChoice = Pick<Choice, "k" | "side" | "scope"> & {
  group?: string;
  index?: number;
};

/** A drop's result, laid out on the pure tree before anything moves: where every group will be
    (window coordinates), with the same floors the dock is loaded with. */
export interface Plan {
  boxes: Box[];
  /** the box of the group the moved panel ends up in */
  moved: Box;
  signature: string;
}

/** A menu choice with its planned result and words (the tab menu's, until Task 11). */
interface PlannedChoice {
  choice: Choice;
  plan: Plan;
  label: string;
}

export interface UserPreset {
  name: string;
  layout: unknown;
}

export const RESTORE_NOTICE = "Your saved layout couldn't be read, so the Edit layout is back.";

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

/** Replaces the real layout with `j` (already validated, and from `prepared`). */
function load(j: SerializedLayout): void {
  const d = need();
  if (d.api.hasMaximizedGroup()) d.api.exitMaximizedGroup();
  d.api.fromJSON(j);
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

/** A text field or editable text: a show from code must not pull the keyboard out of it. (The
    same test as the command registry's shortcut guard.) */
function isTyping(el: Element | null): boolean {
  return (
    !!el &&
    (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || (el as HTMLElement).isContentEditable)
  );
}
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
  if (!document.hasFocus() || isTyping(from)) return;
  const attempt = (tries: number) => {
    if (token !== showToken) return;
    const host = hosts.get(id);
    const drawn =
      !!host?.isConnected && host.getClientRects().length > 0 && host.childElementCount > 0;
    if (from === null && !modal()) from = document.activeElement; // where the dialog put it back
    const now = document.activeElement;
    if (from !== null && now !== from && now !== document.body && !host?.contains(now)) return;
    if (host && drawn && !modal()) {
      const target = host.querySelector<HTMLElement>("[data-autofocus]") ?? host;
      if (target === host && !host.hasAttribute("tabindex")) host.tabIndex = -1;
      target.focus({ preventScroll: true });
      if (document.activeElement === target) return;
    }
    if (tries > 0) requestAnimationFrame(() => attempt(tries - 1));
  };
  attempt(30);
}

function renderPanel(panelId: string, el: HTMLElement, visibility: PanelVisibility): () => void {
  const def = getPanel(panelId);
  if (!def) return () => {};
  hosts.set(panelId, el);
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

/** Called when a move choice in a menu is hovered or focused (null: the menu closed). */
export type ChoiceHover = (panelId: string, choice: LayoutChoice | null) => void;
const hoverListeners = new Set<ChoiceHover>();
/** A compass choice aimed at `group`. */
const aim = (c: Choice, group: string): LayoutChoice => ({
  k: c.k,
  ...(c.side ? { side: c.side } : {}),
  ...(c.scope ? { scope: c.scope } : {}),
  group,
});
const hover = (panelId: string, choice: LayoutChoice | null) => {
  for (const cb of hoverListeners) cb(panelId, choice);
};

const CREATE_LABEL: Record<Side, string> = {
  left: "New column left",
  right: "New column right",
  top: "New row above",
  bottom: "New row below",
};
const SPAN_LABEL: Record<Side, [full: string, partial: string]> = {
  left: ["Full-height column left", "Tall column left"],
  right: ["Full-height column right", "Tall column right"],
  top: ["Full-width row above", "Wide row above"],
  bottom: ["Full-width row below", "Wide row below"],
};

/** The choices the tab menu offers for dropping `panelId` on group `group` (stacking with
    `targetTitle`): each that the planner makes, minus results equal to an earlier one, each with
    its plan and its words. */
function plannedChoices(panelId: string, group: string, targetTitle: string): PlannedChoice[] {
  const tree = liveTree();
  const seen = new Set<string>();
  const out: PlannedChoice[] = [];
  // a plain row or column that makes the same layout as a span is listed once, as the span (the
  // wider drop, with the span's share); the menu keeps MENU_CHOICES' order
  const spansFirst = [...MENU_CHOICES].sort(
    (x, y) => Number(y.scope === "span") - Number(x.scope === "span"),
  );
  for (const c of spansFirst) {
    // a span that covers only the group itself is the plain choice
    if (c.scope === "span" && c.side && spanGroups(tree, group, c.side).length < 2) continue;
    const drop = dropFor(tree, panelId, aim(c, group));
    const plan = drop && planOf(tree, panelId, drop);
    if (!drop || !plan || seen.has(plan.shape)) continue;
    seen.add(plan.shape);
    out.push({ choice: c, plan, label: choiceLabel(c, plan, targetTitle) });
  }
  return out.sort((x, y) => MENU_CHOICES.indexOf(x.choice) - MENU_CHOICES.indexOf(y.choice));
}

/** Words for a choice (interim until Task 11, which words every target with `menuLabel`). */
function choiceLabel(c: Pick<Choice, "k" | "side" | "scope">, plan: Plan, target: string): string {
  if (c.k === "stack" || !c.side) return `Stack with ${target}`;
  if (c.scope !== "span") return CREATE_LABEL[c.side];
  const { width, height } = need().size();
  const m = plan.moved;
  const horizontal = c.side === "left" || c.side === "right";
  const full = horizontal ? m.h >= height - 2 : m.w >= width - 2;
  return SPAN_LABEL[c.side][full ? 0 : 1];
}

/** The choices the tab menu offers for moving `panelId` over `targetId`'s panel. */
export function choicesOver(
  panelId: string,
  targetId: string,
): { label: string; choice: LayoutChoice }[] {
  const d = need();
  const target = d.api.getPanel(targetId);
  if (!target || !d.api.getPanel(panelId) || panelId === targetId) return [];
  const group = target.group.id;
  return plannedChoices(panelId, group, target.title ?? targetId).map((p) => ({
    label: p.label,
    choice: aim(p.choice, group),
  }));
}

/** The dock as it is now, as a pure tree (Dockview's live layout, net sizes). */
function liveTree(): DockTree {
  const d = need();
  return fromSerialized(d.api.toJSON(), d.gap());
}

/** The tree a drop makes from `tree`: a tab drop is planned here, a split carries its tree. */
function droppedTree(tree: DockTree, panelId: string, drop: Drop): DockTree | null {
  return drop.k === "tab" ? planTab(tree, panelId, drop.group, drop.index) : drop.plan;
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

/** Which side of a split a side is on: "row" for left and right. */
const AXIS_OF: Record<Side, "row" | "col"> = {
  left: "row",
  right: "row",
  top: "col",
  bottom: "col",
};

/** The groups a span from group `groupId` toward `side` covers: the widest node whose `side`
    edge the group lies on (the whole dock when it is on the dock's edge). */
function spanGroups(tree: DockTree, groupId: string, side: Side): string[] {
  const path: DockTree[] = [];
  const find = (n: DockTree): boolean => {
    path.push(n);
    if (n.t === "leaf" ? n.id === groupId : n.kids.some(find)) return true;
    path.pop();
    return false;
  };
  if (!find(tree)) return [];
  const first = side === "left" || side === "top";
  let best = path.length - 1;
  for (let i = path.length - 2; i >= 0; i--) {
    const p = path[i] as Extract<DockTree, { t: "split" }>;
    const idx = p.kids.indexOf(path[i + 1] as DockTree);
    if (p.dir === AXIS_OF[side] && idx !== (first ? 0 : p.kids.length - 1)) break;
    best = i;
  }
  return leavesOf(path[best] as DockTree).map((l) => l.id);
}

/** Interim until Task 11 (whose menus list the planner's own targets): a menu choice as the
    drop the drag would make. A stack is a tab drop (last, or at `index`); a new column or row is
    the planner's split on the seam candidate that wraps the target group ("panel") or the widest
    node whose edge it lies on ("span"). Null when the planner refuses it, as the drag would. */
function dropFor(tree: DockTree, panelId: string, choice: LayoutChoice): Drop | null {
  const home = leavesOf(tree).find((l) => l.tabs.includes(panelId));
  if (!home) return null;
  const group = choice.group ?? home.id;
  if (choice.k === "stack") {
    const g = leavesOf(tree).find((l) => l.id === group);
    return g ? { k: "tab", group, index: choice.index ?? g.tabs.length } : null;
  }
  const { side, scope } = choice;
  if (!side || !scope) return null;
  const want = (scope === "span" ? spanGroups(tree, group, side) : [group]).sort().join();
  const d = need();
  const area = d.area();
  const gap = d.gap();
  for (const L of seamLines(tree, area, gap))
    for (const c of L.cands) {
      if (c.side !== side || [...c.W].sort().join() !== want) continue;
      const r = planSplit(tree, panelId, c, freshId(tree), area, gap, minOf);
      return r.plan ? { k: "split", plan: r.plan, newId: r.newId, cand: c } : null;
    }
  return null;
}

/** Does `drop` to `panelId`: a tab drop stacks it at its index (Dockview's moveTo), a split loads
    the planned tree through `toSerialized` with the floors it was drawn with. Then the groups
    slide (a new group fades in), the moved panel's group is made active, its tab gets the keyboard
    focus when the move came from the keyboard (`via`), and the result sentence is
    announced. Returns where the moved tab is drawn now (for the ghost to fly to; null when it
    isn't drawn yet), or null when the drop can't be done. */
function doDrop(
  panelId: string,
  drop: Drop,
  via: MoveVia,
): { tab: { x: number; y: number } | null } | null {
  const d = need();
  const panel = d.api.getPanel(panelId);
  if (!panel) return null;
  const tree = liveTree();
  const next = droppedTree(tree, panelId, drop);
  if (!next) return null;
  const from = panel.group.id;
  const before = d.rectsByPanel();
  if (drop.k === "tab") {
    if (!d.stack(panelId, drop.group, drop.index)) return null;
    // stack is not a load: the target group keeps its old minimum. The microtask after the move
    // would do this too; here it runs before slideFrom reads the rects, so a clamp is part of
    // the slide.
    constrainGroups();
  } else {
    const gap = d.gap();
    load(
      toSerialized(
        next,
        d.size(),
        gap,
        d.api.toJSON().panels,
        floorsFor(next, minOf, gap),
        drop.newId,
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

/** How a move was made: with the pointer (a drop, a menu item clicked) or the keyboard. Only a
    keyboard move puts the keyboard on the moved tab (the owner's Space rule). */
export type MoveVia = "pointer" | "keyboard";

/** The drag's window: geometry and effects for drag.ts's state machine. */
function dragDeps(): DragDeps {
  let lifted: HTMLElement | null = null;
  return {
    begin(panelId, tabEl) {
      const d = need();
      dragging = panelId;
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
      return {
        dock: d.area(),
        tree: liveTree(),
        gap,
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
      document.body.classList.remove("k-dragging");
      document.body.toggleAttribute("data-dragging", false);
      lifted?.classList.remove("is-lifted");
      lifted = null;
      dragging = null;
      // on apply, what was drawn is done and the ghost flies to the moved tab; if it can no
      // longer be done, it flies back home instead
      const done = e.kind === "apply" ? doDrop(e.panelId, e.drop, "pointer") : null;
      if (done) {
        if (done.tab) ov().snapBack(done.tab);
        else ov().render(null);
        return;
      }
      const tab = dock?.el.querySelector(`.k-tab[data-panel="${CSS.escape(e.panelId)}"]`);
      const r = tab?.getBoundingClientRect();
      ov().snapBack(r ? { x: r.left, y: r.top } : null);
    },
    listen(h) {
      const key = (e: KeyboardEvent) => {
        if (e.key === "Escape") e.preventDefault();
        h.key(e);
      };
      addEventListener("pointermove", h.move);
      addEventListener("pointerup", h.up);
      addEventListener("pointercancel", h.cancel);
      addEventListener("keydown", key, true);
      addEventListener("blur", h.blur);
      // a layout change (Ctrl+B, a preset, a command) or a resize makes the measured boxes stale;
      // the drop's own change comes after this unsubscribes
      const offLayout = need().api.onDidLayoutChange(() => h.changed());
      const resize = () => h.changed();
      addEventListener("resize", resize);
      return () => {
        offLayout.dispose();
        removeEventListener("resize", resize);
        removeEventListener("pointermove", h.move);
        removeEventListener("pointerup", h.up);
        removeEventListener("pointercancel", h.cancel);
        removeEventListener("keydown", key, true);
        removeEventListener("blur", h.blur);
      };
    },
  };
}

/** A menu choice is hovered: show its result in the drag overlay (null: hide it). */
function previewHovered(panelId: string, choice: LayoutChoice | null): void {
  if (drag && drag.state().kind !== "idle") return;
  const plan = choice ? layout.previewChoice(panelId, choice) : null;
  if (!choice || !plan) {
    overlay?.render(null);
    return;
  }
  ov().render(menuView(choice, plan));
}

/** The slot's edge on the seam for a new group on `side` of its target: the edge facing it. */
const FACING: Record<Side, SlotEdge> = {
  left: "right",
  right: "left",
  top: "bottom",
  bottom: "top",
};

/** Interim until Task 11 (which previews the planner's drop, with its bar): a menu choice drawn
    as a drop is, without bands or tracks. The slot (or, for a tab, the target's wash) and a
    hairline at each neighbour's new edge. */
function menuView(choice: LayoutChoice, plan: Plan): DrawnView {
  const rects = (bs: Box[]) =>
    new Map(bs.filter((b) => !b.moved).map((b) => [b.group, { x: b.x, y: b.y, w: b.w, h: b.h }]));
  const { x, y, w, h } = plan.moved;
  const afters = aftersOf(rects(need().currentBoxes()), rects(plan.boxes), "");
  if (choice.k === "stack" || !choice.side) return { ...EMPTY_VIEW, wash: { x, y, w, h }, afters };
  return {
    ...EMPTY_VIEW,
    slot: { x, y, w, h, edge: FACING[choice.side], fresh: false },
    afters,
  };
}

/** Step one: one entry per other open panel; choosing it opens step two at the same place. */
function moveEntries(panelId: string, at: { x: number; y: number }): TabMenuItem[] {
  return need()
    .api.panels.filter((p) => p.id !== panelId)
    .map((p) => {
      const enabled = choicesOver(panelId, p.id).length > 0;
      return {
        label: `Next to ${p.title ?? p.id}…`,
        enabled,
        run: () => openChooser(panelId, p.id, at),
      };
    });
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
      label: maximized ? "Restore size" : "Maximise",
      enabled: d.api.groups.length > 1 || maximized,
      run: () => (maximized ? layout.restore() : layout.maximize(panelId)),
      shortcut: "Double-click",
    },
    { label: "Close", enabled: true, run: () => layout.closePanel(panelId), shortcut: "Delete" },
    {
      label: "Close others",
      enabled: group.panels.length > 1,
      run: () => {
        for (const p of [...group.panels]) if (p.id !== panelId) p.api.close();
      },
    },
  ];
}

function showMenu(
  label: string,
  at: { x: number; y: number },
  items: (TabMenuItem | "separator")[],
  panelId: string,
): void {
  if (!menuHost) return;
  const close = () => {
    menuHost?.root.render(null);
    hover(panelId, null);
  };
  menuHost.root.render(
    createElement(TabMenu, { key: `${label}:${Date.now()}`, at, label, items, onClose: close }),
  );
}

function openTabMenu(panelId: string, x: number, y: number): void {
  const at = { x, y };
  showMenu(`${titleOf(panelId)} tab`, at, tabMenuItems(panelId, at), panelId);
}

/** Step two: where to put `panelId` relative to `targetId`. */
function openChooser(panelId: string, targetId: string, at: { x: number; y: number }): void {
  const items = choicesOver(panelId, targetId).map(
    ({ label, choice }): TabMenuItem => ({
      label,
      enabled: true,
      run: () =>
        layout.applyChoice(panelId, choice, lastInputWasKeyboard() ? "keyboard" : "pointer"),
      hover: () => hover(panelId, choice),
    }),
  );
  showMenu(`Move ${titleOf(panelId)} next to ${titleOf(targetId)}`, at, items, panelId);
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
    drag?.cancel("blur");
    drag = null;
    offPanels?.();
    offPanels = null;
    hoverListeners.delete(previewHovered);
    overlay?.dispose();
    overlay = null;
    menuHost?.root.unmount();
    menuHost?.el.remove();
    menuHost = null;
    dock?.dispose();
    dock = null;
  },

  /** Opens the move chooser for `panelId` (default: the active panel) below its tab. */
  openMoveChooser(panelId?: string): void {
    const d = need();
    const id = panelId ?? d.api.activePanel?.id;
    const tab = id && d.el.querySelector(`.k-tab[data-panel="${CSS.escape(id)}"]`);
    if (!id || !tab) return;
    const r = tab.getBoundingClientRect();
    const at = { x: r.left, y: r.bottom };
    showMenu(`Move ${titleOf(id)}`, at, moveEntries(id, at), id);
  },

  /** Subscribes to hovered move choices in the menus (Task 8 draws their preview). */
  onChoiceHover(cb: ChoiceHover): () => void {
    hoverListeners.add(cb);
    return () => hoverListeners.delete(cb);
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
      if (validateLayout(back, known())) load(prepared(back));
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
  restoreOrDefault(savedRaw: unknown): { notice?: string } {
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
    return { notice: RESTORE_NOTICE };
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

  /** The drop a release would make now, while a panel is dragged (null otherwise, or over
      nothing). For the tests: what was drawn is what lands. */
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

  /** Interim until Task 11: what a menu choice would do (`previewDrop` of its drop). */
  previewChoice(panelId: string, choice: LayoutChoice): Plan | null {
    if (!need().api.getPanel(panelId)) return null;
    const tree = liveTree();
    const drop = dropFor(tree, panelId, choice);
    const p = drop && planOf(tree, panelId, drop);
    return p && { boxes: p.boxes, moved: p.moved, signature: p.signature };
  },

  /** Interim until Task 11: does a menu choice (`applyDrop` of its drop). */
  applyChoice(panelId: string, choice: LayoutChoice, via: MoveVia = "pointer"): boolean {
    if (!need().api.getPanel(panelId)) return false;
    const drop = dropFor(liveTree(), panelId, choice);
    return !!drop && layout.applyDrop(panelId, drop, via);
  },
};

export type Layout = typeof layout;
