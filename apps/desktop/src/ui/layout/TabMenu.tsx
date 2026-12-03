/**
 * The tab's right-click menu and the move chooser: the non-drag way to move a panel, in two steps.
 * Step one names a place ("In This Group…", "Tab with Preview…", "Next to Preview…"); step two
 * lists the drops there, exactly the ones a drag can make (`targets.ts`). Focusing or hovering an
 * item calls its `hover` (the overlay draws the drop there).
 */
import type { UiText } from "../../shared/strings/index.js";
import { Menu, type MenuEntry } from "../look/kit/Menu.js";

export interface TabMenuItem {
  /** a stable key when labels can repeat */
  id?: string;
  label: UiText<"menu">;
  enabled: boolean;
  run: () => void;
  shortcut?: string;
  hover?: () => void;
}

export interface TabMenuProps {
  at: { x: number; y: number };
  /** Accessible name of the menu. */
  label: UiText<"aria">;
  items: (TabMenuItem | "separator")[];
  onClose: () => void;
}

export function TabMenu({ at, label, items, onClose }: TabMenuProps) {
  const entries: MenuEntry[] = items.map((i) =>
    i === "separator"
      ? { separator: true }
      : {
          label: i.label,
          ...(i.id ? { id: i.id } : {}),
          disabled: !i.enabled,
          onSelect: i.run,
          ...(i.shortcut ? { shortcut: i.shortcut } : {}),
          ...(i.hover ? { onHover: i.hover } : {}),
        },
  );
  return <Menu at={at} items={entries} onClose={onClose} label={label} />;
}
