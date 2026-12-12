/**
 * The colour labels' names (Task 37): one strings key per label of the project's fixed list
 * (`CLIP_LABELS`), read where a label is named (the Inspector's list, a clip's accessible name,
 * the Label Clips commands). The words come from the strings files. The list is in
 * `CLIP_LABELS`'s order (its length is checked by type): the look guard keeps colour words out of
 * UI code, so the labels are never written here as keys.
 */
import { CLIP_LABELS, type ClipLabel } from "@kinetic/project";
import { t, type UiText } from "../../shared/strings/index.js";

/** One name reader per label: a tuple as long as the list. */
type NamesOf<T extends readonly unknown[]> = { readonly [I in keyof T]: () => UiText<"label"> };
type Names = NamesOf<typeof CLIP_LABELS>;

const NAMES: Names = [
  () => t("clip.color.red"),
  () => t("clip.color.orange"),
  () => t("clip.color.yellow"),
  () => t("clip.color.green"),
  () => t("clip.color.teal"),
  () => t("clip.color.blue"),
  () => t("clip.color.purple"),
  () => t("clip.color.pink"),
  () => t("clip.color.gray"),
];

/** A label's shown name ("Red"), in the language shown now. */
export function labelName(label: ClipLabel): UiText<"label"> {
  return NAMES[CLIP_LABELS.indexOf(label)]?.() ?? t("clip.color.none");
}
