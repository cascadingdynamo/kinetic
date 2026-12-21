/**
 * SegmentedControl: pick one of two to four options that apply at once, all in view (App |
 * Project, a setting with a few values). Five or more options are a `Select`; an on/off choice is
 * a `Toggle`. A `radiogroup` of radios named by `label`.
 * Keyboard: the chosen segment is the one Tab stop; Left/Up and Right/Down move to the previous
 * or next segment, wrapping, and choose it; a disabled one takes the focus without being chosen
 * (its tooltip shows and its reason is its description). Arrows with a modifier are left alone.
 * Space or Enter on a focused enabled segment chooses it. Pressing the chosen one does nothing,
 * unless the owner asks with `onRepeat` (never from an arrow key, nor from the select); only then
 * does the chosen one answer the pointer.
 * Every segment has the width of the widest (one grid of equal columns), and the chosen one is
 * not bolder, so choosing or disabling a segment never moves anything. The chosen one is filled
 * (`--k-accent-fill`) with a ring that holds 3:1 (`--k-shadow-seg-chosen`), also when disabled. A
 * disabled segment stays in view, dimmed; its `disabledReason` is its tooltip and description.
 * A title that doesn't fit ends in an ellipsis and has its whole words as its tooltip (measured by
 * `useIsCut`: after a render, on resize, when the fonts load). `whenCut="select"` instead turns
 * the whole control into a `Select` of the same height while any title would be cut: it then
 * fills its column, measures the room against a hidden copy of the titles at their natural width
 * (so what it shows never feeds back into the measure), and the keyboard moves to the new control
 * with the same modality when it was in the old one. A settings row's choice uses it; App |
 * Project keeps the ellipsis.
 * `keyboardFocusOnly`: after a mouse click the arrows are the app's (`focusedByKeyboard`, as Space
 * always is); reached with the keyboard, the control has them.
 * `labelledBy` names the group by an element outside it (a settings row's label) instead of
 * `label`; `describedBy` adds descriptions. `className` is for placement only.
 */

