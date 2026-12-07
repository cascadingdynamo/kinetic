/**
 * CardPicker: pick one of any number of things that look alike but for their shape and name (the
 * New Project dialog's templates). A `radiogroup` of cards in three equal columns
 * (`CARD_COLUMNS`), every card one fixed size, in a box that scrolls. For two to four short choices
 * that apply at once use a `SegmentedControl`; for a list of words, a `Select`.
 * The box is as tall as the rows `rowsFor` cards need, at most two and a half (the half row shows
 * there is more), and keeps that height whatever `items` holds: the caller passes the full count
 * once (the dialog's at open), so a filter never changes it. Its scrollbar's room is always held.
 * Each card shows its shape (a frame drawn at the item's aspect, or its `thumbnail` in that frame)
 * over its name: one fixed width with an ellipsis, the whole name as its tooltip while cut and
 * always its accessible name. The chosen card has the SegmentedControl's chosen look.
 * Keyboard: one Tab stop, the chosen card (or the first card shown when the chosen one is
 * filtered out: unchecked until chosen). Left and Right move one card and wrap; Up and Down move
 * one row and stay put at the ends; Home and End go to the first and last card. The card moved to
 * is chosen and scrolled into view (the box alone scrolls, never the dialog around it). Keys with a
 * modifier are left alone. Space or Enter chooses the focused card. No items: `empty` in the middle
 * of the same box (its owner announces it; the line itself is not a live region).
 * When the focused card leaves the list (a filter, a list that changes), the focus goes to the
 * card that is now the Tab stop, reached the way the lost one was; with no card left, to the
 * shell's fallback (the dialog), never the page's body.
 * The group always has a name: `label`, or `labelledBy`, the id of an element outside it (the
 * dialog's "Start from"). `className` is for placement only.
 */

import { type CSSProperties, type KeyboardEvent, useLayoutEffect, useRef } from "react";
import {
  CARD_COLUMNS,
  isGridKey,
  nextIndex,
  scrollToShow,
  viewportGaps,
  viewportRows,
} from "./card-grid-math.js";
import { focusModality, giveFocusBack, type Modality } from "./focus-modality.js";
import { isNode } from "./host-window.js";
import { Tooltip } from "./Tooltip.js";
import type { Text } from "./text.js";
import { useIsCut } from "./use-is-cut.js";

export interface CardPickerItem<T extends string> {
  id: T;
  name: Text<"label">;
  /** The item's size (a template's default size): its card's frame is drawn at this aspect. */
  shape: { width: number; height: number };
  /** An image shown in the frame. */
  thumbnail?: string;
}

/** The group's name: its own words, or the id of the element that names it. Never neither. */
export type CardPickerName =
  | { label: Text<"label">; labelledBy?: never }
  | { /** The id of the element that names the group. */ labelledBy: string; label?: never };

export type CardPickerProps<T extends string> = CardPickerName & {
  items: readonly CardPickerItem<T>[];
  value: T;
  onChange: (id: T) => void;
  /** The count the box's height is set from (the full list's, not the filtered one's). */
  rowsFor: number;
  /** Shown when `items` is empty (a search that matches nothing). */
  empty?: Text<"emptyTitle">;
  /** The Tab stop card takes the focus when its dialog opens (the kit Dialog's `data-autofocus`). */
  autoFocus?: boolean;
  className?: string;
};

/**
 * Whether the group still holds the focus after a card of it lost the focus: it moved to another
 * of its cards, or the card itself left the page (the browser names nowhere then). A move out, or
 * a script's blur to the page, lets it go.
 */
export function heldAfterBlur({
  targetConnected,
  related,
  inside,
}: {
  targetConnected: boolean;
  related: unknown;
  inside: (node: unknown) => boolean;
}): boolean {
  if (related !== null) return inside(related);
  return !targetConnected;
}

/** Whether the focus fell out of the box: on the page itself, nowhere, or somewhere else. */
export function focusFellOut(
  active: unknown,
  body: unknown,
  inside: (node: unknown) => boolean,
): boolean {
  return active === null || active === undefined || active === body || !inside(active);
}

