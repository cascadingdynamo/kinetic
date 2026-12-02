/**
 * The layout API behind index.ts (the only file other UI code imports from layout/). Everything
 * Dockview-specific stays behind it (see dockview-adapter.ts), so the docking library can be
 * swapped by rewriting the inside and keeping these functions.
 */
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { PanelErrorBoundary } from "../panels/PanelErrorBoundary.js";
import { getPanel, getPanels, minOf, subscribePanels, tabBadgeOf } from "../panels/registry.js";
import { type PanelVisibility, PanelVisibilityContext } from "../panels/visibility.js";
import { floorsFor, fromSerialized, leavesOf, loadable, toSerialized } from "./dock-tree.js";
import { type Box, Dock } from "./dockview-adapter.js";
import {
  aftersOf,
  createDragMachine,
  type DragDeps,
  type DragMachine,
  type SlotEdge,
} from "./drag.js";
import { createOverlay, type DrawnView, EMPTY_VIEW, type Overlay } from "./Overlay.js";
import { BUILT_IN_PRESETS, isBuiltInPreset, presetLayout } from "./presets.js";
import { TabMenu, type TabMenuItem } from "./TabMenu.js";
import {
  createBeside,
  isDuplicateSpan,
  type Scope,
  type SerializedLayout,
  type Side,
} from "./tree.js";
import { migrateLayout, validateLayout } from "./validate.js";

export type { SerializedLayout } from "./tree.js";
export { BUILT_IN_PRESETS, validateLayout };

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

/** Keep only choices that change something, and only the first of any with the same result.
    `signature` describes the planned layout; null means the drop would change nothing. */
function dedupeChoices(plans: { choice: Choice; signature: string | null }[]): Choice[] {
  const seen = new Set<string>();
  const out: Choice[] = [];
  for (const { choice, signature } of plans) {
    if (signature === null || seen.has(signature)) continue;
    seen.add(signature);
    out.push(choice);
  }
  return out;
}

/** Where to put a panel: a menu choice, aimed at a group (default: the panel's own group).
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

/** A compass choice with its measured result and words (the tab menu's, until Task 11). */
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
  overlay ??= createOverlay();
  return overlay;
};
let drag: DragMachine | null = null;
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

/** `j` made ready to load: at the dock's size now, stamped with the registry's minimums
    (`loadable`). `sizes`: "net" for anything Dockview's `toJSON` wrote, "gross" for preset JSON. */
