/** Select: pick one of a few named options. A native <select>, so keyboard and type-ahead work. */
import { useId } from "react";
import { ChevronDownIcon } from "../icons.js";
import type { Text } from "./text.js";

export interface SelectOption<T extends string> {
  value: T;
  label: Text<"label">;
}

export interface SelectProps<T extends string> {
  label: Text<"label">;
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  hint?: Text<"description">;
  disabled?: boolean;
}

export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
  hint,
  disabled,
}: SelectProps<T>) {
  const id = useId();
  return (
    <div className="k-field">
      <label className="k-field-label" htmlFor={id}>
        {label}
      </label>
      <div className="k-select-wrap">
        <select
          id={id}
          className="k-input k-select"
          value={value}
          disabled={disabled}
          aria-describedby={hint ? `${id}-hint` : undefined}
          onChange={(e) => onChange(e.target.value as T)}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <span className="k-select-chevron" aria-hidden="true">
          <ChevronDownIcon />
        </span>
      </div>
      {hint && (
        <span id={`${id}-hint`} className="k-field-hint">
          {hint}
        </span>
      )}
    </div>
  );
}
