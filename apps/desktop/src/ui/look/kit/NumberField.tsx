/**
 * NumberField: a number with a label and an optional unit ("px", "%", "fps"). Typing is free;
 * the value commits on Enter or when focus leaves, clamped to min..max. Text that is not a number
 * goes back to the last value. Up/Down step by `step` (Shift: ten steps).
 * `labelledBy` names it by an element outside it (a settings row's label): no label of its own.
 */
import { useEffect, useId, useState } from "react";
import { idList } from "./ids.js";
import type { Text } from "./text.js";

export interface NumberFieldProps {
  label: Text<"label">;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: Text<"label">;
  hint?: Text<"description">;
  disabled?: boolean;
  /** The id of the element that names it (a settings row's label column); its own label and
      hint are not shown then. */
  labelledBy?: string | undefined;
  /** Ids of elements that describe it (a hint, an error). */
  describedBy?: string | undefined;
}

/** `n` kept inside min..max. */
export function clampNumber(n: number, min = -Infinity, max = Infinity): number {
  return Math.min(max, Math.max(min, n));
}

/** Parses `text` and clamps it; returns undefined when it is not a number. */
export function parseNumber(text: string, min = -Infinity, max = Infinity): number | undefined {
  const n = Number(text.trim().replace(",", "."));
  if (text.trim() === "" || !Number.isFinite(n)) return undefined;
  return clampNumber(n, min, max);
}

export function NumberField({
  label,
  value,
  onChange,
  min = -Infinity,
  max = Infinity,
  step = 1,
  unit,
  hint,
  disabled,
  labelledBy,
  describedBy,
}: NumberFieldProps) {
  const id = useId();
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);

  const commit = (raw: string) => {
    const n = parseNumber(raw, min, max);
    if (n === undefined) {
      setText(String(value));
      return;
    }
    setText(String(n));
    if (n !== value) onChange(n);
  };

  return (
    <div className="k-field">
      {labelledBy === undefined && (
        <label className="k-field-label" htmlFor={id}>
          {label}
        </label>
      )}
      <div className={unit ? "k-number k-number--unit" : "k-number"}>
        <input
          id={id}
          className="k-input"
          type="text"
          inputMode="decimal"
          spellCheck={false}
          value={text}
          disabled={disabled}
          aria-labelledby={labelledBy}
          aria-describedby={idList(hint && labelledBy === undefined && `${id}-hint`, describedBy)}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => commit(text)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              // a cancelled keydown sends no keypress: the Enter that commits acts once
              e.preventDefault();
              commit(text);
            } else if (e.key === "Escape" && text !== String(value)) {
              // the Escape is the edit's: it puts the value back and goes no further (a window
              // or dialog that closes on Escape waits for the next one; review M1)
              e.preventDefault();
              setText(String(value));
            } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const base = parseNumber(text) ?? value;
              const d = (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
              commit(String(Math.round((base + d) * 1e6) / 1e6));
            }
          }}
        />
        {unit && <span className="k-number-unit">{unit}</span>}
      </div>
      {hint && labelledBy === undefined && (
        <span id={`${id}-hint`} className="k-field-hint">
          {hint}
        </span>
      )}
    </div>
  );
}