function prepared(j: SerializedLayout, sizes: "net" | "gross"): SerializedLayout {
  if (!holdsPanels(j)) return j; // nothing to stamp: the dock without its only panel (a drag)
  const d = need();
  return loadable(j, d.size(), d.gap(), minOf, sizes);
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
    const j = presetLayout(name, need().size(), known(), titleOf);
    return j && prepared(j, "gross");
  }
  const p = userPresets.find((u) => u.name === name);
  if (!p) return null;
  const layoutJson = migrateLayout(p.layout);
  if (!validateLayout(layoutJson, known())) return null;
  try {
    return prepared(layoutJson, "net");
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

/** The choices the compass offers for dropping `panelId` on group `group` (stacking with
    `targetTitle`): the candidates minus spans that duplicate the plain choice, minus no-ops and
    equal results, each with its measured plan and its words. */
function plannedChoices(panelId: string, group: string, targetTitle: string): PlannedChoice[] {
  const d = need();
  const snap = d.api.toJSON();
  const plans = new Map<ChoiceKey, Plan>();
  const candidates = MENU_CHOICES.filter(
    (c) => !(c.scope === "span" && c.side && isDuplicateSpan(snap, group, c.side)),
  ).map((c) => {
    const plan = layout.previewChoice(panelId, aim(c, group));
    if (plan) plans.set(c.k, plan);
    return { choice: c, signature: plan?.signature ?? null };
  });
  return dedupeChoices(candidates).flatMap((c) => {
    const plan = plans.get(c.k);
    return plan ? [{ choice: c, plan, label: choiceLabel(c, plan, targetTitle) }] : [];
  });
}

/** Words for a choice (interim: the visual labels are a check-in 2 item). */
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

/** Interim (Task 8 → Task 10, which replaces it with `applyDrop`): does what the drag drew. A
    tab drop stacks the panel at its index; a split loads the plan through `toSerialized`, with
    the same floors the slot was drawn with. Then the panels slide and its tab gets the focus. */
function applyDragDrop(e: Extract<Parameters<DragDeps["end"]>[0], { kind: "apply" }>): boolean {
  const d = need();
  const { panelId, drop } = e;
  if (!d.api.getPanel(panelId)) return false;
  const before = d.rectsByPanel();
  if (drop.k === "tab") {
    if (!d.stack(panelId, drop.group, drop.index)) return false;
    constrainGroups();
  } else {
    const gap = d.gap();
    const j = d.api.toJSON();
    load(
      toSerialized(
        drop.plan,
        d.size(),
        gap,
        j.panels,
        floorsFor(drop.plan, minOf, gap),
        drop.newId,
      ),
    );
  }
  d.api.getPanel(panelId)?.api.setActive();
  d.slideFrom(before, panelId);
  focusTab(d.el, panelId);
  return true;
}

/** The drag's window: geometry and effects for drag.ts's state machine. */
function dragDeps(): DragDeps {
  let lifted: HTMLElement | null = null;
  return {
    begin(_panelId, tabEl) {
      const d = need();
      menuHost?.root.render(null);
      document.body.classList.add("k-dragging");
      // the kit hides the toasts for the length of the drag (visibility only, kit.css)
      document.body.toggleAttribute("data-dragging", true);
      tabEl.classList.add("is-lifted");
      lifted = tabEl;
      const gap = d.gap();
      const tab = tabEl.getBoundingClientRect();
      return {
        dock: d.area(),
        tree: fromSerialized(d.api.toJSON(), gap),
        gap,
        // Task 10 reads the strips from the adapter (`strips()`); until then no strip is a target
        strips: [],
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
      // on apply, what was drawn is done; if it can no longer be done, snap back instead
      if (e.kind === "apply" && applyDragDrop(e)) {
        ov().render(null);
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
      run: () => layout.applyChoice(panelId, choice),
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

/** Puts keyboard focus on a panel's tab (a rebuilt dock loses it); retries on the next frame
    when the rebuilt tab is not in the DOM yet. */
function focusTab(el: HTMLElement, panelId: string, retry = true): void {
  const tab = el.querySelector<HTMLElement>(`.k-tab[data-panel="${CSS.escape(panelId)}"]`);
  if (!tab) {
    if (retry) requestAnimationFrame(() => focusTab(el, panelId, false));
    return;
  }
  if (!tab.hasAttribute("tabindex")) tab.tabIndex = -1;
  tab.focus({ preventScroll: true });
}

export const layout = {
  /** Creates the dock in `el` (once). */
  mount(el: HTMLElement): void {
    if (dock) return;
    dock = new Dock(el, {
      render: renderPanel,
      prepare: (j) => prepared(j, "net"),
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
      if (validateLayout(back, known())) load(prepared(back, "net"));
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
        load(prepared(saved, "net"));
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
      json = prepared(j, "net"); // what the dock loads; the twin prepares `j` the same way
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
    else {
      d.stack(panelId, plan.moved.group, choice.index);
      // stack is not a load: the target group keeps its old minimum. The microtask after the
      // move would do this too; here it runs before slideFrom reads the rects, so a clamp is
      // part of the slide.
      constrainGroups();
    }
    d.api.getPanel(panelId)?.api.setActive();
    d.slideFrom(before, panelId);
    focusTab(d.el, panelId);
    return true;
  },
};

export type Layout = typeof layout;
