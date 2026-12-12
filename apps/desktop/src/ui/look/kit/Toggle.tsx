/**
 * Toggle: an on/off setting that applies at once (role="switch"). Space or click flips it.
 * `labelledBy` names it by an element outside it (a settings row's label column): the switch
 * then shows only its track, and `describedBy` adds descriptions (ids) of its own. `mixed`
 * (several clips, on and off) says so: the thumb in the middle, and a checkbox to assistive tech
 * while mixed (`role="checkbox"`, `aria-checked="mixed"`), since ARIA has no mixed switch (one is
 * read as off; review R2). A click turns them all on, and it is a switch again.
 */
import type { Text } from "./text.js";

/** Its name: its own label, shown beside it, or an element outside it (`labelledBy`), when its
    own label may be left out. */
type ToggleName =
  | { label: Text<"label">; labelledBy?: string | undefined }
  | { label?: Text<"label">; labelledBy: string };

export type ToggleProps = ToggleName & {
  checked: boolean;
  /** Several values that differ: on neither side. */
  mixed?: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Ids of elements that describe it (a hint, an error). */
  describedBy?: string | undefined;
};

export function Toggle({
  label,
  checked,
  mixed = false,
  onChange,
  disabled,
  labelledBy,
  describedBy,
}: ToggleProps) {
  // a checkbox while mixed: ARIA has no mixed switch (review R2)
  const state = mixed
    ? ({ role: "checkbox", "aria-checked": "mixed" } as const)
    : ({ role: "switch", "aria-checked": checked } as const);
  return (
    <button
      type="button"
      {...state}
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
