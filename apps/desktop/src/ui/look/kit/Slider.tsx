/**
 * Slider: pick a number in a range by dragging. A native range input with a label above and an
 * optional hint below. `onChange` runs on every move (apply it live); `onCommit` runs once the
 * user lets go: pointer up, key up or leaving the slider (save it there); with
 * `keysCommit={false}` (a change that asks first: one question per edit, not per arrow press) key
 * presses only move it, and it commits on pointer up or when focus leaves. `valueText` is what a
 * screen reader says ("120 percent"). `name` is a fuller accessible name when the visible label
 * leans on a heading ("Interface size" for "Size"); it must contain the label (WCAG 2.5.3).
 * `labelledBy` names it by an element outside it (a settings row's label): no label of its own.
 */
import { useId } from "react";
import { idList } from "./ids.js";
import type { Text } from "./text.js";

export interface SliderProps {
  label: Text<"label">;
  name?: Text<"aria">;
  hint?: Text<"description">;
  min: number;
  max: number;
  step: number;
  value: number;
  valueText: (v: number) => Text<"aria" | "label">;
  onChange: (v: number) => void;
  onCommit: () => void;
  /** Whether each key press commits (default); false: only pointer up and leaving it do. */
  keysCommit?: boolean;
  /** The id of the element that names it (a settings row's label column); its own label and
      hint are not shown then. */
  labelledBy?: string | undefined;
  /** Ids of elements that describe it (a hint, an error). */
  describedBy?: string | undefined;
}

export function Slider({
  label,
  name,
  hint,
  min,
  max,
  step,
  value,
  valueText,
  onChange,
  onCommit,
  keysCommit = true,
  labelledBy,
  describedBy,
}: SliderProps) {
  const id = useId();
  return (
    <div className="k-field">
      {labelledBy === undefined && (
        <label className="k-field-label" htmlFor={id}>
          {label}
        </label>
      )}
      <input
        id={id}
        className="k-slider"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={labelledBy === undefined ? name : undefined}
        aria-labelledby={labelledBy}
        aria-describedby={idList(hint && labelledBy === undefined && `${id}-hint`, describedBy)}
        aria-valuetext={valueText(value)}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={onCommit}
        onKeyUp={keysCommit ? onCommit : undefined}
        onBlur={onCommit}
      />
      {hint && labelledBy === undefined && (
        <span id={`${id}-hint`} className="k-field-hint">
          {hint}
        </span>
      )}
    </div>
  );
}
