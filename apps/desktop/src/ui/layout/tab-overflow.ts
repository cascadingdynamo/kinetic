/* A narrow strip (#93): which tabs it shows, and its overflow button. Dockview's own overflow
   list is off (it listed the shown tab too, kept a tab half shown and opened at the pointer).
   Each group's right header action holds the button (TabMore); this file measures the strip and
   hides the tabs that do not fit whole (`k-tab-out`, layout.css), after tab-fit.ts decides.
   The button lies over the strip's empty end (it takes no room in the row), so nothing in the
   strip moves when it comes or goes; once any tab is hidden, the shown tabs keep clear of it. */

import type { DockviewGroupPanel, IGroupHeaderProps, IHeaderActionsRenderer } from "dockview-core";
import { hostDocument, hostWindow, isHTMLElement, isNode } from "../look/kit/host-window.js";
import { MORE_COMPACT } from "../look/kit/MoreButton.js";
import { fitTabs } from "../look/kit/tab-fit.js";
import { type HiddenTab, type MoreSource, mountTabMore } from "./TabMore.js";

/** The class of a tab the strip has no room for (display: none). */
export const OUT = "k-tab-out";

/** The class of a shown tab wider than the strip's room beside the button: its width stops at
    `--k-tab-cap` and its title ends in an ellipsis (layout.css). */
const CAPPED = "k-tab-capped";

/** The class of a shown tab with no room for its close button beside the button (layout.css). */
const BARE = "k-tab-bare";

const tabCells = (list: Element): HTMLElement[] =>
  [...list.children].filter(
    (c): c is HTMLElement => isHTMLElement(c) && c.classList.contains("dv-tab"),
  );

/** Keyboard focus on panel `panelId`'s tab cell in `root` (where the strip's keys and ring are),
    on the next frame if it is not there or not shown yet. */
export function focusTabCell(root: ParentNode, panelId: string, retry = true): void {
  const tab = root
    .querySelector(`.k-tab[data-panel="${CSS.escape(panelId)}"]`)
    ?.closest<HTMLElement>(".dv-tab");
  if (tab && !tab.classList.contains(OUT)) {
    // the strip's one Tab stop moves with the keyboard (Dockview's roving tabindex)
    for (const c of tab.parentElement ? tabCells(tab.parentElement) : []) c.tabIndex = -1;
    tab.tabIndex = 0;
    tab.focus({ preventScroll: true });
    if (tab.ownerDocument.activeElement === tab) return;
  }
  if (retry)
    hostWindow(isNode(root) ? root : null).requestAnimationFrame(() =>
      focusTabCell(root, panelId, false),
    );
}

const panelOf = (cell: Element): string | undefined =>
  cell.querySelector<HTMLElement>(":scope > .k-tab")?.dataset.panel;

/**
 * (The look guard bans setting `tabIndex` in a file that also listens for keys or the pointer.
 * This file sets the strip's roving `tabIndex` but adds no listener: the Dock in
 * dockview-adapter.ts listens and calls `stepShownTab`. Keep that split.)
 *
 * Left/Right, Home/End on a focused tab of a strip with hidden tabs: Dockview's tablist would
 * move the keyboard onto a hidden tab (and lose it); this moves among the shown ones instead.
 * Returns true when it handled the key.
 */
