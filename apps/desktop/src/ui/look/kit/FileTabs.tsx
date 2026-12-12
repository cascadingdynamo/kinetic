/**
 * FileTabs: a strip of open things, one shown (the Code Editor's files). A `tablist` of tabs:
 * the shown one is the one Tab stop; Left and Right (Up and Down when `orientation` is
 * "vertical") move to the previous or next tab, wrapping, and show it; Home and End go to the
 * first and last. Arrows with a modifier are left alone. A key keeps the keyboard in the strip:
 * `onChange` says how the tab was chosen (`"key"`, `"pointer"` or `"list"`), so the caller moves
 * the keyboard on only when it wasn't a key.
 * Each tab is an icon, its name at one fixed width (`--k-filetab-name-w`, an ellipsis when cut)
 * and one slot after it, always there, so nothing moves: the slot holds the dirty dot (`dirty`)
 * or the close X, a 24 px target (`--k-filetab-slot`). The X shows on the shown tab and on a tab
 * under the pointer or the keyboard; a dirty tab shows its dot instead until the pointer is on
 * it. The X is pointer-only (a middle click on the tab closes it too): the keyboard closes with
 * the owner's command, named on each tab by `closeKeys` (`aria-keyshortcuts`), so a tab reads
 * once. The tooltip is the tab's `tip` (its whole name, and its state). `gone` greys the name and
 * strikes it through (its file no longer exists). `panel` is the id of the pane the tabs control.
 * `className` is for placement only.
 *
 * Tabs with no room (the dock strip's More pattern, #93, with its pure `fitTabs`): only whole
 * tabs show, the chosen one always; the tabs shown before stay while they fit. The kit
 * MoreButton lies over the strip's empty end, so nothing moves when it comes or goes; it lists the
 * hidden tabs (`more.label` names how many) below the row or beside the column. A name shows
 * that tab and its X closes it (`more.close`). An arrow onto a hidden tab shows it.
 */
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CloseIcon } from "../icons.js";
import { lastModality } from "./focus-modality.js";
import { hostDocument } from "./host-window.js";
import { type FilterWords, Menu, type MenuEntry } from "./Menu.js";
import { MORE_COMPACT, MoreButton } from "./MoreButton.js";
import { Tooltip } from "./Tooltip.js";
import { fitTabs } from "./tab-fit.js";
import type { Text } from "./text.js";

export interface FileTab<V extends string> {
  value: V;
  /** The name shown (cut to one width). */
  name: Text<"label">;
  /** The name in the list of tabs with no room. */
  listName: Text<"menu" | "title">;
  icon: ReactNode;
  /** The tooltip and the accessible description: the whole name, and its state. */
  tip: Text<"tooltip">;
  dirty?: boolean;
  gone?: boolean;
}

/** How a tab was chosen: an arrow, Home or End in the strip; the pointer; the list of the tabs
    with no room. */
export type FileTabHow = "key" | "pointer" | "list";

export interface FileTabsProps<V extends string> {
  label: Text<"aria">;
  tabs: readonly FileTab<V>[];
  value: V | null;
  onChange: (value: V, how: FileTabHow) => void;
  onClose: (value: V) => void;
  /** The keys that close the shown tab (`aria-keyshortcuts`, "Control+W"). */
  closeKeys?: string | undefined;
  /** The words of the list of tabs with no room: its button's name ("2 more files"), the list's
      name, and each row's X ("Close Title.ts"). */
  more: {
    label: (count: number) => Text<"tooltip" | "aria">;
    list: Text<"aria">;
    filter?: FilterWords;
    close: (tab: FileTab<V>) => Text<"button" | "aria">;
  };
  /** The id of the pane that shows the chosen tab. */
  panel?: string;
  orientation?: "horizontal" | "vertical";
  className?: string;
}

/** The id of the tab for `value` in a strip whose pane is `panel` (the pane's aria-labelledby). */
export function fileTabId(panel: string, value: string): string {
  return `${panel}-tab-${value}`;
}

