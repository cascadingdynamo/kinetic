/**
 * SegmentedControl: pick one of two to four options that apply at once, all in view (App |
 * Project, a setting with a few values). Five or more options are a `Select`; an on/off choice is
 * a `Toggle`. A `radiogroup` of radios named by `label`.
 * Keyboard: the chosen segment is the one Tab stop; Left/Up and Right/Down move to the previous
 * or next segment, wrapping, and choose it; a disabled one takes the focus without being chosen
 * (its tooltip shows and its reason is its description). Arrows with a modifier are left alone.
 * Space or Enter on a focused enabled segment chooses it.
 * Every segment has the width of the widest (one grid of equal columns), and the chosen one is
 * not bolder, so choosing or disabling a segment never moves anything. The chosen one is filled
 * (`--k-accent-fill`) with a ring that holds 3:1 (`--k-shadow-seg-chosen`), also when disabled. A
 * disabled segment stays in view, dimmed; its `disabledReason` is its tooltip and description.
 * `labelledBy` names the group by an element outside it (a settings row's label) instead of
 * `label`; `describedBy` adds descriptions. `className` is for placement only.
 */
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";
import { Tooltip } from "./Tooltip.js";
import type { Text } from "./text.js";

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
  value: V;
  onChange: (value: V) => void;
  className?: string;
  /** The id of the element that names the group (then `label` is not used as its name). */
  labelledBy?: string | undefined;
  /** Ids of elements that describe the group. */
  describedBy?: string | undefined;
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

export function SegmentedControl<V extends string>({
  label,
  options,
  value,
  onChange,
  className,
  labelledBy,
  describedBy,
}: SegmentedControlProps<V>) {
  const group = useRef<HTMLDivElement>(null);
  // Segments whose title is cut (a long translation in a narrow place): their tooltip is the
  // whole title. Measured after every render and whenever the group's size changes (a resized
  // window, a narrower pane) or the fonts finish loading; a change only when the set differs.
  const [cut, setCut] = useState<string>("");
  const measure = useRef(() => {});
  measure.current = () => {
    const now = [...(group.current?.querySelectorAll<HTMLElement>(".k-seg-item") ?? [])]
      .filter((b) => b.scrollWidth > b.clientWidth)
      .map((b) => b.dataset.value);
    const key = JSON.stringify(now);
    if (key !== cut) setCut(key);
  };
  useLayoutEffect(() => measure.current());
  useLayoutEffect(() => {
    const el = group.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(() => measure.current());
    seen.observe(el);
    // a web font arriving late changes the titles' widths without resizing the group
    const fonts = typeof document === "undefined" ? undefined : document.fonts;
    const again = () => measure.current();
    fonts?.addEventListener("loadingdone", again);
    return () => {
      seen.disconnect();
      fonts?.removeEventListener("loadingdone", again);
    };
  }, []);
  const isCut = (v: string) => (JSON.parse(cut || "[]") as string[]).includes(v);
  // The Tab stop: the chosen segment, or the first enabled one when the chosen one is disabled.
  const stop =
    options.find((o) => o.value === value && !o.disabled)?.value ??
    options.find((o) => !o.disabled)?.value;

  const onKeyDown = (e: KeyboardEvent) => {
    const dir = segmentArrow(e);
    if (dir === 0) return;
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
      {options.map((o) => {
        const segment = (
          // biome-ignore lint/a11y/useSemanticElements: a segment of a segmented control, drawn as one piece with its neighbours
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            tabIndex={o.value === stop ? 0 : -1}
            aria-disabled={o.disabled ? true : undefined}
            className="k-seg-item"
            data-value={o.value}
            onClick={() => {
              if (!o.disabled && o.value !== value) onChange(o.value);
            }}
          >
            {o.title}
          </button>
        );
        if (o.disabled && o.disabledReason !== undefined)
          return (
            <Tooltip key={o.value} title={o.disabledReason}>
              {segment}
            </Tooltip>
          );
        return isCut(o.value) ? (
          <Tooltip key={o.value} title={o.title}>
            {segment}
          </Tooltip>
        ) : (
          segment
        );
      })}
    </div>
  );
}
