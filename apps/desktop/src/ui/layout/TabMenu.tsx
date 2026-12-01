/**
 * The tab's right-click menu and the move chooser: the non-drag way to move a panel, in two steps.
 * Step one lists the other panels ("Next to Preview…"); step two offers exactly the choices the
 * drag compass would show over that panel (no-ops and duplicates left out). Hovering or focusing
 * an item calls its `hover` (Task 8 draws the preview there).
 */
import { Menu, type MenuEntry } from "../look/kit/Menu.js";

export interface TabMenuItem {
  label: string;
  enabled: boolean;
  run: () => void;
  shortcut?: string;
  hover?: () => void;
}

export interface TabMenuProps {
  at: { x: number; y: number };
  /** Accessible name of the menu. */
  label: string;
  items: (TabMenuItem | "separator")[];
  onClose: () => void;
}

export function TabMenu({ at, label, items, onClose }: TabMenuProps) {
  const entries: MenuEntry[] = items.map((i) =>
    i === "separator"
      ? { separator: true }
      : {
          label: i.label,
          disabled: !i.enabled,
          onSelect: i.run,
          ...(i.shortcut ? { shortcut: i.shortcut } : {}),
          ...(i.hover ? { onHover: i.hover } : {}),
        },
  );
  return <Menu at={at} items={entries} onClose={onClose} label={label} />;
}
