/**
 * The tab's right-click menu: the non-drag way to move a panel. It offers the same choices as the
 * drag compass, each computed before the menu opens, so a choice that would change nothing is
 * shown disabled (kept in place, so the menu's shape never shifts). Task 8 adds the hover preview.
 */
import { Menu, type MenuEntry } from "../look/kit/Menu.js";

export interface TabMenuItem {
  label: string;
  enabled: boolean;
  run: () => void;
  shortcut?: string;
}

export interface TabMenuProps {
  at: { x: number; y: number };
  panelTitle: string;
  items: (TabMenuItem | "separator")[];
  onClose: () => void;
}

export function TabMenu({ at, panelTitle, items, onClose }: TabMenuProps) {
  const entries: MenuEntry[] = items.map((i) =>
    i === "separator"
      ? { separator: true }
      : {
          label: i.label,
          disabled: !i.enabled,
          onSelect: i.run,
          ...(i.shortcut ? { shortcut: i.shortcut } : {}),
        },
  );
  return <Menu at={at} items={entries} onClose={onClose} label={`${panelTitle} tab`} />;
}
