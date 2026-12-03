/**
 * The text slots of docs/guide/copy.md. Each entry in the strings file names its slot, so the copy
 * lint knows its case, length and punctuation rules.
 * - `menu`: menu items and command names. `label`: field and checkbox labels.
 * - `title`: panel and dialog titles, settings sections. `aria`: accessible names of controls.
 * - `tooltip`: a tooltip description (a command's tooltip is its name plus shortcut, built from the
 *   command). `description`: hints and setting descriptions. `confirm`: a confirmation's question.
 * - `status`: status-bar words, which live in the tooltips and accessible names of badges.
 */
export type Slot =
  | "button"
  | "menu"
  | "label"
  | "title"
  | "aria"
  | "tooltip"
  | "placeholder"
  | "description"
  | "toast"
  | "emptyTitle"
  | "emptyHint"
  | "errorWhat"
  | "errorFix"
  | "confirm"
  | "notice"
  | "status"
  | "console";

/** One message: ICU text, its slot, and a note for translators (where it appears, what each placeholder holds). */
export interface StringEntry {
  text: string;
  slot: Slot;
  note: string;
}

/** Text ready for the UI: a formatted message of slot S, or the user's own data ("data"). */
export type UiText<S extends Slot | "data" = Slot | "data"> = string & { readonly __uiText: S };

/** Placeholder values, by placeholder name. */
export type Values = Record<string, string | number>;
