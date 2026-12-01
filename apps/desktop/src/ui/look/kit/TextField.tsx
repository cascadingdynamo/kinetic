/** TextField: one line of text with a label above it, and an optional hint or error below. */
import { useId } from "react";

export interface TextFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  hint?: string;
  /** Shown instead of the hint, and marks the field invalid. */
  error?: string | undefined;
  disabled?: boolean;
  /** Commit on Enter (the field keeps its value). */
  onEnter?: () => void;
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
