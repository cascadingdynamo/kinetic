/* The Dockview side of the layout module (ported from spikes/docking-approach-c). Dockview does
   splits, tabs, sizing, maximise and toJSON/fromJSON; its own drag and drop and floating groups
   are off. Our KTab is the tab of every group. Two hidden twins of the same size as the dock let
   us know a result before it happens:
   - shadow: a candidate layout is loaded into it and measured (plans, previews);
   - lifted: the layout minus the panel being dragged (Task 8's overlay aims at it).
   Group ids survive toJSON/fromJSON, so a box measured on a twin matches the real group. */
import {
  createDockview,
  type DockviewApi,
  type DockviewTheme,
  type IContentRenderer,
  type ITabRenderer,
  type TabPartInitParameters,
} from "dockview-core";
import type { ReactNode } from "react";
import { motionMs, reducedMotion } from "../look/motion.js";
import type { PanelVisibility } from "../panels/visibility.js";
import { type DockTabContentProps, mountTabContent, type TabContent } from "./DockTabContent.js";
import { keepScroll } from "./keep-scroll.js";
import { removePanel, type SerializedLayout } from "./tree.js";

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
  /** The panel's tab badge (registry `tabBadge`), or null for none. Read when the tab is made. */
  slot?(panelId: string): ReactNode;
}

/** The accessible name each of our tabs wants on Dockview's `.dv-tab`: its title, then its
    badge's words ("Live Checks, 2 errors, 3 warnings"). */
const tabNames = new WeakMap<Element, string>();

/** The name KTab `el` gives its tab (a test seam). */
export function tabName(el: Element): string | undefined {
  return tabNames.get(el);
}

/** Puts the name of the KTab inside `dvTab` on it, if Dockview has set something else (Dockview
    names a tab after its title when it makes the tab, which a move does, and on a rename). */
function nameTab(dvTab: Element): void {
  const k = [...dvTab.children].find((c) => c.classList.contains("k-tab"));
  const name = k && tabNames.get(k);
  if (name !== undefined && dvTab.getAttribute("aria-label") !== name) {
    dvTab.setAttribute("aria-label", name);
  }
}

/** True when `t` is inside a tab's close button: its press and double-click are its own. */
const inClose = (t: EventTarget | null): boolean =>
  !!(t as Element | null)?.closest?.(".k-tab-close");

/** Our tab: one React root of kit parts (DockTabContent). The inert version (twins) draws the
    same box with a plain title and no behaviour. */
export class KTab implements ITabRenderer {
  readonly element = document.createElement("div");
  private offs: (() => void)[] = [];
  private content: TabContent | null = null;
  constructor(
    private readonly inert: boolean,
    private readonly hooks?: TabHooks,
  ) {
    this.element.className = "k-tab";
    if (inert) this.element.innerHTML = `<span class="k-tab-title"></span>`;
  }

