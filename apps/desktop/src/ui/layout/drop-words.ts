/**
 * The words for a drop, in the window's language: the sentence announced after it (`describe`)
 * and its item in the move menus (`menuLabel`). The planner (seams.ts) says what a drop does in
 * parts (`DropWords`); this file is the only place they become text. Lists of panels join as the
 * language joins a list ("Preview and Inspector"; `listText`).
 */
import { currentLocale, t, type UiText, userText } from "../../shared/strings/index.js";
import type { DockTree } from "./dock-tree.js";
import { type Drop, type DropWords, placeWords, resultWords } from "./seams.js";

/** Panel names joined as the language writes a list: "A", "A and B", "A, B and C". English is
    written as the copy guide has it, without the serial comma (British style). */
export function listText(names: readonly string[]): string {
  const locale = currentLocale();
  const lang = locale === "en" || locale.startsWith("en-") ? "en-GB" : locale;
  return new Intl.ListFormat(lang, { type: "conjunction", style: "long" }).format(names);
}

type TitleOf = (panelId: string) => string;
const names = (ids: readonly string[], titleOf: TitleOf) => userText(listText(ids.map(titleOf)));

/** The sentence announced after a drop or a move: "Timeline now sits under Preview and Inspector". */
export function describe(
  tree: DockTree,
  pid: string,
  drop: Drop,
  titleOf: TitleOf,
): UiText<"status"> {
  const w: DropWords = resultWords(tree, pid, drop);
  const panel = userText(titleOf(pid));
  switch (w.k) {
    case "none":
      return t("layout.drop.none");
    case "firstTab":
      return t("layout.drop.firstTab", { panel });
    case "after":
      return t("layout.drop.after", { panel, tab: userText(titleOf(w.tab)) });
    case "tabWith":
      return t("layout.drop.tabWith", { panel, panels: names(w.panels, titleOf) });
    case "full":
      return w.side === "top"
        ? t("layout.drop.top", { panel })
        : w.side === "bottom"
          ? t("layout.drop.bottom", { panel })
          : w.side === "left"
            ? t("layout.drop.left", { panel })
            : t("layout.drop.right", { panel });
    case "beside": {
      const panels = names(w.panels, titleOf);
      return w.side === "top"
        ? t("layout.drop.above", { panel, panels })
        : w.side === "bottom"
          ? t("layout.drop.under", { panel, panels })
          : w.side === "left"
            ? t("layout.drop.leftOf", { panel, panels })
            : t("layout.drop.rightOf", { panel, panels });
    }
  }
}

/** A drop as a move-menu item, the place first: "Under Preview and Inspector", "First Tab". */
export function menuLabel(
  tree: DockTree,
  pid: string,
  drop: Drop,
  titleOf: TitleOf,
): UiText<"menu"> {
  const w = placeWords(tree, pid, drop);
  switch (w.k) {
    case "firstTab":
      return t("layout.place.firstTab");
    case "after":
      return t("layout.place.after", { tab: userText(titleOf(w.tab)) });
    case "beside": {
      const panels = names(w.panels, titleOf);
      return w.side === "bottom"
        ? t("layout.place.under", { panels })
        : w.side === "top"
          ? t("layout.place.above", { panels })
          : w.side === "left"
            ? t("layout.place.leftOf", { panels })
            : t("layout.place.rightOf", { panels });
    }
    case "full":
      return w.side === "top"
        ? t("layout.place.top")
        : w.side === "bottom"
          ? t("layout.place.bottom")
          : w.side === "left"
            ? t("layout.place.left")
            : t("layout.place.right");
  }
}
