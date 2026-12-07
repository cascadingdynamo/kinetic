/* The Dockview side of the layout module (ported from spikes/docking-approach-c). Dockview does
   splits, tabs, sizing, maximise and toJSON/fromJSON; its own drag and drop and floating groups
   are off. Our KTab is the tab of every group. Where a drop will land is worked out on the pure
   tree (dock-tree.ts, seams.ts), not measured here: this file gives the drag the live boxes it
   needs (the area, the tab strips) and slides the groups after a change. */

import {
  createDockview,
  type DockviewApi,
  type DockviewTheme,
  type ITabRenderer,
  type TabPartInitParameters,
} from "dockview-core";
import type { ReactNode } from "react";
import { isHTMLElement } from "../look/kit/host-window.js";
import { motionMs, reducedMotion } from "../look/motion.js";
import type { PanelVisibility } from "../panels/visibility.js";
import { beginWork } from "../settled.js";
import { type DockTabContentProps, mountTabContent, type TabContent } from "./DockTabContent.js";
import type { Rect } from "./dock-tree.js";
import type { Strip } from "./drag.js";
import { keepScroll } from "./keep-scroll.js";
import type { StripTabs } from "./Overlay.js";
import { focusTabCell, OUT, stepShownTab, TabOverflow } from "./tab-overflow.js";

/** Extra wait after the slide before it is finished by hand (a transition that never ends). */
const SLIDE_GRACE_MS = 180;

/** The running slide of each group element, by the function that cancels it (see slideFrom). */
const slides = new WeakMap<HTMLElement, () => void>();

/** Dockview's look comes from our tokens: `.k-dockview` in layout.css sets every --dv-* var.
    The gap between groups is the `--k-dock-gap` token, read once when a dock is made (`Dock`). */
export const THEME: DockviewTheme = {
  name: "kinetic",
  className: "k-dockview",
  colorScheme: "dark",
};