  init(p: TabPartInitParameters): void {
    const id = p.api.id;
    this.element.dataset.panel = id;
    if (this.inert) {
      const title = this.element.firstElementChild;
      if (title) title.textContent = p.title ?? id;
      return;
    }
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
    const slot = this.hooks?.slot?.(id) ?? null;
    const onWords = (w: string) => {
      words = w;
      name();
    };
    const props = (): DockTabContentProps => ({
      title,
      onClose: () => p.api.close(),
      slot,
      onWords,
    });
    name();
    this.content = mountTabContent(this.element, props());
    const d = p.api.onDidTitleChange((e) => {
      title = e.title;
      this.content?.update(props());
      name();
    });
    this.offs.push(() => d.dispose());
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

const inertContent = (): IContentRenderer => ({
  element: document.createElement("div"),
  init() {},
});

function twin(className: string): HTMLElement {
  const el = document.createElement("div");
  el.className = `k-dock-twin ${className}`;
  el.setAttribute("aria-hidden", "true");
  document.body.append(el);
  return el;
}

const R = (el: Element) => el.getBoundingClientRect();

export interface DockOptions {
  /** Renders panel `panelId` into `el`; returns the cleanup. */
  render(panelId: string, el: HTMLElement, visibility: PanelVisibility): () => void;
  tabs: TabHooks;
  /** Makes a layout Dockview wrote (net sizes) ready to load: the caller's sizes and minimums.
      Every twin load goes through it, so a preview is measured on what the dock would load. */
  prepare(j: SerializedLayout): SerializedLayout;
}

export class Dock {
  readonly api: DockviewApi;
  private shadow: DockviewApi | null = null;
  private lifted: DockviewApi | null = null;
  private shadowEl: HTMLElement | null = null;
  private liftedEl: HTMLElement | null = null;

  constructor(
    readonly el: HTMLElement,
    opts: DockOptions,
  ) {
    this.prepare = opts.prepare;
    this.theme = { ...THEME, gap: dockGap(el) };
    this.api = createDockview(el, {
      disableDnd: true, // Dockview never runs a drag; we do (Task 8)
      disableFloatingGroups: true, // and its Shift-drag-to-float must never fire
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
      createTabComponent: () => new KTab(false, opts.tabs),
      defaultTabComponent: "k",
    });
    // Dockview names a tab after its title when it makes it (on load, and on a move, which wraps
    // our tab in a new one) and on a rename. Put each tab's own name (with its badge's words)
    // back right after.
    this.names = new MutationObserver((list) => {
      for (const m of list) {
        const t = m.target;
        if (!(t instanceof Element)) continue;
        if (t.classList.contains("dv-tab")) nameTab(t);
        // a panel's own content never holds a tab
        if (m.type !== "childList" || t.closest(".dv-content-container")) continue;
        for (const n of m.addedNodes) {
          if (!(n instanceof Element)) continue;
          if (n.classList.contains("dv-tab")) nameTab(n);
          else for (const dv of n.querySelectorAll(".dv-tab")) nameTab(dv);
        }
      }
    });
    this.names.observe(el, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-label"],
    });
    el.addEventListener("dblclick", this.onDoubleClick);
    // Keyboard reach: the context-menu key or Shift+F10 on a focused tab opens its menu.
    this.onKey = (e: KeyboardEvent) => {
      if (!(e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))) return;
      const tab = (e.target as Element | null)?.closest?.(".dv-tab")?.querySelector(".k-tab");
      const id = tab instanceof HTMLElement ? tab.dataset.panel : undefined;
      if (!tab || id === undefined) return;
      e.preventDefault();
      const r = R(tab);
      opts.tabs.menu(id, r.left, r.bottom);
    };
    el.addEventListener("keydown", this.onKey);
    // Delete or Backspace on a focused tab closes it (Dockview's tablist), once per press, and
    // Dockview moves focus to a neighbouring tab in the strip. On a group's last tab there is none, and focus
    // would fall to the page: close it here instead and focus the nearest group's shown tab.
    this.onDelete = (e: KeyboardEvent) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const tabEl =
        e.target instanceof HTMLElement && e.target.matches(".dv-tab") ? e.target : null;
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
      if (panel.group.panels.length !== 1) return; // Dockview handles a stacked tab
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

  /** Keeps every tab's name (see the constructor). */
  private readonly names: MutationObserver;

  /** THEME with the gap read from the token at construction; the twins use the same. */
  private readonly theme: DockviewTheme;

  private readonly prepare: (j: SerializedLayout) => SerializedLayout;

  private readonly onKey: (e: KeyboardEvent) => void;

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
    this.names.disconnect();
    this.el.removeEventListener("dblclick", this.onDoubleClick);
    this.el.removeEventListener("keydown", this.onKey);
    this.el.removeEventListener("keydown", this.onDelete, true);
    this.el.removeEventListener("mousedown", this.onMouseDown);
    this.api.dispose();
    this.shadow?.dispose();
    this.lifted?.dispose();
    this.shadowEl?.remove();
    this.liftedEl?.remove();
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

  /** A twin placed exactly over the dock and laid out at its size. */
  private twinApi(which: "shadow" | "lifted"): { api: DockviewApi; el: HTMLElement } {
    let el = which === "shadow" ? this.shadowEl : this.liftedEl;
    if (!el) {
      el = twin(`k-dock-twin--${which}`);
      if (which === "shadow") this.shadowEl = el;
      else this.liftedEl = el;
    }
    const d = contentBox(this.el);
    Object.assign(el.style, {
      left: `${d.left}px`,
      top: `${d.top}px`,
      width: `${d.width}px`,
      height: `${d.height}px`,
    });
    let api = which === "shadow" ? this.shadow : this.lifted;
    if (!api) {
      api = createDockview(el, {
        disableDnd: true,
        disableFloatingGroups: true,
        theme: this.theme,
        createComponent: inertContent,
        createTabComponent: () => new KTab(true),
        defaultTabComponent: "k",
      });
      if (which === "shadow") this.shadow = api;
      else this.lifted = api;
    }
    api.layout(d.width, d.height, true);
    return { api, el };
  }

  /** Boxes of every group of `api` (hosted in `host`), mapped onto the real dock. */
  private boxesOf(api: DockviewApi, host: HTMLElement, moved?: string): Box[] {
    const h = host === this.el ? contentBox(host) : R(host);
    const d = contentBox(this.el);
    return api.groups.map((g) => {
      const r = R(g.element);
      const panels = g.panels.map((p) => p.id);
      return {
        group: g.id,
        x: r.left - h.left + d.left,
        y: r.top - h.top + d.top,
        w: r.width,
        h: r.height,
        panels,
        moved: moved !== undefined && panels.includes(moved),
      };
    });
  }

  currentBoxes(moved?: string): Box[] {
    return this.boxesOf(this.api, this.el, moved);
  }

  /** Loads `j` (as Dockview wrote it; prepared here) into the shadow twin and measures it. */
  measure(j: SerializedLayout, moved?: string): Box[] {
    const { api, el } = this.twinApi("shadow");
    api.fromJSON(this.prepare(j));
    return this.boxesOf(api, el, moved);
  }

  /** Measures `snap` with `panelId` stacked into group `groupId` (at `index`, or last). */
  measureStack(
    snap: SerializedLayout,
    panelId: string,
    groupId: string,
    index?: number,
  ): Box[] | null {
    const { api, el } = this.twinApi("shadow");
    api.fromJSON(this.prepare(snap));
    if (!stackInto(api, panelId, groupId, index)) return null;
    return this.boxesOf(api, el, panelId);
  }

  /** The layout without `panelId`, measured on the lifted twin (what a drag aims at). */
  lift(panelId: string): Box[] {
    const { api, el } = this.twinApi("lifted");
    api.fromJSON(this.prepare(removePanel(this.api.toJSON(), panelId)));
    return this.boxesOf(api, el);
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

  /** FLIP: after a change, slide every group from where its panels were (the --k-dur token). */
  slideFrom(before: Map<string, DOMRect>, movedId: string): void {
    if (reducedMotion()) return;
    for (const g of this.api.groups) {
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
      const cancel = () => {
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
    if (sash instanceof HTMLElement) evenSash(sash);
  };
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
