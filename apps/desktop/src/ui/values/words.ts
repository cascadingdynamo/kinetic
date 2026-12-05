/**
 * The words a value request shows, shared by the palette's ask stage and a home field opened by a command,
 * so both say the same: the request's name (the command's title without its closing ellipsis,
 * as a dialog opened by a command is titled; docs/guide/copy.md, Ellipsis) and the field's
 * accessible name, "<name>, editing".
 */
import { t, type UiText } from "../../shared/strings/index.js";
import type { Text } from "../look/kit/text.js";

/** The command's title without its closing ellipsis: "Go to Frame…" names "Go to Frame". */
export function requestName(title: Text<"menu" | "title">): UiText<"title"> {
  return title.replace(/\s*…$/, "") as UiText<"title">;
}

/** The accessible name of the field a request opens: "Go to Frame, editing". */
export function editingName(title: Text<"menu" | "title">): UiText<"aria"> {
  return t("values.editing", { title: requestName(title) });
}
