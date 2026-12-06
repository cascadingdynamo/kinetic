/**
 * Toggle: an on/off setting that applies at once (role="switch"). Space or click flips it.
 * `labelledBy` names it by an element outside it (a settings row's label column): the switch
 * then shows only its track, and `describedBy` adds descriptions (ids) of its own. `mixed`
 * (several clips, on and off) says so (`aria-checked="mixed"`, the thumb in the middle); a click
 * turns them all on.
 */
import type { Text } from "./text.js";

export interface ToggleProps {
  label: Text<"label">;
  checked: boolean;
  /** Several values that differ: on neither side. */
  mixed?: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** The id of the element that names it; its own label is not shown then. */
  labelledBy?: string | undefined;
  /** Ids of elements that describe it (a hint, an error). */
  describedBy?: string | undefined;
}

export function Toggle({
  label,
  checked,
  mixed = false,
  onChange,
  disabled,
  labelledBy,
  describedBy,
}: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={mixed ? "mixed" : checked}
      className="k-toggle"
      disabled={disabled}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onClick={() => onChange(mixed ? true : !checked)}
    >
      <span className="k-toggle-track" aria-hidden="true">
        <span className="k-toggle-thumb" />
      </span>
      {labelledBy === undefined && <span>{label}</span>}
    </button>
  );
}