/** The `--k-dock-gap` token as `el` sees it, in px (0 when it is not set). */
function dockGap(el: Element): number {
  const v = Number.parseFloat(getComputedStyle(el).getPropertyValue("--k-dock-gap"));
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** `el`'s content box in window coordinates: the dock lies inside its host's padding. */
function contentBox(el: Element): { left: number; top: number; width: number; height: number } {
  const r = el.getBoundingClientRect();
  const s = getComputedStyle(el);
  const n = (v: string) => Number.parseFloat(v) || 0;
  const [l, t, rt, b] = [
    n(s.paddingLeft) + n(s.borderLeftWidth),
    n(s.paddingTop) + n(s.borderTopWidth),
    n(s.paddingRight) + n(s.borderRightWidth),
    n(s.paddingBottom) + n(s.borderBottomWidth),
  ];
  return {
    left: r.left + l,
    top: r.top + t,
    width: Math.max(0, r.width - l - rt),
    height: Math.max(0, r.height - t - b),
  };
}

/** A group's place, in window (client) coordinates. */
export interface Box {
  group: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** panel ids in tab order */
  panels: string[];
  /** true for the group holding the panel being moved */
  moved: boolean;
}

export interface TabHooks {
  /** Right-click or the context-menu key on a tab. */
  menu(panelId: string, x: number, y: number): void;
  /** Primary-button press on a tab: the only place a panel drag can start (Task 8). */
  press?(e: PointerEvent, panelId: string, tabEl: HTMLElement): void;
  /** The panel's tab badge (registry `tabBadge`), or null for none. Read when the tab is made,
      and again on `onSlotsChange`. */
  slot?(panelId: string): ReactNode;
  /** Calls `cb` when what `slot` returns may have changed (the panel registry changed). */
  onSlotsChange?(cb: () => void): () => void;
}

/** The accessible name each of our tabs wants on Dockview's `.dv-tab`: its title, then its
    badge's words ("Live Checks, 2 errors, 3 warnings"). */
const tabNames = new WeakMap<Element, string>();

/** The name KTab `el` gives its tab (a test seam). */
export function tabName(el: Element): string | undefined {
  return tabNames.get(el);
}

/** True when `t` is inside a tab's close button: its press and double-click are its own. */
const inClose = (t: EventTarget | null): boolean =>
  !!(t as Element | null)?.closest?.(".k-tab-close");

/** Our tab: one React root of kit parts (DockTabContent). */
export class KTab implements ITabRenderer {
  readonly element = document.createElement("div");
  private offs: (() => void)[] = [];
  private content: TabContent | null = null;
  constructor(private readonly hooks?: TabHooks) {
    this.element.className = "k-tab";
  }

  init(p: TabPartInitParameters): void {
    const id = p.api.id;
    this.element.dataset.panel = id;
    let title = p.title ?? id;
    let words = "";
    const name = () => {
      const n = words ? `${title}, ${words}` : title;
      tabNames.set(this.element, n);
      const dv = this.element.parentElement;
      if (dv?.classList.contains("dv-tab") && dv.getAttribute("aria-label") !== n) {
        dv.setAttribute("aria-label", n);
      }
    };
    // Dockview names its `.dv-tab` after the title when it makes one (a load; a move wraps this
    // tab in a new one) and on a rename. Watch only the `.dv-tab` holding this tab (its name, and
    // this tab leaving it for another) and put the name back right after.
    let watched: Element | null = null;
    const names =
      typeof MutationObserver === "undefined" ? null : new MutationObserver(() => watch());
    this.offs.push(() => names?.disconnect());
    const watch = () => {
      const dv = this.element.parentElement;
      if (dv !== watched) {
        names?.disconnect();
        watched = null;
        if (dv?.classList.contains("dv-tab")) {
          names?.observe(dv, {
            attributes: true,
            attributeFilter: ["aria-label"],
            childList: true,
          });
          watched = dv;
        }
      }
      name();
    };
    let slot = this.hooks?.slot?.(id) ?? null;
    const onWords = (w: string) => {
      words = w;
      name();
    };
    const props = (): DockTabContentProps => ({
      panelId: id,
      title,
      onClose: () => p.api.close(),
      slot,
      onWords,
    });
    name();
    this.content = mountTabContent(this.element, props());
    // Dockview puts the tab in its `.dv-tab` right after init
    queueMicrotask(watch);
    const d = p.api.onDidTitleChange((e) => {
      title = e.title;
      this.content?.update(props());
      name();
    });
    this.offs.push(() => d.dispose());
    const offSlots = this.hooks?.onSlotsChange?.(() => {
      slot = this.hooks?.slot?.(id) ?? null;
      this.content?.update(props());
    });
    if (offSlots) this.offs.push(offSlots);
    const on = <K extends keyof HTMLElementEventMap>(
      type: K,
      fn: (e: HTMLElementEventMap[K]) => void,
    ) => {
      this.element.addEventListener(type, fn);
      this.offs.push(() => this.element.removeEventListener(type, fn));
    };
    on("pointerdown", (e) => {
      if (e.button === 0 && !inClose(e.target)) this.hooks?.press?.(e, id, this.element);
    });
    on("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.hooks?.menu(id, e.clientX, e.clientY);
    });
    on("dblclick", (e) => {
      if (inClose(e.target)) return;
      const g = p.api.group;
      if (g.api.isMaximized()) p.containerApi.exitMaximizedGroup();
      else g.api.maximize();
    });
  }

  dispose(): void {
    for (const off of this.offs) off();
    this.offs = [];
    tabNames.delete(this.element);
    this.content?.dispose();
    this.content = null;
  }
}

const R = (el: Element) => el.getBoundingClientRect();

export interface DockOptions {
  /** Renders panel `panelId` into `el`; returns the cleanup. */
  render(panelId: string, el: HTMLElement, visibility: PanelVisibility): () => void;
  tabs: TabHooks;
}

