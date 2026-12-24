/**
 * TextField: a text, one line or several (`multiline`), with a label above it, and an optional
 * hint or error below.
 * `labelledBy` names it by an element outside it (a settings row's label): no label or hint of
 * its own then. `reserveError` keeps the error line's height (`--k-field-error-h`) whether or
 * not there is an error, so an error appearing or clearing moves nothing; the line is the error
 * icon and the words, one line, and is the field's description while it shows. With its own
 * label, a hint shows in that line while there is no error (a hint that comes and goes, such as
 * Save Layout Preset's "Replaces the saved … layout.", moves nothing either).
 * `prefix` (the palette's ask stage) puts a short name inside the field's left end as a chip, in
 * a row with `start` (if any, first), the text and `end`; the label is then for assistive
 * technology only, as it is with `labelHidden` (the palette's search field). The chip has a
 * fixed most width and ends in "…" when cut, its whole words then in its tooltip; it is
 * `aria-hidden` (the field's name already says it). `onPrefix` makes it a pointer-only button
 * (the ask stage's Back): a press on it keeps the focus in the field. `enterButton` draws the
 * Enter key at the field's end as a pointer-only button that does what Enter does (`onEnter`),
 * for touch: the keyboard has Enter. `figures` shows the text as a
 * value in figures: monospaced, tabular, at the extra-large text size. An error may be a pair, what is
 * wrong and what to type, said on the one line.
 * `multiline` is a text that may hold line breaks (a text area): one line looks as any other field,
 * each line break makes it a line taller, up to four, then it scrolls inside. A long line goes on
 * past the edge, as in a one-line field, so a line in the field is a line of the text. Shift+Enter
 * adds a line; Enter does what it does in every field. `multiline="kept"` shows and keeps the line
 * breaks a text already holds, and Shift+Enter is Enter, as in a one-line field. A field that
 * becomes a text area, or stops being one, keeps the keyboard.
 */
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from "react";
import { formatShortcut, isCompositionKey } from "../../commands/keys.js";
import { ErrorIcon } from "../icons.js";
import { isFocused } from "./host-window.js";
import { idList } from "./ids.js";
import { Kbd } from "./Kbd.js";
import { MIXED_MARK } from "./mixed.js";
import { mixedNote, mixedNoteId } from "./mixed-note.js";
import { Tooltip } from "./Tooltip.js";
import type { Text } from "./text.js";
import { useIsCut } from "./use-is-cut.js";

/** What is wrong and what to type, said together on the field's one error line. */
type ErrorPair = { what: Text<"errorWhat">; fix: Text<"errorFix"> };

/** What the field is in the page: an input, or a text area when it is `multiline`. */
export type TextFieldElement = HTMLInputElement | HTMLTextAreaElement;

/** Line breaks other apps put in copied text that a text area doesn't already turn into "\n". */
const OTHER_BREAKS = /[\v\f\u0085\u2028\u2029]/g;

/** Pastes every line break as "\n". Only what is pasted changes, never the text around it, and as
    an edit of the browser's own, so Undo in the field takes it back. */
function pastePlainBreaks(e: ClipboardEvent<HTMLTextAreaElement>): void {
  const text = e.clipboardData.getData("text/plain");
  const plain = text.replace(OTHER_BREAKS, "\n");
  if (plain === text) return;
  e.preventDefault();
  e.currentTarget.ownerDocument.execCommand("insertText", false, plain);
}

