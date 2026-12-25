/**
 * Select: pick one of a few named options. A native <select>, so keyboard and type-ahead work.
 * `labelledBy` names it by an element outside it (a settings row's label): no label of its own.
 * `pictures`: its options have one before their labels. The page draws that list (CSS
 * `appearance: base-select`), as the system's shows words alone; the control is the same one.
 */
import { Fragment, type ReactNode, useId } from "react";
import { CheckIcon, ChevronDownIcon } from "../icons.js";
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
  /** With the Select's `pictures`: decoration before the label, which says it all. */
  picture?: ReactNode;
  /** Another part of the list starts here: a line above it. */
  separated?: boolean | undefined;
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
  /** Its options have pictures. */
  pictures?: boolean;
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
  pictures = false,
}: SelectProps<T>) {
  const id = useId();
  const content = (o: SelectOption<T>) => (
    <>
      {!mixed && o.value === value && (
        <span className="k-select-check" aria-hidden="true">
          <CheckIcon size="sm" />
        </span>
      )}
      {o.picture}
      <span className="k-select-name">{o.label}</span>
    </>
  );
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
          className={pictures ? "k-input k-select k-select--pictures" : "k-input k-select"}
          value={mixed ? "" : (value ?? "")}
          disabled={disabled}
          aria-labelledby={labelledBy}
          aria-describedby={idList(
            hint && labelledBy === undefined && `${id}-hint`,
            mixed && mixedNoteId(id),
            describedBy,
          )}
          onChange={(e) => onChange(e.target.value as T)}
          // the open list has the keyboard: its keys are no shortcuts (a system's list tells the
          // page of none)
          onKeyDown={(e) => {
            const inList = (e.target as Element).tagName === "OPTION";
            if (inList && !(e.ctrlKey || e.metaKey || e.altKey)) e.stopPropagation();
          }}
        >
          {(mixed || value === undefined) && (
            <option value="" disabled hidden={pictures}>
              {mixed && MIXED_MARK}
            </option>
          )}
          {options.map((o) => (
            <Fragment key={o.value}>
              {o.separated && <hr className="k-menu-sep" />}
              <option value={o.value} disabled={o.disabled} aria-label={o.fullName}>
                {pictures ? content(o) : o.label}
              </option>
            </Fragment>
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
