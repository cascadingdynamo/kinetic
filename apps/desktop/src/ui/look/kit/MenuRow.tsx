/**
 * MenuRow: one row of a list built like a desktop menu (the Command Palette's rows, #132; the
 * owner's "Menu" row, 2026-12-04). Three parts and no middle column:
 *
 * - **Left gutter** (`--k-menu-row-gutter`, always there, so every title starts at the same x): a
 *   check for on/off and one-of commands (`gutter="check"`, drawn when `checked`; the row is then
 *   `aria-checked`), or the kind icon (`"setting"`, `"panel"`, `"layout"`, `"folder"`), or nothing.
 * - **Title block**: the title, then small and dim the opens-elsewhere arrow (`opens`), the
 *   setting's current value (`value`) and who added it (`source`). A title that doesn't fit fades
 *   out (`--k-fade-end`, a mask), never ending in "…", so a cut title can't be read as the
 *   "asks for more" mark. A value or source that doesn't fit whole is hidden, never stubbed ("D…").
 * - **Keys**: `KeyCaps`, flush right, its four slots always there (empty with no shortcut), never
 *   shrunk or cut.
 *
 * **The value slot is one fixed width** (`--k-menu-row-value-w`) whatever the value, chosen over
 * a value as wide as its text: the title's room is the row's width less the fixed parts, so a
 * value that changes while the row is shown ("On" to "Off", "100%" to "90%") moves nothing, not
 * even a cut title's fade. In a narrow row the slot gives up its room first (it shrinks before the
 * title does); a value then shows only while it fits whole, and the slot keeps its place when it
 * hides (`visibility`), so hiding moves nothing either. The cost: up to the slot's width of empty
 * room after a short value, where a title could have shown a few more letters.
 *
 * It is a listbox `option` driven from a field (`aria-activedescendant`): never focused itself
 * (`tabIndex={-1}`, a press keeps the focus where it is), `aria-selected` when `active`,
 * `aria-disabled` and dimmed when `dimmed` (a click picks nothing then), described by what Enter
 * does (`description`, `aria-description`), with its shortcut as `aria-keyshortcuts`. `tip` is the
 * hover text beside it (a cut title's whole words come first in it); a row with a tip is described
 * by both, what Enter does and then the tip. A value or source hidden for want of room is still read
 * (a visually hidden copy). Styling: kit.css only; a
 * caller sets placement only.
 */
import { type ReactNode, useRef } from "react";
import { formatShortcut } from "../../commands/keys.js";
import { CheckIcon, FolderIcon, LayoutIcon, OpensIcon, PanelIcon, SettingsIcon } from "../icons.js";
import { KeyCaps } from "./KeyCaps.js";
import { ariaKeyShortcuts, Tooltip } from "./Tooltip.js";
import { shownTip, type Text } from "./text.js";
import { useIsCut } from "./use-is-cut.js";
import { VisuallyHidden } from "./VisuallyHidden.js";

/** A kind icon for the gutter. */
export type MenuRowIcon = "setting" | "panel" | "layout" | "folder";

export interface MenuRowProps {
  /** The option's id (the field's `aria-activedescendant` names it). */
  id: string;
  title: Text<"menu">;
  /** "check": an on/off or one-of command (see `checked`); an icon: the kind; null: nothing. */
  gutter: "check" | MenuRowIcon | null;
  /** With `gutter="check"`: on (the check shows). */
  checked?: boolean | undefined;
  /** Picking it opens something elsewhere (a dialog, a panel, a system window). */
  opens?: boolean | undefined;
  /** A setting's current value, as shown ("110%", "On"); hidden when it doesn't fit whole. */
  value?: string | undefined;
  /** Who added it (an extension's name); hidden when it doesn't fit whole. */
  source?: string | undefined;
  /** Its shortcut in any spelling ("Ctrl+Shift+Z"). */
  shortcut?: string | undefined;
  /** The highlighted row. */
  active: boolean;
  /** Unavailable: shown dim, and a click picks nothing. */
  dimmed?: boolean | undefined;
  /** What picking it does (or why it can't), for assistive tech. */
  description: Text<"description">;
  /** Hover text beside the row. */
  tip?: Text<"tooltip"> | undefined;
  onPick: () => void;
  onHover: () => void;
}

