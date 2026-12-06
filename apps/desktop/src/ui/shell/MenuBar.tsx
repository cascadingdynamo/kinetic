/**
 * The menu bar, generated from the command registry: one menu per category that has a command
 * shown now (`liveCategories`). The first, the app's own menu (Kinetic), is always there and its
 * title is the name alone (the window's icon already shows the brand). Click opens a menu; while
 * one is open, hovering another title or pressing Left/Right switches to it.
 * Items show the command's shortcut and run it through the registry.
 */
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { formatShortcut } from "../commands/keys.js";
import {
  type CommandCategory,
  commandName,
  getCommands,
  getCommandsVersion,
  isAvailable,
  isShown,
  MENU_ORDER,
  menuCommands,
  menuName,
  runCommand,
  subscribeCommands,
} from "../commands/registry.js";
import { Menu, type MenuEntry } from "../look/kit/Menu.js";
import { useStore } from "../store.js";

interface Open {
  category: CommandCategory;
  at: { x: number; y: number };
}

/**
 * One menu's items: every command of the category that shows in menus, greyed when it can't run
 * now (`isAvailable`, so a `when` that throws greys its item and breaks nothing). A command with
 * `checked` is an on/off item with a check while it is on (a `checked` that throws: off). A
 * separator parts the groups (`menuGroup`), where one item's group differs from the one before.
 */
export function menuBarItems(category: CommandCategory): MenuEntry[] {
  const out: MenuEntry[] = [];
  let group: string | undefined;
  for (const [i, c] of menuCommands(category).entries()) {
    if (i > 0 && c.menuGroup !== group) out.push({ separator: true });
    group = c.menuGroup;
    out.push({
      label: commandName(c),
      ...(c.shortcut ? { shortcut: formatShortcut(c.shortcut) } : {}),
      ...(c.checked ? { checked: isChecked(c.checked), toggle: true } : {}),
      disabled: !isAvailable(c),
      onSelect: () => {
        void runCommand(c.id);
      },
    });
  }
  return out;
}

/** A command's on/off state; a `checked` that throws or answers anything but true is off. */
export function isChecked(checked: () => boolean): boolean {
  try {
    return checked() === true;
  } catch {
    return false;
  }
}

/**
 * The categories with a menu command shown now (`isShown`): one that can run, or one that can't
 * and says why (no project open, its panel off screen), so a menu whose items all wait for a
 * project stays, greyed, on the start screen (#174). A command that doesn't apply on this
 * machine (`requires`) keeps no menu up.
 */
export function liveCategories(): Set<CommandCategory> {
  return new Set(
    getCommands()
      .filter((c) => c.menu !== false && isShown(c))
      .map((c) => c.category),
  );
}

/**
 * The menus shown, in menu-bar order: the app's own menu always (its title is the brand), Edit
 * while a project is open, and every other category with an available command (`live`).
 */
export function menuBarCategories(
  live: ReadonlySet<CommandCategory>,
  hasProject: boolean,
): CommandCategory[] {
  return MENU_ORDER.filter((c) => c === "Settings" || (c === "Edit" && hasProject) || live.has(c));
}

export function MenuBar() {
  const version = useSyncExternalStore(subscribeCommands, getCommandsVersion);
  // Opening or closing a project changes which commands are available (e.g. Playback).
  const hasProject = useStore((s) => s.project !== null);
  const [open, setOpen] = useState<Open | null>(null);
  const closedAt = useRef<{ category: CommandCategory; t: number } | null>(null);
  const buttons = useRef(new Map<CommandCategory, HTMLButtonElement>());

  const categories = useMemo(() => {
    void version;
    void hasProject;
    const live = liveCategories();
    // Edit stays while a project is open, its items greyed when there is nothing to undo or
    // redo: a menu title that came and went with each change would shift the menus after it.
    return menuBarCategories(live, hasProject);
  }, [version, hasProject]);

  const openMenu = (category: CommandCategory) => {
    const r = buttons.current.get(category)?.getBoundingClientRect();
    if (r) setOpen({ category, at: { x: r.left, y: r.bottom + 2 } });
  };
  const close = () => {
    setOpen((o) => {
      if (o) closedAt.current = { category: o.category, t: performance.now() };
      return null;
    });
  };
  const step = (dir: 1 | -1) => {
    if (!open) return;
    const i = categories.indexOf(open.category);
    const next = categories[(i + dir + categories.length) % categories.length];
    if (next) openMenu(next);
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Left/Right bubble up from the open menu
    <div
      className="k-menubar-items"
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          step(e.key === "ArrowRight" ? 1 : -1);
          e.preventDefault();
        }
      }}
    >
      {categories.map((category) => (
        <button
          key={category}
          type="button"
          className={category === "Settings" ? "k-menubar-btn k-menubar-btn--app" : "k-menubar-btn"}
          aria-haspopup="menu"
          aria-expanded={open?.category === category}
          ref={(el) => {
            if (el) buttons.current.set(category, el);
            else buttons.current.delete(category);
          }}
          // A click does not move focus here, so after a menu closes Space plays again instead of
          // re-opening this menu (Tab and the keyboard still reach the titles).
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            const last = closedAt.current;
            closedAt.current = null;
            // The click that closes an open menu (pointerdown outside) must not reopen it.
            if (last?.category === category && performance.now() - last.t < 300) return;
            openMenu(category);
          }}
          onPointerEnter={() => {
            if (open && open.category !== category) openMenu(category);
          }}
        >
          {menuName(category)}
        </button>
      ))}
      {open && (
        <Menu
          key={open.category}
          at={open.at}
          label={menuName(open.category)}
          items={menuBarItems(open.category)}
          onClose={close}
        />
      )}
    </div>
  );
}
