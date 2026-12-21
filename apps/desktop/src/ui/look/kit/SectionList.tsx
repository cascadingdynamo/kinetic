/**
 * SectionList: a vertical list of sections where one is shown in a pane beside it (the Settings
 * dialog's sections). A `tablist` (vertical) of tabs: the shown one is the one Tab stop (the first
 * while `value` is none of them);
 * Up/Down move to the previous or next section, wrapping, and show it; Home and End go to the
 * first and last. Arrows with a modifier are left alone.
 * Each item is its title (one line, an ellipsis when cut) and one badge slot at its end, always
 * there, so a count appearing or going moves nothing. The badge's words (`badge.words`, "2
 * changed settings") are the item's tooltip and its accessible description; a cut title is its
 * tooltip when it has no badge. `panel` is the id of the pane the tabs control.
 * `sizeFor`: titles beyond its own items that it is as wide as (another view's sections, such as
 * the Settings dialog's other tab), so the list's width is the same in every view: hidden rows
 * of the same make, out of the accessibility tree, that only give the list their width.
 * `keyboardFocusOnly`: after a mouse click these keys are the app's (`focusedByKeyboard`); reached
 * with the keyboard, the list has them.
 * `className` is for placement only.
 */
import { type KeyboardEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Badge, BadgeSlot } from "./Badge.js";
import { focusedByKeyboard } from "./focus-modality.js";
import { Tooltip } from "./Tooltip.js";
import type { Text } from "./text.js";

export interface SectionListItem<V extends string> {
  value: V;
  title: Text<"title">;
  /** A count or a state in the item's badge slot, with its words; null or absent: empty. */
  badge?: { icon: ReactNode; count?: number; words: Text<"status"> } | null;
}

export interface SectionListProps<V extends string> {
  label: Text<"aria">;
  items: readonly SectionListItem<V>[];
  value: V;
  onChange: (value: V) => void;
  /** The id of the pane that shows the chosen section. */
  panel?: string;
  /** Titles beyond `items` the list is as wide as (another view's), so its width never changes. */
  sizeFor?: readonly Text<"title">[];
  /** Leaves its keys to the app after a mouse click (see above). */
  keyboardFocusOnly?: boolean;
  className?: string;
}

/** The id of the tab for `value` in a list whose pane is `panel` (the pane's aria-labelledby). */
export function sectionTabId(panel: string, value: string): string {
  return `${panel}-tab-${value}`;
}

/** Where a key goes from item `i` of `n`: an index, or undefined for a key the list ignores. */
export function sectionKey(
  e: { key: string; shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean },
  i: number,
  n: number,
): number | undefined {
  if (n === 0 || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return undefined;
  if (e.key === "ArrowDown") return (i + 1) % n;
  if (e.key === "ArrowUp") return (i - 1 + n) % n;
  if (e.key === "Home") return 0;
  if (e.key === "End") return n - 1;
  return undefined;
}

export function SectionList<V extends string>({
  label,
  items,
  value,
  onChange,
  panel,
  sizeFor = [],
  keyboardFocusOnly,
  className,
}: SectionListProps<V>) {
  const list = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    if (keyboardFocusOnly && !focusedByKeyboard(e.target)) return;
    const from = items.findIndex((x) => x.value === (e.target as HTMLElement).dataset.value);
    if (from < 0) return;
    const to = sectionKey(e, from, items.length);
    if (to === undefined) return;
    e.preventDefault();
    const next = items[to];
    if (!next) return;
    if (next.value !== value) onChange(next.value);
    list.current
      ?.querySelector<HTMLButtonElement>(`[data-value="${CSS.escape(next.value)}"]`)
      ?.focus();
  };
  return (
    <div
      ref={list}
      role="tablist"
      aria-orientation="vertical"
      aria-label={label}
      className={className ? `k-seclist ${className}` : "k-seclist"}
      onKeyDown={onKeyDown}
    >
      {items.map((item, i) => (
        <SectionTab
          key={item.value}
          item={item}
          chosen={item.value === value}
          tabStop={item.value === value || (i === 0 && !items.some((x) => x.value === value))}
          panel={panel}
          onChoose={() => {
            if (item.value !== value) onChange(item.value);
          }}
        />
      ))}
      {sizeFor.length > 0 && (
        <div className="k-seclist-sizer" aria-hidden="true">
          {sizeFor.map((title) => (
            <span key={title} className="k-seclist-sizer-item">
              <span className="k-seclist-sizer-title">{title}</span>
              <BadgeSlot />
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function SectionTab<V extends string>({
  item,
  chosen,
  tabStop,
  panel,
  onChoose,
}: {
  item: SectionListItem<V>;
  chosen: boolean;
  tabStop: boolean;
  panel: string | undefined;
  onChoose: () => void;
}) {
  const titleEl = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again when the title changes
  useLayoutEffect(() => {
    const el = titleEl.current;
    setCut(!!el && el.scrollWidth > el.clientWidth);
  }, [item.title]);
  const words = item.badge?.words;
  const tab = (
    <button
      type="button"
      role="tab"
      id={panel === undefined ? undefined : sectionTabId(panel, item.value)}
      aria-selected={chosen}
      aria-controls={panel}
      aria-description={words || undefined}
      tabIndex={tabStop ? 0 : -1}
      className="k-seclist-item"
      data-value={item.value}
      onClick={onChoose}
    >
      <span ref={titleEl} className="k-seclist-title">
        {item.title}
      </span>
      <BadgeSlot>
        {item.badge && (
          <Badge
            tone="dim"
            icon={item.badge.icon}
            {...(item.badge.count === undefined ? {} : { count: item.badge.count })}
            name="section"
          />
        )}
      </BadgeSlot>
    </button>
  );
  const tip = words || (cut ? item.title : undefined);
  return tip ? (
    <Tooltip title={tip} describe={false}>
      {tab}
    </Tooltip>
  ) : (
    tab
  );
}