export interface TextFieldProps {
  inputRef?: React.Ref<TextFieldElement>;
  label: Text<"label" | "aria">;
  value: string;
  onChange: (value: string) => void;
  /** The text may hold line breaks; "kept": only those it has, Shift+Enter adds none. Not with
      `start`, `end`, `prefix`, `search` or `combobox`. */
  multiline?: boolean | "kept";
  placeholder?: Text<"placeholder">;
  /** Several values (a multi-selection) that differ: an empty box with the mixed mark, never one
      of them; what is typed then sets them all. Pass `value=""`. */
  mixed?: boolean;
  hint?: Text<"description">;
  /** Shown instead of the hint, and marks the field invalid; a pair is said on the one line. */
  error?: Text<"errorWhat" | "errorFix"> | ErrorPair | undefined;
  disabled?: boolean;
  /** Shown, reached and copied, not typed in (a folder another control chooses). */
  readOnly?: boolean;
  /** Commit on Enter (the field keeps its value); that Enter's keydown is cancelled, so it has no keypress. */
  onEnter?: () => void;
  /** Focus left the field. */
  onBlur?: () => void;
  /** Esc: true when the field's owner used it (a draft dropped), so it goes no further. */
  onEscape?: () => boolean;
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
  /** Something drawn at the field's end, inside its box: a button that opens a list, or a few
      quiet letters (".mp4"). */
  end?: ReactNode;
  /** An icon drawn at the field's start, inside its box (a search field's magnifier). */
  start?: ReactNode;
  /** A search field: its role is `searchbox` (it stays a text input). */
  search?: boolean;
  /** A short name inside the field's left end, as a chip, after `start`, in a row with the text
      and `end` (the palette's ask stage: the asking command); the label is then not shown, only
      named. */
  prefix?: Text<"label" | "title">;
  /** A press on the prefix chip (pointer only: it stays out of the Tab order and hidden from
      assistive technology, so the keyboard needs another way to the same thing). */
  onPrefix?: () => void;
  /** The Enter key at the field's end, after `end`, as a pointer-only button that does what
      Enter does (`onEnter`): for touch. */
  enterButton?: boolean;
  /** The text is a value in figures: monospaced, tabular, at the extra-large text size. */
  figures?: boolean;
  /** The label names the field for assistive technology only, taking no room (a field whose
      place and placeholder already say what it is: the command palette's search). */
  labelHidden?: boolean;
  /** The field takes the keyboard when its dialog opens (the kit Dialog's `data-autofocus`), with
      `select` (start and end) selected in it; without `select` the caret goes after the text. */
  autoFocus?: boolean;
  select?: readonly [number, number];
}

