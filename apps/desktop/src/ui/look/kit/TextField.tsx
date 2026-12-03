/** TextField: one line of text with a label above it, and an optional hint or error below. */
import { useId } from "react";
import type { Text } from "./text.js";

export interface TextFieldProps {
  label: Text<"label">;
  value: string;
  onChange: (value: string) => void;
  placeholder?: Text<"placeholder">;
  hint?: Text<"description">;
  /** Shown instead of the hint, and marks the field invalid. */
  error?: Text<"errorWhat"> | undefined;
  disabled?: boolean;
  /** Commit on Enter (the field keeps its value). */
  onEnter?: () => void;
  /**
   * Makes the field the input of a list of results below it (a command palette): `controls` is
   * the list's id, `activeDescendant` the id of the highlighted result. The field keeps focus.
   */
  combobox?: { controls: string; expanded: boolean; activeDescendant?: string | undefined };
}

export function TextField({
  label,
  value,
  onChange,
  placeholder,
  hint,
  error,
  disabled,
  onEnter,
  combobox,
}: TextFieldProps) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className="k-field">
      <label className="k-field-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="k-input"
        type="text"
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        {...(combobox
          ? {
              role: "combobox",
              "aria-autocomplete": "list" as const,
              "aria-expanded": combobox.expanded,
              "aria-controls": combobox.controls,
              "aria-activedescendant": combobox.activeDescendant,
            }
          : {})}
        aria-invalid={error ? true : undefined}
        aria-describedby={note ? `${id}-note` : undefined}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onEnter?.();
        }}
      />
      {note && (
        <span id={`${id}-note`} className={error ? "k-field-error" : "k-field-hint"}>
          {note}
        </span>
      )}
    </div>
  );
}
