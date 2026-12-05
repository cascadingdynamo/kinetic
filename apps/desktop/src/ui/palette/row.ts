/**
 * How a palette entry is drawn as a kit `MenuRow` (the owner's "Menu" row, 2026-12-04): the
 * entry's gutter as the row's check or kind icon, its marks, its keys, and the words that are
 * left out of the row (the area when filtered, a second key, more words) in its tooltip. Pure:
 * the palette passes the entry and whether the list is filtered.
 */
import { t } from "../../shared/strings/index.js";
import { formatShortcut } from "../commands/keys.js";
import type { MenuRowProps } from "../look/kit/MenuRow.js";
import { shownTip, type Text } from "../look/kit/text.js";
import type { PaletteEntry } from "./entries.js";

export type RowLook = Pick<
  MenuRowProps,
  | "title"
  | "gutter"
  | "checked"
  | "opens"
  | "value"
  | "source"
  | "shortcut"
  | "dimmed"
  | "description"
  | "tip"
>;

/**
 * An entry's row. "Left gutter: a check for on/off and one-of commands, or the kind icon." The
 * description is what Enter does, or for an unavailable row its reason (the row is dimmed).
 */
export function rowLook(e: PaletteEntry, filtered: boolean): RowLook {
  const g = e.gutter;
  return {
    title: e.title,
    gutter: g === null ? null : "check" in g ? "check" : g.icon,
    checked: g !== null && "check" in g ? g.check : undefined,
    opens: e.opens,
    value: e.value,
    source: e.source,
    shortcut: e.shortcut,
    dimmed: e.unavailable !== undefined,
    description: e.unavailable ?? e.does(),
    tip: rowTip(e, filtered),
  };
}

/**
 * The tooltip's words, one per line: where the entry lives (its own `where`, else the area while
 * filtered: unfiltered, the area is the header above it), each second key, then its own words.
 * Undefined when there are none.
 */
export function rowTip(e: PaletteEntry, filtered: boolean): Text<"tooltip"> | undefined {
  const where = e.where ?? (filtered ? t("palette.tip.group", { area: e.section }) : undefined);
  const lines = [
    where,
    ...(e.altShortcuts ?? []).map((k) => t("palette.tip.alsoKey", { shortcut: formatShortcut(k) })),
    e.tip,
  ].filter((l): l is Text<"tooltip"> => l !== undefined && l !== "");
  return lines.length ? shownTip(lines.join("\n")) : undefined;
}
