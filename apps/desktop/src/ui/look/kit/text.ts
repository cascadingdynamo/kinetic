/**
 * The kit's text types. A kit prop that shows words names the slot they belong to
 * (docs/guide/copy.md): `Text<"emptyTitle">` takes `t()` of an emptyTitle key, the user's own
 * data (`userText`) and an extension's `api.t` text, so a toast's words can't land in an empty
 * state's title. Props that take text of a few kinds name each (`Text<"tooltip" | "menu">`: a
 * tooltip, or a command's name).
 *
 * A literal is a type error: every word the app shows comes from the strings file (plan Task 20
 * deleted the transitional `LegacyText`).
 */
import type { Slot, UiText } from "../../../shared/strings/index.js";
import type { ApiText } from "../../extension-api/index.js";

/** Text of slot S: the strings file's, the user's own data, or an extension's. */
export type StrictText<S extends Slot> = UiText<S> | UiText<"data"> | ApiText;

/** What a kit text prop of slot S takes. */
export type Text<S extends Slot> = StrictText<S>;

/**
 * Words the page already shows, given to a tooltip again: a cut line's whole text read back from
 * the page, a menu item's hint and badge on their own lines, or an error the page shows with the
 * folder it is about. Reviewed text, never new words.
 */
export const shownTip = (words: string): StrictText<"tooltip"> =>
  words as unknown as UiText<"tooltip">;

/** The empty text: a kit prop that may say nothing (an empty badge slot's label). */
export type NoText = "";
