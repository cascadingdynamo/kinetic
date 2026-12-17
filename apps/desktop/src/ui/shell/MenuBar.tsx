/**
 * The menu bar, generated from the command registry: one menu per category that has a command
 * shown now (`liveCategories`). The first, the app's own menu (Kinetic), is always there and its
 * title is the name alone (the window's icon already shows the brand). Click opens a menu; while
 * one is open, hovering another title or pressing Left/Right switches to it.
 * Items show the command's shortcut and run it through the registry. On a Mac the system's menu bar
 * takes its place (system-menu.ts).
 */
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { UiText } from "../../shared/strings/index.js";
import { formatShortcut } from "../commands/keys.js";
import {
  type CommandCategory,
  getCommandsVersion,
  menuName,
  runCommand,
  subscribeCommands,
} from "../commands/registry.js";
import { Menu, type MenuEntry } from "../look/kit/Menu.js";
import { useStore } from "../store.js";
import { MAIN_WINDOW } from "../window-scope.js";
import { liveCategories, menuBarCategories, menuEntries } from "./menu-model.js";

interface Open {
  category: CommandCategory;
  at: { x: number; y: number };
}

/** One menu's items (`menuEntries`) as the kit's menu takes them. */
export function menuBarItems(category: CommandCategory): MenuEntry[] {
  return menuEntries(category, MAIN_WINDOW).map((e) =>
    "separator" in e
      ? e
      : {
          label: e.label as UiText<"menu">,
          ...(e.key ? { shortcut: formatShortcut(e.key) } : {}),
          ...(e.checked !== undefined ? { checked: e.checked, toggle: true } : {}),
          disabled: e.disabled,
          onSelect: () => {
            void runCommand(e.id);
          },
        },
  );
}

export function MenuBar() {
  const version = useSyncExternalStore(subscribeCommands, getCommandsVersion);
  // Opening or closing a project changes which commands are available (e.g. Playback).
  const hasProject = useStore((s) => s.project !== null);
  const [open, setOpen] = useState<Open | null>(null);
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
  const close = () => setOpen(null);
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
          // A press on the open menu's own title doesn't close it (Menu `opener`): this click
          // does, so a second click on a title closes its menu and a click after Escape opens it.
          onClick={() => (open?.category === category ? close() : openMenu(category))}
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
          opener={buttons.current.get(open.category) ?? null}
        />
      )}
    </div>
  );
}
