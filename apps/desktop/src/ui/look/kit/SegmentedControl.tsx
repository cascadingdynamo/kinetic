/**
 * SegmentedControl: pick one of two to four options that apply at once, all in view (App |
 * Project, a setting with a few values). Five or more options are a `Select`; an on/off choice is
 * a `Toggle`. A `radiogroup` of radios named by `label`.
 * Keyboard: the chosen segment is the one Tab stop; Left/Up and Right/Down move to the previous
 * or next enabled segment and choose it, wrapping; a disabled one is skipped. Space or Enter on a
 * focused segment chooses it.
 * Every segment has the width of the widest (one grid of equal columns), and the chosen one is
 * not bolder, so choosing or disabling a segment never moves anything. A disabled segment stays in
 * view, dimmed; its `disabledReason` is its tooltip and description.
 * `className` is for placement only.
 */
import { type KeyboardEvent, useRef } from "react";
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
}

/**
 * The value an arrow key moves to from `from`: the next (`dir` 1) or previous (-1) enabled
 * option, wrapping; `from` itself when no other is enabled.
 */
export function stepSegment<V extends string>(
  options: readonly SegmentOption<V>[],
  from: V,
  dir: 1 | -1,
): V {
  const n = options.length;
  const i = options.findIndex((o) => o.value === from);
  for (let k = 1; k < n; k++) {
    const o = options[(((i + dir * k) % n) + n) % n];
    if (o && !o.disabled) return o.value;
  }
  return from;
}

export function SegmentedControl<V extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: SegmentedControlProps<V>) {
  const group = useRef<HTMLDivElement>(null);
  // The Tab stop: the chosen segment, or the first enabled one when the chosen one is disabled.
  const stop =
    options.find((o) => o.value === value && !o.disabled)?.value ??
    options.find((o) => !o.disabled)?.value;

  const onKeyDown = (e: KeyboardEvent) => {
    const dir =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (dir === 0) return;
    e.preventDefault();
    const from = (e.target as HTMLElement).dataset.value as V | undefined;
    if (from === undefined) return;
    const next = stepSegment(options, from, dir);
    if (next === from) return;
    onChange(next);
    group.current?.querySelector<HTMLButtonElement>(`[data-value="${CSS.escape(next)}"]`)?.focus();
  };

  return (
    <div
      ref={group}
      role="radiogroup"
      aria-label={label}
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
        return o.disabled && o.disabledReason !== undefined ? (
          <Tooltip key={o.value} title={o.disabledReason}>
            {segment}
          </Tooltip>
        ) : (
          segment
        );
      })}
    </div>
  );
}