/** Where a key goes from tab `i` of `n`: an index, or undefined for a key the strip ignores. */
export function fileTabKey(
  e: { key: string; shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean },
  i: number,
  n: number,
  orientation: "horizontal" | "vertical" = "horizontal",
): number | undefined {
  if (n === 0 || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return undefined;
  const [back, on] =
    orientation === "vertical" ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
  if (e.key === on) return (i + 1) % n;
  if (e.key === back) return (i - 1 + n) % n;
  if (e.key === "Home") return 0;
  if (e.key === "End") return n - 1;
  return undefined;
}

export function FileTabs<V extends string>({
  label,
  tabs,
  value,
  onChange,
  onClose,
  closeKeys,
  more,
  panel,
  orientation = "horizontal",
  className,
}: FileTabsProps<V>) {
  const box = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const vertical = orientation === "vertical";
  /** The tabs with no room (their values). */
  const [out, setOut] = useState<ReadonlySet<string>>(() => new Set());
  /** The list's place, while it is open. */
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  /** A tab the keyboard goes to once it is in the strip (an arrow onto a hidden tab). */
  const focusNext = useRef<string | null>(null);
  /** One tab's length along the strip (every tab is one make), kept for the hidden ones. */
  const tabLen = useRef(0);

  const tabEl = useCallback(
    (v: string) =>
      strip.current?.querySelector<HTMLButtonElement>(`[data-value="${CSS.escape(v)}"]`) ?? null,
    [],
  );

  const fit = useCallback(() => {
    const s = strip.current;
    if (!s) return;
    const len = (el: HTMLElement) => (vertical ? el.offsetHeight : el.offsetWidth);
    const seen = s.querySelector<HTMLElement>(".k-filetab:not([data-out])");
    if (seen) tabLen.current = len(seen);
    const room = vertical ? s.clientHeight : s.clientWidth;
    const values = tabs.map((t) => t.value as string);
    const shown = fitTabs({
      widths: values.map(() => tabLen.current),
      active: value === null ? -1 : values.indexOf(value),
      room,
      more: moreBtn.current ? len(moreBtn.current) : 0,
      kept: values.map((v) => !out.has(v)),
    }).shown;
    const next = new Set(values.filter((_, i) => !shown[i]));
    if (next.size !== out.size || [...next].some((v) => !out.has(v))) setOut(next);
  }, [tabs, value, out, vertical]);

  // every change of the tabs or the chosen one, before paint: nothing shows and then hides
  useLayoutEffect(fit);
  useLayoutEffect(() => {
    const s = strip.current;
    if (!s) return;
    const win = s.ownerDocument.defaultView;
    if (!win) return;
    const ro = new win.ResizeObserver(() => fit());
    ro.observe(s);
    return () => ro.disconnect();
  }, [fit]);
  // the keyboard's tab, once it is in the strip
  useLayoutEffect(() => {
    const v = focusNext.current;
    if (v === null || out.has(v)) return;
    focusNext.current = null;
    tabEl(v)?.focus();
  });

  const onKeyDown = (e: KeyboardEvent) => {
    const from = tabs.findIndex((x) => x.value === (e.target as HTMLElement).dataset.value);
    if (from < 0) return;
    const to = fileTabKey(e, from, tabs.length, orientation);
    if (to === undefined) return;
    e.preventDefault();
    const next = tabs[to];
    if (!next) return;
    focusNext.current = next.value;
    if (next.value !== value) onChange(next.value, "key");
    else tabEl(next.value)?.focus();
  };

  const hidden = tabs.filter((t) => out.has(t.value));
  // nothing hidden any more: the list closes
  if (at && hidden.length === 0) setAt(null);
  const items: MenuEntry[] = hidden.map((tab) => ({
    id: tab.value,
    label: tab.listName,
    onSelect: () => {
      if (lastModality() === "keyboard") focusNext.current = tab.value;
      onChange(tab.value, "list");
    },
    remove: { label: more.close(tab), onSelect: () => onClose(tab.value) },
  }));
  const openList = () => {
    const b = moreBtn.current?.getBoundingClientRect();
    const s = strip.current?.getBoundingClientRect();
    if (!b || !s || hidden.length === 0) return;
    const anchor = vertical ? { x: s.right, y: b.bottom } : { x: b.right, y: s.bottom };
    setAt(at ? null : anchor);
  };

  const base = vertical ? "k-filetabs k-filetabs--vertical" : "k-filetabs";
  const cls = className ? `${base} ${className}` : base;
  return (
    <div ref={box} className={cls} {...(vertical ? { [MORE_COMPACT]: "" } : {})}>
      <div
        ref={strip}
        role="tablist"
        aria-orientation={orientation}
        aria-label={label}
        className="k-filetabs-strip"
        onKeyDown={onKeyDown}
      >
        {tabs.map((tab) => {
          const chosen = tab.value === value;
          const press = (e: MouseEvent) => {
            // the X (pointer only) closes; anywhere else shows the tab
            if ((e.target as Element).closest(".k-filetab-x")) onClose(tab.value);
            else if (!chosen) onChange(tab.value, "pointer");
          };
          return (
            <Tooltip key={tab.value} title={tab.tip}>
              <button
                type="button"
                role="tab"
                id={panel === undefined ? undefined : fileTabId(panel, tab.value)}
                aria-selected={chosen}
                aria-controls={panel}
                aria-keyshortcuts={closeKeys}
                tabIndex={chosen ? 0 : -1}
                className="k-filetab"
                data-value={tab.value}
                data-dirty={tab.dirty || undefined}
                data-gone={tab.gone || undefined}
                data-out={out.has(tab.value) || undefined}
                onClick={press}
                onAuxClick={(e) => {
                  if (e.button === 1) onClose(tab.value);
                }}
              >
                <span className="k-filetab-icon">{tab.icon}</span>
                <span className="k-filetab-name">{tab.name}</span>
                <span className="k-filetab-slot">
                  <span className="k-filetab-dot" aria-hidden="true" />
                  <span className="k-filetab-x" aria-hidden="true">
                    <CloseIcon size="xs" />
                  </span>
                </span>
              </button>
            </Tooltip>
          );
        })}
      </div>
      <MoreButton
        ref={moreBtn}
        className="k-filetabs-more"
        count={hidden.length}
        label={more.label(hidden.length)}
        expanded={at !== null}
        onOpen={openList}
      />
      {at &&
        createPortal(
          <Menu
            at={at}
            align={vertical ? "start" : "end"}
            placement={vertical ? "above" : "below"}
            fixedSide
            opener={moreBtn.current}
            label={more.list}
            {...(more.filter && items.length > 8 ? { filter: more.filter } : {})}
            items={items}
            onClose={() => setAt(null)}
          />,
          hostDocument(moreBtn.current).body,
        )}
    </div>
  );
}