export function CardPicker<T extends string>({
  label,
  labelledBy,
  items,
  value,
  onChange,
  rowsFor,
  empty,
  autoFocus = false,
  className,
}: CardPickerProps<T>) {
  const root = useRef<HTMLDivElement>(null);
  const group = useRef<HTMLDivElement>(null);
  // while one of the cards has the focus: how that card got it
  const held = useRef<{ how: Modality | undefined } | null>(null);
  const rows = viewportRows(rowsFor, CARD_COLUMNS);
  const box = {
    "--k-cardpicker-cols": CARD_COLUMNS,
    "--k-cardpicker-rows": rows,
    "--k-cardpicker-gaps": viewportGaps(rows),
  } as CSSProperties;
  // The Tab stop: the chosen card, or the first shown when the chosen one is filtered out.
  const stop = items.some((i) => i.id === value) ? value : items[0]?.id;

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || !isGridKey(e.key)) return;
    const from = items.findIndex((i) => i.id === (e.target as HTMLElement).dataset.id);
    if (from < 0) return;
    // held even where the focus stays (Down on the last row), so the box itself never scrolls
    e.preventDefault();
    const to = items[nextIndex(e.key, from, items.length, CARD_COLUMNS)];
    if (!to) return;
    if (to.id !== value) onChange(to.id);
    group.current
      ?.querySelector<HTMLElement>(`[data-id="${CSS.escape(to.id)}"]`)
      ?.focus({ preventScroll: true });
  };

  const inside = (n: unknown) => isNode(n) && (root.current?.contains(n) ?? false);
  // After each render: a focused card that left the list hands the focus to the Tab stop.
  useLayoutEffect(() => {
    const was = held.current;
    if (!was || !root.current) return;
    const doc = root.current.ownerDocument;
    if (!focusFellOut(doc.activeElement, doc.body, inside)) return;
    held.current = null;
    const stop = group.current?.querySelector<HTMLElement>("[role=radio][tabindex='0']") ?? null;
    stop?.focus({ preventScroll: true });
    if (giveFocusBack(stop, was.how) && stop && doc.activeElement === stop)
      held.current = { how: was.how };
  });

  return (
    <div
      ref={root}
      className={className ? `k-cardpicker ${className}` : "k-cardpicker"}
      style={box}
    >
      {items.length === 0 ? (
        <p className="k-cardpicker-empty">{empty}</p>
      ) : (
        <div
          ref={group}
          role="radiogroup"
          aria-label={labelledBy === undefined ? label : undefined}
          aria-labelledby={labelledBy}
          className="k-cardpicker-grid"
          onKeyDown={onKeyDown}
          onFocus={(e) => {
            if (e.target.getAttribute("role") !== "radio") return;
            held.current = { how: focusModality(e.target) };
            // only the box scrolls to show the card: never the dialog or page around it
            const r = root.current;
            if (!r) return;
            const b = r.getBoundingClientRect();
            const c = e.target.getBoundingClientRect();
            r.scrollTop = scrollToShow(
              { top: b.top, height: r.clientHeight, scrollTop: r.scrollTop },
              { top: c.top, height: c.height },
            );
          }}
          onBlur={(e) => {
            if (
              !heldAfterBlur({
                targetConnected: e.target.isConnected,
                related: e.relatedTarget,
                inside,
              })
            )
              held.current = null;
          }}
        >
          {items.map((item) => (
            <Card
              key={item.id}
              item={item}
              chosen={item.id === value}
              stop={item.id === stop}
              autoFocus={autoFocus && item.id === stop}
              onChoose={() => {
                if (item.id !== value) onChange(item.id);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** One card: its frame and name; its tooltip is its whole name while the name is cut. */
function Card<T extends string>({
  item,
  chosen,
  stop,
  autoFocus,
  onChoose,
}: {
  item: CardPickerItem<T>;
  chosen: boolean;
  stop: boolean;
  autoFocus: boolean;
  onChoose: () => void;
}) {
  const name = useRef<HTMLSpanElement>(null);
  const cut = useIsCut(name, [item.name]);
  const { width, height } = item.shape;
  // the frame's share of the thumbnail's long side, along each axis
  const frame = {
    "--k-cardpicker-fw": Math.min(1, width / height),
    "--k-cardpicker-fh": Math.min(1, height / width),
  } as CSSProperties;
  return (
    // always wrapped, so a name that becomes cut changes no markup around the card
    <Tooltip title={item.name} disabled={!cut}>
      {/* biome-ignore lint/a11y/useSemanticElements: a card of a radio group, drawn as one button */}
      <button
        type="button"
        role="radio"
        aria-checked={chosen}
        aria-label={item.name}
        tabIndex={stop ? 0 : -1}
        className="k-cardpicker-card"
        data-id={item.id}
        data-autofocus={autoFocus || undefined}
        onClick={onChoose}
      >
        <span className="k-cardpicker-thumb" aria-hidden="true">
          <span className="k-cardpicker-frame" style={frame}>
            {item.thumbnail !== undefined && (
              <img className="k-cardpicker-img" src={item.thumbnail} alt="" />
            )}
          </span>
        </span>
        <span ref={name} className="k-cardpicker-name">
          {item.name}
        </span>
      </button>
    </Tooltip>
  );
}