/** A group's tab strip as the drag reads it at pick-up: its box, each tab's middle (the drag's
    hit test) and each of our tabs with its box (the overlay's chip and the tabs making room). */
export type StripBox = Strip & StripTabs;

export class Dock {
  readonly api: DockviewApi;

  constructor(
    readonly el: HTMLElement,
    opts: DockOptions,
  ) {
    this.theme = { ...THEME, gap: dockGap(el) };
    this.api = createDockview(el, {
      disableDnd: true, // Dockview never runs a drag; we do (Task 8)
      disableFloatingGroups: true, // and its Shift-drag-to-float must never fire
      // Its overflow list is off: our button and list replace it (#93, tab-overflow.ts).
      disableTabsOverflowList: true,
      createRightHeaderActionComponent: (group) => new TabOverflow(group),
      theme: this.theme,
      createComponent: ({ name }) => {
        const element = document.createElement("div");
        element.className = "k-panel-host";
        // A hidden tab's content is detached (Dockview calls element.remove()), which loses
        // every scroll position inside it: the keeper takes them just before and puts them back
        // in onShow, right after the content is attached again.
        const keeper = keepScroll(element);
        element.remove = () => {
          keeper.beforeDetach();
          Element.prototype.remove.call(element);
        };
        const listeners = new Set<() => void>();
        let visible = false;
        let cleanup: (() => void) | null = null;
        const offs: { dispose(): void }[] = [];
        return {
          element,
          init: (p) => {
            visible = p.api.isVisible;
            offs.push(
              p.api.onDidVisibilityChange((e) => {
                if (e.isVisible === visible) return;
                visible = e.isVisible;
                for (const l of listeners) l();
              }),
            );
            cleanup = opts.render(name, element, {
              visible: () => visible,
              subscribe: (l) => {
                listeners.add(l);
                return () => listeners.delete(l);
              },
            });
          },
          onShow: () => keeper.restore(),
          dispose: () => {
            for (const o of offs) o.dispose();
            offs.length = 0;
            listeners.clear();
            keeper.dispose();
            cleanup?.();
            cleanup = null;
          },
        };
      },
      createTabComponent: () => new KTab(opts.tabs),
      defaultTabComponent: "k",
    });
    el.addEventListener("dblclick", this.onDoubleClick);
    // Keyboard reach: the context-menu key or Shift+F10 on a focused tab opens its menu.
    this.onKey = (e: KeyboardEvent) => {
      if (!(e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))) return;
      const tab = (e.target as Element | null)?.closest?.(".dv-tab")?.querySelector(".k-tab");
      const id = isHTMLElement(tab) ? tab.dataset.panel : undefined;
      if (!tab || id === undefined) return;
      e.preventDefault();
      const r = R(tab);
      opts.tabs.menu(id, r.left, r.bottom);
    };
    el.addEventListener("keydown", this.onKey);
    // A strip with hidden tabs: the arrow keys move among the shown tabs only (tab-overflow.ts).
    this.onStep = (e: KeyboardEvent) => {
      if (!stepShownTab(e)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    el.addEventListener("keydown", this.onStep, true);
    // Delete or Backspace on a focused tab closes it (Dockview's tablist), once per press, and
    // Dockview moves focus to a neighbouring tab in the strip. On a group's last tab there is none, and focus
    // would fall to the page: close it here instead and focus the nearest group's shown tab.
    this.onDelete = (e: KeyboardEvent) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const tabEl = isHTMLElement(e.target) && e.target.matches(".dv-tab") ? e.target : null;
      // A held key closes one tab, not the dock: focus moves on to the next tab after each
      // close, so a repeat would close that one too (Dockview's own handler included).
      if (tabEl && e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const id = tabEl?.querySelector<HTMLElement>(".k-tab")?.dataset.panel;
      const panel = id === undefined ? undefined : this.api.getPanel(id);
      if (!panel) return;
      if (panel.group.panels.length !== 1) {
        // Dockview handles a stacked tab and focuses its neighbour; in a narrow strip that one
        // may be hidden, and the keyboard would fall to the page: then the shown tab takes it.
        const g = panel.group;
        requestAnimationFrame(() => {
          const a = document.activeElement;
          if ((!a || a === document.body) && g.activePanel)
            focusTabCell(g.element, g.activePanel.id);
        });
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const centre = (g: { element: HTMLElement }) => {
        const r = R(g.element);
        return [r.left + r.width / 2, r.top + r.height / 2] as const;
      };
      const [x, y] = centre(panel.group);
      const others = this.api.groups
        .filter((g) => g !== panel.group)
        .map((g) => {
          const [gx, gy] = centre(g);
          return { id: g.id, d: Math.hypot(gx - x, gy - y) };
        })
        .sort((a, b) => a.d - b.d);
      panel.api.close();
      const near = others.map((o) => this.api.getGroup(o.id)).find((g) => g?.activePanel);
      if (near?.activePanel) this.focusShownTab(near.activePanel.id);
    };
    el.addEventListener("keydown", this.onDelete, true);
    // A mouse click on a tab does not focus it: a focused dockview tab keeps Space, Enter,
    // arrows, Home/End and Delete for itself, so playback keys would stop working after an
    // ordinary click. Tab and the keyboard still reach the tabs.
    this.onMouseDown = (e: MouseEvent) => {
      if ((e.target as Element | null)?.closest?.(".dv-tab")) e.preventDefault();
    };
    el.addEventListener("mousedown", this.onMouseDown);
  }

  private readonly onMouseDown: (e: MouseEvent) => void;

  /** THEME with the gap read from the token at construction. */
  private readonly theme: DockviewTheme;

  private readonly onKey: (e: KeyboardEvent) => void;

  private readonly onStep: (e: KeyboardEvent) => void;

  private readonly onDelete: (e: KeyboardEvent) => void;

  /** Keyboard focus on panel `panelId`'s tab (Dockview's `.dv-tab`, where the focus ring is),
      on the next frame if the tab is not in the DOM yet. */
  private focusShownTab(panelId: string, retry = true): void {
    const tab = this.el
      .querySelector(`.k-tab[data-panel="${CSS.escape(panelId)}"]`)
      ?.closest<HTMLElement>(".dv-tab");
    if (tab) tab.focus({ preventScroll: true });
    else if (retry) requestAnimationFrame(() => this.focusShownTab(panelId, false));
  }

  dispose(): void {
    this.el.removeEventListener("dblclick", this.onDoubleClick);
    this.el.removeEventListener("keydown", this.onKey);
    this.el.removeEventListener("keydown", this.onStep, true);
    this.el.removeEventListener("keydown", this.onDelete, true);
    this.el.removeEventListener("mousedown", this.onMouseDown);
    this.api.dispose();
  }

  /** The gap between groups, in px (`--k-dock-gap`, read when the dock was made). */
  gap(): number {
    return this.theme.gap ?? 0;
  }

  /** The size Dockview lays out at: the host's content box (inside the gutter at its edges). */
  size(): { width: number; height: number } {
    const r = contentBox(this.el);
    return { width: r.width, height: r.height };
  }

  /** Where the groups lie, in window coordinates: the host's content box. The area for
      `layoutRects` and the seam planner. */
  area(): { x: number; y: number; w: number; h: number } {
    const r = contentBox(this.el);
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  }

  /** Every group's box, in window coordinates, with its panels in tab order. */
  currentBoxes(moved?: string): Box[] {
    return this.api.groups.map((g) => {
      const r = R(g.element);
      const panels = g.panels.map((p) => p.id);
      return {
        group: g.id,
        x: r.left,
        y: r.top,
        w: r.width,
        h: r.height,
        panels,
        moved: moved !== undefined && panels.includes(moved),
      };
    });
  }

  /** Every group's tab strip, in window coordinates (read at a drag's pick-up). */
  strips(): StripBox[] {
    const out: StripBox[] = [];
    for (const g of this.api.groups) {
      const head = g.element.querySelector(":scope > .dv-tabs-and-actions-container");
      if (!head) continue;
      const rect = box(R(head));
      const tabs: StripBox["tabs"] = [];
      const hiddenAt = new Set<number>();
      // the whole tab cell makes room (its underline and hover go with it); moving only our
      // .k-tab inside it would cut the label off at the cell's edge
      for (const dv of head.querySelectorAll<HTMLElement>(".dv-tab")) {
        if (!dv.querySelector(":scope > .k-tab")) continue;
        if (dv.classList.contains(OUT)) hiddenAt.add(tabs.length);
        tabs.push({ el: dv, rect: box(R(dv)) });
      }
      // A tab hidden in a narrow strip (#93) keeps its place in the order, with no width: at the
      // left edge of the next shown tab, so a drop's index still counts every tab of the group.
      // One after the last shown tab sits at that tab's right edge (the strip's start when none
      // is shown), never at the header's end: a chip drawn there would lie over the overflow
      // button or past the group.
      const lastShown = tabs.filter((_, i) => !hiddenAt.has(i)).at(-1);
      let next = lastShown
        ? lastShown.rect.x + lastShown.rect.w
        : rect.x + (Number.parseFloat(getComputedStyle(head).paddingLeft) || 0);
      for (let i = tabs.length - 1; i >= 0; i--) {
        const t = tabs[i];
        if (!t) continue;
        if (hiddenAt.has(i)) t.rect = { x: next, y: rect.y, w: 0, h: rect.h };
        else next = t.rect.x;
      }
      out.push({ group: g.id, rect, mids: tabs.map((t) => t.rect.x + t.rect.w / 2), tabs });
    }
    return out;
  }

  /** Stacks a panel of the real dock into a group (public API: panel.api.moveTo). */
  stack(panelId: string, groupId: string, index?: number): boolean {
    return stackInto(this.api, panelId, groupId, index);
  }

  rectsByPanel(): Map<string, DOMRect> {
    const m = new Map<string, DOMRect>();
    for (const g of this.api.groups) {
      const r = R(g.element);
      for (const p of g.panels) m.set(p.id, r);
    }
    return m;
  }

  /** FLIP: after a change, slide every group from where its panels were (the --k-dur token).
      Group `fresh` (a group the change made) fades in where it is instead. */
  slideFrom(before: Map<string, DOMRect>, movedId: string, fresh?: string): void {
    if (reducedMotion()) return;
    for (const g of this.api.groups) {
      if (g.id === fresh) {
        fadeIn(g.element);
        continue;
      }
      const ids = g.panels.map((p) => p.id);
      const key = ids.find((id) => id !== movedId) ?? ids[0];
      const o = key === undefined ? undefined : before.get(key);
      const n = R(g.element);
      if (!o || !n.width || !n.height) continue;
      const el = g.element;
      // A new slide on this group replaces the one still running: the old one's frames, listener
      // and fallback timer must not touch it (its timer would end this slide early)
      slides.get(el)?.();
      let live = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const endWork = beginWork("dock slide");
      const cancel = () => {
        endWork();
        live = false;
        clearTimeout(timer);
        el.removeEventListener("transitionend", done);
        if (slides.get(el) === cancel) slides.delete(el);
      };
      // transitionend bubbles: a tab's close button or a scrollbar fading inside this group
      // ends long before the slide does, and must not end it (the origin would jump)
      const done = (e?: TransitionEvent) => {
        if (!live || (e && (e.target !== el || e.propertyName !== "transform"))) return;
        cancel();
        el.classList.remove("k-sliding");
        el.style.transformOrigin = "";
      };
      slides.set(el, cancel);
      el.classList.remove("k-sliding");
      el.style.transformOrigin = "0 0";
      el.style.transform = `translate(${o.left - n.left}px,${o.top - n.top}px) scale(${o.width / n.width},${o.height / n.height})`;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (!live) return;
          el.classList.add("k-sliding");
          el.style.transform = "";
          el.addEventListener("transitionend", done);
          timer = setTimeout(() => done(), motionMs("--k-dur") + SLIDE_GRACE_MS);
        }),
      );
    }
  }

  /** Double-click on a divider: even out the two areas on either side of it. */
  private onDoubleClick = (e: MouseEvent): void => {
    const sash = (e.target as Element | null)?.closest?.(".dv-sash");
    if (isHTMLElement(sash)) evenSash(sash);
  };
}

