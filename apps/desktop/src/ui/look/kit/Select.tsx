/**
 * Select: pick one of a few named options. A native <select>, so keyboard and type-ahead work.
 * `labelledBy` names it by an element outside it (a settings row's label): no label of its own.
 */
import { useId } from "react";
import { ChevronDownIcon } from "../icons.js";
import { idList } from "./ids.js";
import { MIXED_MARK } from "./mixed.js";
import { mixedNote, mixedNoteId } from "./mixed-note.js";
import type { Text } from "./text.js";

export interface SelectOption<T extends string> {
  value: T;
  label: Text<"label">;
  /** Its accessible name, when its label alone looks like another's. */
  fullName?: Text<"label"> | undefined;
  /** Shown, not choosable. */
  disabled?: boolean | undefined;
}

export interface SelectProps<T extends string> {
  /** Its name: a field label, or an accessible name when a label elsewhere names it
      (`labelledBy`, a settings row) or it stands in for a control named so (a cut segmented
      control). */
  label: Text<"label" | "aria">;
  /** The chosen one; undefined: none (an empty entry that can't be chosen). */
  value: T | undefined;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  hint?: Text<"description">;
  /** Several values that differ: shows the mixed mark, an entry that can't be chosen, never one
      of them. */
  mixed?: boolean;
  disabled?: boolean;
  /** The id of the element that names it (a settings row's label column); its own label and
      hint are not shown then. */
  labelledBy?: string | undefined;
  /** Ids of elements that describe it (a hint, an error). */
  describedBy?: string | undefined;
  /** "content": as wide as its longest choice (never cut while there is room), not as wide as
      its column; a choice that changes moves nothing. Default "column". */
  width?: "column" | "content";
}

export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
  hint,
  mixed = false,
  disabled,
  labelledBy,
  describedBy,
  width = "column",
}: SelectProps<T>) {
  const id = useId();
  return (
    <div className={width === "content" ? "k-field k-field--content" : "k-field"}>
      {labelledBy === undefined && (
        <label className="k-field-label" htmlFor={id}>
          {label}
        </label>
      )}
      <div className="k-select-wrap">
        <select
          id={id}
          className="k-input k-select"
          value={mixed ? "" : (value ?? "")}
          disabled={disabled}
          aria-labelledby={labelledBy}
          aria-describedby={idList(
            hint && labelledBy === undefined && `${id}-hint`,
            mixed && mixedNoteId(id),
            describedBy,
          )}
          onChange={(e) => onChange(e.target.value as T)}
        >
          {(mixed || value === undefined) && (
            <option value="" disabled>
              {mixed && MIXED_MARK}
            </option>
          )}
          {options.map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled} aria-label={o.fullName}>
              {o.label}
            </option>
          ))}
        </select>
        <span className="k-select-chevron" aria-hidden="true">
          <ChevronDownIcon />
        </span>
        {mixedNote(id, mixed)}
      </div>
      {hint && labelledBy === undefined && (
        <span id={`${id}-hint`} className="k-field-hint">
          {hint}
        </span>
      )}
    </div>
  );
}