import { type KeyboardEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { focusedByKeyboard, focusModality, type Modality, restoreFocus } from "./focus-modality.js";
import { hostDocument, hostWindow } from "./host-window.js";
import { idList } from "./ids.js";
import { Select } from "./Select.js";
import { Tooltip } from "./Tooltip.js";
import type { Text } from "./text.js";
import { useIsCut } from "./use-is-cut.js";
import { VisuallyHidden } from "./VisuallyHidden.js";

export interface SegmentOption<V extends string> {
  value: V;
  title: Text<"label">;
  disabled?: boolean;
  /** Why it can't be chosen now: its tooltip (one sentence). */
  disabledReason?: Text<"tooltip">;
}

export interface SegmentedControlProps<V extends string> {
  label: Text<"aria">;
  options: readonly SegmentOption<V>[];
  /** The chosen one; undefined: none (a stored value that can't be used). */
  value: V | undefined;
  onChange: (value: V) => void;
  /** The chosen segment was pressed again: only for a choice that can be applied anew. */
  onRepeat?: (value: V) => void;
  className?: string;
  /** The id of the element that names the group (then `label` is not used as its name). */
  labelledBy?: string | undefined;
  /** Ids of elements that describe the group. */
  describedBy?: string | undefined;
  /** "select": a `Select` in its place while its titles would be cut (see above). */
  whenCut?: "ellipsis" | "select";
  /** Leaves the arrows to the app after a mouse click (see above). */
  keyboardFocusOnly?: boolean;
}

/**
 * Where an arrow key goes from `from`: the next (`dir` 1) or previous (-1) segment, wrapping.
 * An enabled one is chosen too; a disabled one only takes the focus, so its reason (tooltip and
 * description) reaches a keyboard user, as a disabled menu item does. With one segment, nothing
 * moves.
 */
export function segmentKey<V extends string>(
  options: readonly SegmentOption<V>[],
  from: V,
  dir: 1 | -1,
): { focus: V; choose: boolean } {
  const n = options.length;
  const i = options.findIndex((o) => o.value === from);
  const next = n > 1 ? options[(((i + dir) % n) + n) % n] : undefined;
  if (!next || next.value === from) return { focus: from, choose: false };
  return { focus: next.value, choose: !next.disabled };
}

/** The step an arrow key asks for: 1, -1, or 0 for any other key or an arrow with a modifier
    (which may be a shortcut). */
export function segmentArrow(e: {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
}): 1 | -1 | 0 {
  if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return 0;
  if (e.key === "ArrowRight" || e.key === "ArrowDown") return 1;
  if (e.key === "ArrowLeft" || e.key === "ArrowUp") return -1;
  return 0;
}

/** Whether the segments fit: their whole box (`need`, border included) within the cell's
    `room`; a cell not laid out yet (no room) keeps the segments. */
export function segmentsFit(room: number, need: number): boolean {
  return room === 0 || need <= room;
}

export function SegmentedControl<V extends string>(props: SegmentedControlProps<V>) {
  return props.whenCut === "select" ? <SegmentedOrSelect {...props} /> : <Segments {...props} />;
}

/**
 * The control in a cell as wide as its column: the segments while their titles fit at their
 * natural width, else a select. The copy of the titles is hidden, inert and placed out of the
 * flow, so swapping the control never changes what is measured.
 */
function SegmentedOrSelect<V extends string>(props: SegmentedControlProps<V>) {
  const { label, options, value, onChange, labelledBy, describedBy } = props;
  const cell = useRef<HTMLDivElement>(null);
  const copy = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(true);
  const shown = useRef(true);
  // where the keyboard was when the control swapped, to put it in the new one
  const moving = useRef<{ how: Modality | undefined } | null>(null);
  const measure = useRef(() => {});
  measure.current = () => {
    const room = cell.current?.getBoundingClientRect().width ?? 0;
    const need = copy.current?.getBoundingClientRect().width ?? 0;
    const now = segmentsFit(room, need);
    if (now === shown.current) return;
    const active = hostDocument(cell.current).activeElement;
    moving.current = cell.current?.contains(active) ? { how: focusModality(active) } : null;
    shown.current = now;
    setFits(now);
  };
  const titles = JSON.stringify(options.map((o) => o.title));
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again when the titles change
  useLayoutEffect(() => measure.current(), [titles]);
  useLayoutEffect(() => {
    const el = cell.current;
    // the fonts and the size of the window it is drawn in (ADR 0016)
    const fonts = el?.ownerDocument.fonts;
    const again = () => measure.current();
    fonts?.addEventListener("loadingdone", again);
    const Observer = el ? hostWindow(el).ResizeObserver : undefined;
    const observer = el && Observer ? new Observer(again) : null;
    if (el) observer?.observe(el);
    return () => {
      observer?.disconnect();
      fonts?.removeEventListener("loadingdone", again);
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: after each swap
  useLayoutEffect(() => {
    const was = moving.current;
    moving.current = null;
    if (!was) return;
    const next = cell.current?.querySelector<HTMLElement>("select, [role=radio][tabindex='0']");
    if (next) restoreFocus(next, was.how);
  }, [fits]);
  return (
    <div ref={cell} className="k-seg-cell">
      <div className="k-seg-measure" aria-hidden="true" inert>
        <div ref={copy} className="k-seg k-seg-copy">
          {options.map((o) => (
            <span key={o.value} className="k-seg-item">
              {o.title}
            </span>
          ))}
        </div>
      </div>
      {fits ? <Segments {...props} /> : <SegmentSelect {...props} />}
    </div>
  );
}

/**
 * The select a segmented choice becomes when its titles would be cut: a disabled choice stays
 * listed and disabled; when the chosen one is disabled, its reason is the select's description.
 */
export function SegmentSelect<V extends string>({
  label,
  options,
  value,
  onChange,
  labelledBy,
  describedBy,
}: SegmentedControlProps<V>) {
  const reasonId = useId();
  const chosen = options.find((o) => o.value === value);
  const reason = chosen?.disabled ? chosen.disabledReason : undefined;
  return (
    <>
      <Select
        label={label}
        labelledBy={labelledBy}
        describedBy={idList(describedBy, reason !== undefined && reasonId)}
        value={value}
        options={options.map((o) => ({ value: o.value, label: o.title, disabled: o.disabled }))}
        onChange={onChange}
      />
      {reason !== undefined && (
        <VisuallyHidden id={reasonId} describes>
          {reason}
        </VisuallyHidden>
      )}
    </>
  );
}

function Segments<V extends string>({
  label,
  options,
  value,
  onChange,
  onRepeat,
  className,
  labelledBy,
  describedBy,
  keyboardFocusOnly,
}: SegmentedControlProps<V>) {
  const group = useRef<HTMLDivElement>(null);
  // The Tab stop: the chosen segment, or the first enabled one when the chosen one is disabled.
  const stop =
    options.find((o) => o.value === value && !o.disabled)?.value ??
    options.find((o) => !o.disabled)?.value;

  const onKeyDown = (e: KeyboardEvent) => {
    const dir = segmentArrow(e);
    if (dir === 0 || (keyboardFocusOnly && !focusedByKeyboard(e.target))) return;
    e.preventDefault();
    const from = (e.target as HTMLElement).dataset.value as V | undefined;
    if (from === undefined) return;
    const { focus, choose } = segmentKey(options, from, dir);
    if (focus === from) return;
    if (choose) onChange(focus);
    group.current?.querySelector<HTMLButtonElement>(`[data-value="${CSS.escape(focus)}"]`)?.focus();
  };

  return (
    <div
      ref={group}
      role="radiogroup"
      aria-label={labelledBy === undefined ? label : undefined}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      className={className ? `k-seg ${className}` : "k-seg"}
      onKeyDown={onKeyDown}
    >
      {options.map((o) => (
        <Segment
          key={o.value}
          option={o}
          chosen={o.value === value}
          stop={o.value === stop}
          repeats={o.value === value && !o.disabled && onRepeat !== undefined}
          onChoose={() => {
            if (!o.disabled) (o.value === value ? onRepeat : onChange)?.(o.value);
          }}
        />
      ))}
    </div>
  );
}

/** One segment: its tooltip is its disabled reason, or its whole title while that is cut. */
function Segment<V extends string>({
  option: o,
  chosen,
  stop,
  repeats,
  onChoose,
}: {
  option: SegmentOption<V>;
  chosen: boolean;
  stop: boolean;
  /** Pressing it again does something. */
  repeats: boolean;
  onChoose: () => void;
}) {
  const el = useRef<HTMLButtonElement>(null);
  const cut = useIsCut(el, [o.title]);
  const segment = (
    // biome-ignore lint/a11y/useSemanticElements: a segment of a segmented control, drawn as one piece with its neighbours
    <button
      ref={el}
      type="button"
      role="radio"
      aria-checked={chosen}
      tabIndex={stop ? 0 : -1}
      aria-disabled={o.disabled ? true : undefined}
      className={repeats ? "k-seg-item k-seg-item--repeat" : "k-seg-item"}
      data-value={o.value}
      onClick={onChoose}
    >
      {o.title}
    </button>
  );
  if (o.disabled && o.disabledReason !== undefined)
    return <Tooltip title={o.disabledReason}>{segment}</Tooltip>;
  return cut ? <Tooltip title={o.title}>{segment}</Tooltip> : segment;
}
