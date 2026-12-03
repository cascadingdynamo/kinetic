/**
 * Slider: pick a number in a range by dragging. A native range input with a label above and an
 * optional hint below. `onChange` runs on every move (apply it live); `onCommit` runs once the
 * user lets go: pointer up, key up or leaving the slider (save it there). `valueText` is what a
 * screen reader says ("120 percent"). `name` is a fuller accessible name when the visible label
 * leans on a heading ("Interface size" for "Size"); it must contain the label (WCAG 2.5.3).
 */
import { useId } from "react";
import type { Text } from "./text.js";

export interface SliderProps {
  label: Text<"label">;
  name?: Text<"aria">;
  hint?: Text<"description">;
  min: number;
  max: number;
  step: number;
  value: number;
  valueText: (v: number) => Text<"aria">;
  onChange: (v: number) => void;
  onCommit: () => void;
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
}: SliderProps) {
  const id = useId();
  return (
    <div className="k-field">
      <label className="k-field-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="k-slider"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={name}
        aria-describedby={hint ? `${id}-hint` : undefined}
        aria-valuetext={valueText(value)}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={onCommit}
        onKeyUp={onCommit}
        onBlur={onCommit}
      />
      {hint && (
        <span id={`${id}-hint`} className="k-field-hint">
          {hint}
        </span>
      )}
    </div>
  );
}