export function stepShownTab(e: KeyboardEvent): boolean {
  const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
  if (!keys.includes(e.key) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
  const cell = isHTMLElement(e.target) && e.target.matches(".dv-tab") ? e.target : null;
  const list = cell?.parentElement;
  if (!cell || !list) return false;
  const all = tabCells(list);
  if (!all.some((c) => c.classList.contains(OUT))) return false;
  const shown = all.filter((c) => !c.classList.contains(OUT));
  const i = shown.indexOf(cell);
  const last = shown.length - 1;
  const to =
    e.key === "Home"
      ? 0
      : e.key === "End"
        ? last
        : Math.max(0, Math.min(last, i + (e.key === "ArrowRight" ? 1 : -1)));
  const next = shown[to];
  if (!next) return false;
  for (const c of all) c.tabIndex = c === next ? 0 : -1;
  next.focus();
  return true;
}

/** The overflow button of one group's strip (Dockview's right header action). */
export class TabOverflow implements IHeaderActionsRenderer {
  // Dockview's strip is drawn in the main window (a pop-out moves a panel's content, not its
  // strip: ADR 0016)
  readonly element = hostDocument(null).createElement("div");
  private listed: readonly HiddenTab[] = [];
  /** the panels the strip showed after the last fit: they stay while they still fit */
  private shownIds = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private offs: (() => void)[] = [];
  private gone = false;

  constructor(private readonly group: DockviewGroupPanel) {
    this.element.className = "k-tab-more";
  }

  init(_p: IGroupHeaderProps): void {
    const g = this.group;
    const src: MoreSource = {
      get: () => this.listed,
      subscribe: (cb) => {
        this.listeners.add(cb);
        return () => this.listeners.delete(cb);
      },
      show: (id, keyboard) => {
        g.panels.find((p) => p.id === id)?.api.setActive();
        this.fit(); // at once: the tab is in the strip before the keyboard goes to it
        if (keyboard) focusTabCell(g.element, id);
      },
      close: (id) => g.panels.find((p) => p.id === id)?.api.close(),
      bottom: () => this.head()?.getBoundingClientRect().bottom ?? 0,
      focusShown: () => {
        const a = g.activePanel;
        if (a) focusTabCell(g.element, a.id);
      },
    };
    this.offs.push(mountTabMore(this.element, src));
    const d = g.api.onDidActivePanelChange(() => this.fit());
    this.offs.push(() => d.dispose());
    // Dockview puts this element in the strip right after init.
    queueMicrotask(() => this.watch());
  }

  /** The strip (Dockview's header): this element's container's parent. */
  private head(): HTMLElement | null {
    const h = this.element.parentElement?.parentElement;
    return h?.classList.contains("dv-tabs-and-actions-container") ? h : null;
  }

  private list(): HTMLElement | null {
    return this.head()?.querySelector<HTMLElement>(".dv-tabs-container") ?? null;
  }

  private watch(): void {
    if (this.gone) return;
    const head = this.head();
    const list = this.list();
    if (!head || !list) return;
    // The strip's width (a resize, a divider), and the tabs (added, closed, moved, renamed, a
    // badge): measured again before the next paint. Only the strip's own box is observed, which
    // hiding a tab never changes, so a fit never sets off another.
    const win = hostWindow(head);
    const ro = new win.ResizeObserver(() => this.fit());
    ro.observe(head);
    const mo = new MutationObserver(() => this.fit());
    mo.observe(list, { childList: true, subtree: true, characterData: true });
    const fonts = () => this.fit();
    win.document.fonts?.addEventListener("loadingdone", fonts);
    this.offs.push(() => {
      ro.disconnect();
      mo.disconnect();
      win.document.fonts?.removeEventListener("loadingdone", fonts);
    });
    this.fit();
  }

  /** Measures every tab whole (all shown for the measure, in the same task, so nothing paints
      in between), decides, and hides the ones that do not fit. */
  fit(): void {
    const head = this.head();
    const list = this.list();
    if (this.gone || !head || !list) return;
    const cells = tabCells(list);
    for (const c of cells) {
      c.classList.remove(OUT, CAPPED, BARE);
      c.style.removeProperty("--k-tab-cap");
    }
    // the button whole, then with the chevron alone (no paint in between)
    this.element.removeAttribute(MORE_COMPACT);
    const more = this.element.getBoundingClientRect().width;
    this.element.setAttribute(MORE_COMPACT, "");
    const slim = this.element.getBoundingClientRect().width;
    this.element.removeAttribute(MORE_COMPACT);
    const widths = cells.map((c) => c.getBoundingClientRect().width);
    const win = hostWindow(head);
    const s = win.getComputedStyle(head);
    let room =
      head.clientWidth -
      (Number.parseFloat(s.paddingLeft) || 0) -
      (Number.parseFloat(s.paddingRight) || 0);
    // anything else in the row (Dockview's empty action slots) takes its share
    for (const c of head.children) {
      if (c.matches(".dv-scrollable, .dv-void-container, .dv-right-actions-container")) continue;
      room -= c.getBoundingClientRect().width;
    }
    const ids = cells.map(panelOf);
    const active = cells.findIndex((c) => c.classList.contains("dv-active-tab"));
    // the shown tab without its title: what it needs to keep its close button; and without its
    // close button too (and the gap before it): its padding
    const own = cells[active];
    const w = (sel: string) => own?.querySelector(sel)?.getBoundingClientRect().width ?? 0;
    const tab = own?.querySelector(".k-tab");
    const gap = tab ? Number.parseFloat(win.getComputedStyle(tab).columnGap) || 0 : 0;
    const least = own ? (widths[active] ?? 0) - w(".k-tab-title") - w(".k-tab-slot") : 0;
    const bare = Math.max(0, least - w(".k-tab-close") - gap);
    const fit = fitTabs({
      widths,
      active,
      room,
      more,
      kept: ids.map((id) => id !== undefined && this.shownIds.has(id)),
      least,
      slim,
      bare,
    });
    const { shown, cap, button } = fit;
    // The keyboard on the button when it goes (nothing hidden any more, or no room for it): it
    // goes to the shown tab rather than fall to the page. Read before the button changes.
    const a = this.element.ownerDocument.activeElement;
    const wasOnButton = !!a && this.element.contains(a);
    // too narrow for the button whole: it drops its count, or steps aside (tab-fit.ts)
    if (fit.slim) this.element.setAttribute(MORE_COMPACT, "");
    this.element.classList.toggle("k-tab-more--aside", !button);
    cells.forEach((c, i) => {
      c.classList.toggle(OUT, !shown[i]);
    });
    if (cap !== null && own) {
      own.classList.add(CAPPED);
      own.classList.toggle(BARE, fit.bare);
      own.style.setProperty("--k-tab-cap", `${cap}px`);
    }
    this.shownIds = new Set(ids.filter((id, i): id is string => !!id && !!shown[i]));
    // A hidden tab never holds the strip's one Tab stop: it goes back to the shown tab.
    if (cells.some((c, i) => !shown[i] && c.tabIndex === 0)) {
      for (const c of cells) c.tabIndex = c.classList.contains("dv-active-tab") ? 0 : -1;
    }
    const titles = new Map(this.group.panels.map((p) => [p.id, p.title ?? p.id]));
    const listed: HiddenTab[] = cells.flatMap((c, i) => {
      const id = panelOf(c);
      return shown[i] || id === undefined ? [] : [{ id, title: titles.get(id) ?? id }];
    });
    // the shown tab with no room for its X is listed too, first, so the pointer can close it
    // (owner: "If the X is hidden, it gets moved into More")
    const ownId = own && fit.bare ? panelOf(own) : undefined;
    if (ownId !== undefined && listed.length > 0)
      listed.unshift({ id: ownId, title: titles.get(ownId) ?? ownId, current: true });
    const same =
      listed.length === this.listed.length &&
      listed.every(
        (h, i) =>
          h.id === this.listed[i]?.id &&
          h.title === this.listed[i]?.title &&
          !!h.current === !!this.listed[i]?.current,
      );
    if (!same) {
      this.listed = listed;
      for (const l of this.listeners) l();
    }
    if (wasOnButton && (listed.every((h) => h.current) || !button)) {
      win.requestAnimationFrame(() => {
        const doc = this.element.ownerDocument;
        const now = doc.activeElement;
        const id = this.group.activePanel?.id;
        if (id && (!now || now === doc.body || this.element.contains(now))) {
          focusTabCell(this.group.element, id);
        }
      });
    }
  }

  dispose(): void {
    this.gone = true;
    for (const off of this.offs) off();
    this.offs = [];
    this.listeners.clear();
  }
}
