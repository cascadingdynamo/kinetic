/** A video size in words ("1080 × 1920 px, 9:16 Vertical"), in the chosen language. */
import { aspectLabel } from "@kinetic/project";
import { t } from "../shared/strings/index.js";

/** Pixels are passed as plain digits: a language's thousands separator would split 1920. */
export function sizeText(w: number, h: number) {
  const px = { w: String(w), h: String(h) };
  const aspect = aspectLabel(w, h);
  if (aspect === "") return t("size.describe.plain", px);
  return aspect === "9:16"
    ? t("size.describe.vertical", { ...px, a: aspect })
    : t("size.describe", { ...px, a: aspect });
}
