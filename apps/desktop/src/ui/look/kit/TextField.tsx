/**
 * TextField: one line of text with a label above it, and an optional hint or error below.
 * `labelledBy` names it by an element outside it (a settings row's label): no label or hint of
 * its own then. `reserveError` keeps the error line's height (`--k-field-error-h`) whether or
 * not there is an error, so an error appearing or clearing moves nothing; the line is the error
 * icon and the words, one line, and is the field's description while it shows. With its own
 * label, a hint shows in that line while there is no error (a hint that comes and goes, such as
 * Save Layout Preset's "Replaces the saved … layout.", moves nothing either).
 */
import { type ReactNode, useId } from "react";
import { ErrorIcon } from "../icons.js";
import { idList } from "./ids.js";
import type { Text } from "./text.js";

export interface TextFieldProps {
  label: Text<"label" | "aria">;
  value: string;
  onChange: (value: string) => void;
  placeholder?: Text<"placeholder">;
  hint?: Text<"description">;
  /** Shown instead of the hint, and marks the field invalid. */
  error?: Text<"errorWhat" | "errorFix"> | undefined;
  disabled?: boolean;
  /** Commit on Enter (the field keeps its value); that Enter's keydown is cancelled, so it has no keypress. */
  onEnter?: () => void;
  /** Focus left the field. */
  onBlur?: () => void;
  maxLength?: number;
  /**
   * Makes the field the input of a list of results below it (a command palette): `controls` is
   * the list's id, `activeDescendant` the id of the highlighted result. The field keeps focus.
   */
  combobox?: { controls: string; expanded: boolean; activeDescendant?: string | undefined };
  /** The id of the element that names it; its own label and hint are not shown then. */
  labelledBy?: string | undefined;
  /** Ids of elements that describe it. */
  describedBy?: string | undefined;
  /** Keeps the error line's room when there is no error. */
  reserveError?: boolean;
  /** Something drawn at the field's end, inside its box (a button that opens a list). */
  end?: ReactNode;
  /** An icon drawn at the field's start, inside its box (a search field's magnifier). */
  start?: ReactNode;
  /** A search field: its role is `searchbox` (it stays a text input). */
  search?: boolean;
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
  onBlur,
  maxLength,
  combobox,
  labelledBy,
  describedBy,
  reserveError,
  end,
  start,
  search = false,
}: TextFieldProps) {
  const id = useId();
  const own = labelledBy === undefined;
  const note = error ?? (own ? hint : undefined);
  const input = (
    <input
      id={id}
      className="k-input"
      type="text"
      spellCheck={false}
      value={value}
      placeholder={placeholder}
      disabled={disabled}
      maxLength={maxLength}
      data-start={start !== undefined || undefined}
      data-end={end !== undefined || undefined}
      {...(combobox
        ? {
            role: "combobox",
            "aria-autocomplete": "list" as const,
            "aria-expanded": combobox.expanded,
            "aria-controls": combobox.controls,
            "aria-activedescendant": combobox.activeDescendant,
          }
        : search
          ? { role: "searchbox" }
          : {})}
      aria-labelledby={labelledBy}
      aria-invalid={error ? true : undefined}
      aria-describedby={idList(note && `${id}-note`, describedBy)}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || !onEnter) return;
        // a cancelled keydown sends no keypress: the Enter that commits (and may open a dialog,
        // in the palette) cannot also click what has the focus next
        e.preventDefault();
        onEnter();
      }}
    />
  );
  return (
    <div className="k-field">
      {own && (
        <label className="k-field-label" htmlFor={id}>
          {label}
        </label>
      )}
      {end === undefined && start === undefined ? (
        input
      ) : (
        <div className="k-field-box">
          {start !== undefined && (
            <span className="k-field-start" aria-hidden="true">
              {start}
            </span>
          )}
          {input}
          {end !== undefined && <span className="k-field-end">{end}</span>}
        </div>
      )}
      {reserveError ? (
        <span
          id={note ? `${id}-note` : undefined}
          className={
            error || !note
              ? "k-field-error k-field-error--line"
              : "k-field-hint k-field-error--line"
          }
        >
          {error ? (
            <>
              <ErrorIcon size="sm" />
              <span className="k-field-error-text">{error}</span>
            </>
          ) : (
            note && <span className="k-field-error-text">{note}</span>
          )}
        </span>
      ) : (
        note && (
          <span id={`${id}-note`} className={error ? "k-field-error" : "k-field-hint"}>
            {note}
          </span>
        )
      )}
    </div>
  );
}