const box = (r: DOMRect): Rect => ({ x: r.left, y: r.top, w: r.width, h: r.height });

/** A new group fades in (`k-fresh`, the --k-dur token); the class goes when it has. */
function fadeIn(el: HTMLElement): void {
  const done = (e: AnimationEvent) => {
    if (e.target !== el) return;
    el.removeEventListener("animationend", done);
    el.classList.remove("k-fresh");
  };
  el.classList.remove("k-fresh");
  void el.offsetWidth; // a fresh start if it was still fading
  el.addEventListener("animationend", done);
  el.classList.add("k-fresh");
}

function stackInto(api: DockviewApi, panelId: string, groupId: string, index?: number): boolean {
  const panel = api.getPanel(panelId);
  const group = api.groups.find((g) => g.id === groupId);
  if (!panel || !group) return false;
  panel.api.moveTo({ group, position: "center", ...(index === undefined ? {} : { index }) });
  panel.api.setActive();
  return true;
}

/** Moves `sash` so the views on its two sides get the same size. It replays a sash drag on
    Dockview's own handler, so only those two views change (as when the user drags it). */
function evenSash(sash: HTMLElement): void {
  const split = sash.parentElement?.parentElement;
  const views = split?.querySelector(":scope > .dv-view-container");
  if (!split || !views) return;
  const horizontal = split.classList.contains("dv-horizontal");
  const s = R(sash);
  const c = horizontal ? s.left + s.width / 2 : s.top + s.height / 2;
  const span = (el: Element) => {
    const r = R(el);
    return horizontal ? [r.left, r.right] : [r.top, r.bottom];
  };
  // The views either side of the divider: the one ending nearest its centre line, and the one
  // starting nearest it, both within one divider thickness (measured along the split axis).
  const thick = horizontal ? s.width : s.height;
  let a: number[] | undefined;
  let b: number[] | undefined;
  let aGap = thick;
  let bGap = thick;
  for (const v of views.children) {
    const [lo = 0, hi = 0] = span(v);
    if (hi <= lo) continue;
    if (lo < c && Math.abs(hi - c) <= aGap) {
      aGap = Math.abs(hi - c);
      a = [lo, hi];
    }
    if (hi > c && Math.abs(lo - c) <= bGap) {
      bGap = Math.abs(lo - c);
      b = [lo, hi];
    }
  }
  if (!a || !b) return;
  const delta = Math.round(((b[1] ?? 0) - (b[0] ?? 0) - ((a[1] ?? 0) - (a[0] ?? 0))) / 2);
  if (delta === 0) return;
  const x = s.left + s.width / 2;
  const y = s.top + s.height / 2;
  const at = (dx: number, dy: number) => ({
    clientX: x + dx,
    clientY: y + dy,
    bubbles: true,
    pointerId: 1,
    button: 0,
    isPrimary: true,
  });
  const doc = sash.ownerDocument;
  sash.dispatchEvent(new PointerEvent("pointerdown", at(0, 0)));
  const [dx, dy] = horizontal ? [delta, 0] : [0, delta];
  doc.dispatchEvent(new PointerEvent("pointermove", at(dx, dy)));
  doc.dispatchEvent(new PointerEvent("pointerup", at(dx, dy)));
}