export function TextField({
  inputRef,
  label,
  value,
  onChange,
  multiline = false,
  placeholder,
  mixed = false,
  hint,
  error,
  disabled,
  readOnly,
  onEnter,
  onBlur,
  onEscape,
  maxLength,
  combobox,
  labelledBy,
  describedBy,
  reserveError,
  end,
  start,
  search = false,
  prefix,
  figures = false,
  labelHidden = false,
  onPrefix,
  enterButton = false,
  autoFocus = false,
  select,
}: TextFieldProps) {
  const id = useId();
  const field = useRef<TextFieldElement>(null);
  // no dependency list: the element changes with `area` (a caption, then a text, in one row)
  useImperativeHandle(inputRef, () => field.current as TextFieldElement);
  // read while the old element is still on the page: the new one takes the keyboard over from it
  const area = multiline !== false;
  const focused = isFocused(field.current);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the element changes
  useLayoutEffect(() => {
    const el = field.current;
    if (!focused || !el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [area]);
  // where the caret or selection is when the dialog puts the keyboard here (a focus() keeps it)
  // biome-ignore lint/correctness/useExhaustiveDependencies: placed once, when the field mounts
  useLayoutEffect(() => {
    const el = field.current;
    if (!autoFocus || !el) return;
    const [a, b] = select ?? [el.value.length, el.value.length];
    el.setSelectionRange(a, b);
  }, []);
  const chip = useRef<HTMLElement | null>(null);
  const chipAt = (el: HTMLElement | null) => {
    chip.current = el;
  };
  const chipCut = useIsCut(chip, [prefix]);
  const own = labelledBy === undefined;
  const framed = prefix !== undefined;
  const words = typeof end === "string";
  const errorText =
    error === undefined || typeof error === "string" ? (
      error
    ) : (
      <>
        {error.what} {error.fix}
      </>
    );
  const note = errorText ?? (own ? hint : undefined);
  const shared = {
    id,
    "data-autofocus": autoFocus || undefined,
    spellCheck: false,
    value,
    placeholder: mixed ? MIXED_MARK : placeholder,
    disabled,
    readOnly,
    maxLength,
    "aria-labelledby": labelledBy,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": idList(note && `${id}-note`, mixed && mixedNoteId(id), describedBy),
    onKeyDown: (e: KeyboardEvent) => {
      // Keep composition keys out of the field's action and its parent menu.
      // The browser still needs the default action to update the composition.
      if (isCompositionKey(e.nativeEvent)) {
        e.stopPropagation();
        return;
      }
      if (e.key === "Escape" && onEscape?.()) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.key !== "Enter" || !onEnter || (multiline === true && e.shiftKey)) return;
      // a cancelled keydown sends no keypress: the Enter that commits (and may open a dialog,
      // in the palette) cannot also click what has the focus next
      e.preventDefault();
      onEnter();
    },
  };
  const input = area ? (
    <textarea
      {...shared}
      ref={field as React.Ref<HTMLTextAreaElement>}
      className="k-input k-input--lines"
      rows={1}
      wrap="off"
      onPaste={pastePlainBreaks}
      onChange={(e) => onChange(e.target.value)}
      onBlur={(e) => {
        // an input shows its text's start again once left; a text area doesn't by itself
        e.target.scrollLeft = 0;
        onBlur?.();
      }}
    />
  ) : (
    <input
      {...shared}
      ref={field as React.Ref<HTMLInputElement>}
      className={figures ? "k-input k-input--figures" : "k-input"}
      type="text"
      data-start={(!framed && start !== undefined) || undefined}
      data-end={framed || end === undefined ? undefined : words ? "text" : true}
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
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
    />
  );
  return (
    <div className="k-field">
      {own && (
        <label
          className={framed || labelHidden ? "k-visually-hidden" : "k-field-label"}
          htmlFor={id}
        >
          {label}
        </label>
      )}
      {framed ? (
        <div className="k-field-box k-field-box--framed">
          {start !== undefined && (
            <span className="k-field-start" aria-hidden="true">
              {start}
            </span>
          )}
          <Tooltip title={prefix} disabled={!chipCut} describe={false}>
            {onPrefix ? (
              <button
                ref={chipAt}
                type="button"
                className="k-field-prefix k-field-prefix--button"
                tabIndex={-1}
                aria-hidden="true"
                // the field keeps the focus (and its caret) through the press
                onPointerDown={(e) => e.preventDefault()}
                onClick={onPrefix}
              >
                {prefix}
              </button>
            ) : (
              <span ref={chipAt} className="k-field-prefix" aria-hidden="true">
                {prefix}
              </span>
            )}
          </Tooltip>
          {input}
          {(end !== undefined || enterButton) && (
            <span className="k-field-end">
              {end}
              {enterButton && <EnterButton onEnter={onEnter} />}
            </span>
          )}
        </div>
      ) : end === undefined && start === undefined ? (
        input
      ) : (
        <div className="k-field-box">
          {start !== undefined && (
            <span className="k-field-start" aria-hidden="true">
              {start}
            </span>
          )}
          {input}
          {end !== undefined && (
            <span className={words ? "k-field-end k-field-end--text" : "k-field-end"}>{end}</span>
          )}
        </div>
      )}
      {mixedNote(id, mixed)}
      {reserveError ? (
        <span
          id={note ? `${id}-note` : undefined}
          className={
            error || !note
              ? "k-field-error k-field-error--line"
              : "k-field-hint k-field-error--line"
          }
        >
          {errorText ? (
            <>
              <ErrorIcon size="sm" />
              <span className="k-field-error-text">{errorText}</span>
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

/** The Enter key at an asking field's end: a press does what Enter does. Pointer only (out of
    the Tab order, hidden from assistive technology: the keyboard has Enter), and the press
    keeps the focus in the field. */
function EnterButton({ onEnter }: { onEnter: (() => void) | undefined }) {
  return (
    <button
      type="button"
      className="k-field-enter"
      tabIndex={-1}
      aria-hidden="true"
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => onEnter?.()}
    >
      <Kbd className="k-field-enter-key">{formatShortcut("Enter")}</Kbd>
    </button>
  );
}