const ICONS: Record<MenuRowIcon, ReactNode> = {
  setting: <SettingsIcon />,
  panel: <PanelIcon />,
  layout: <LayoutIcon />,
  folder: <FolderIcon />,
};

export function MenuRow({
  id,
  title,
  gutter,
  checked,
  opens,
  value,
  source,
  shortcut,
  active,
  dimmed,
  description,
  tip,
  onPick,
  onHover,
}: MenuRowProps) {
  const name = useRef<HTMLSpanElement>(null);
  const valueEl = useRef<HTMLSpanElement>(null);
  const sourceEl = useRef<HTMLSpanElement>(null);
  const valueGone = useIsCut(valueEl, [value]);
  const sourceGone = useIsCut(sourceEl, [source]);
  const cut = useIsCut(name, [title, value, source, opens]);
  const isCheck = gutter === "check";
  const hasValue = value !== undefined && value !== "";
  const hasSource = source !== undefined && source !== "";

  const row = (
    <div
      id={id}
      role="option"
      tabIndex={-1}
      aria-selected={active}
      aria-checked={isCheck ? checked === true : undefined}
      aria-disabled={dimmed ? true : undefined}
      aria-description={description}
      aria-describedby={tip ? `${id}-does ${id}-tip` : undefined}
      aria-keyshortcuts={shortcut ? ariaKeyShortcuts(formatShortcut(shortcut)) : undefined}
      className={["k-menu-row", active && "k-menu-row--active", dimmed && "k-menu-row--dimmed"]
        .filter(Boolean)
        .join(" ")}
      onPointerMove={onHover}
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => {
        if (!dimmed) onPick();
      }}
      // the keys are the field's (aria-activedescendant): the row never has the focus, so it
      // handles no key itself; the handler only answers the click-needs-a-key lint
      onKeyDown={() => {}}
    >
      <span
        className={isCheck ? "k-menu-row-gutter k-menu-row-gutter--check" : "k-menu-row-gutter"}
      >
        {isCheck ? checked && <CheckIcon /> : gutter && ICONS[gutter]}
      </span>
      <span
        className={[
          "k-menu-row-title",
          opens && "k-menu-row-title--opens",
          hasValue && "k-menu-row-title--value",
          hasSource && "k-menu-row-title--source",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <span
          ref={name}
          className={cut ? "k-menu-row-name k-menu-row-name--cut" : "k-menu-row-name"}
        >
          {title}
        </span>
        {opens && (
          <span className="k-menu-row-opens" aria-hidden="true">
            <OpensIcon size="xs" />
          </span>
        )}
        {hasValue && (
          <span
            ref={valueEl}
            className={valueGone ? "k-menu-row-value k-menu-row-value--gone" : "k-menu-row-value"}
          >
            {value}
          </span>
        )}
        {hasValue && valueGone && <VisuallyHidden>{value}</VisuallyHidden>}
        {hasSource && (
          <span
            ref={sourceEl}
            className={
              sourceGone ? "k-menu-row-source k-menu-row-source--gone" : "k-menu-row-source"
            }
          >
            {source}
          </span>
        )}
        {hasSource && sourceGone && <VisuallyHidden>{source}</VisuallyHidden>}
      </span>
      <KeyCaps shortcut={shortcut} />
    </div>
  );

  // Always wrapped, so the row is never remounted when its title becomes cut or whole. With a
  // tip the row is described through aria-describedby, which wins over aria-description: so it
  // names both, what Enter does first, then the tip's words.
  const words = menuRowTip(title, tip, cut);
  return (
    <Tooltip title={shownTip(words)} placement="side" disabled={!words} describe={false}>
      {row}
      {tip && (
        <>
          <VisuallyHidden id={`${id}-does`} describes>
            {description}
          </VisuallyHidden>
          <VisuallyHidden id={`${id}-tip`} describes>
            {tip}
          </VisuallyHidden>
        </>
      )}
    </Tooltip>
  );
}

/** A row's hover text: a cut title's whole words, then the tip; "" when there is neither. */
export function menuRowTip(title: string, tip: string | undefined, cut: boolean): string {
  return [cut ? title : "", tip ?? ""].filter(Boolean).join("\n");
}
