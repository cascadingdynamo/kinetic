/**
 * The kit's text types. A kit prop that shows words names the slot they belong to
 * (docs/guide/copy.md): `Text<"emptyTitle">` takes `t()` of an emptyTitle key, the user's own
 * data (`userText`) and an extension's `api.t` text, so a toast's words can't land in an empty
 * state's title. Props that take text of a few kinds name each (`Text<"tooltip" | "menu">`: a
 * tooltip, or a command's name).
 *
 * `LegacyText` (any string) is transitional: it lets the app's not yet swept literals through
 * until the sweep moves them into the strings file (plan Task 20), which deletes it. Then
 * `Text<S>` is `StrictText<S>`, and a literal is a type error.
 */
import type { Slot, UiText } from "../../../shared/strings/index.js";
import type { ApiText } from "../../extension-api/index.js";

/** Transitional: any string. Deleted by the sweep (plan Task 20). */
export type LegacyText = string;

/** Text of slot S: the strings file's, the user's own data, or an extension's. */
export type StrictText<S extends Slot> = UiText<S> | UiText<"data"> | ApiText;

/** What a kit text prop of slot S takes. */
export type Text<S extends Slot> = StrictText<S> | LegacyText;
