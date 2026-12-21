/**
 * What the menus hold, from the command registry: which menus show, and each one's items. The row
 * in the window (MenuBar.tsx) and the Mac's menu bar (system-menu.ts) both draw this, so a command
 * has one definition for both.
 */
import type { SystemMenuEntry } from "../../shared/system-menu.js";
import {
  type Command,
  type CommandCategory,
  commandName,
  getCommands,
  isAvailable,
  isShown,
  MENU_ORDER,
  menuCommands,
  shortcutIn,
} from "../commands/registry.js";

/**
 * One menu's items: every command of the category that shows in menus, greyed when it can't run
 * now (`isAvailable`, so a `when` that throws greys its item and breaks nothing). A command with
 * `checked` is an on/off item with a check while it is on (a `checked` that throws: off). A
 * separator parts the groups (`menuGroup`), where one item's group differs from the one before.
 * The keys are those of the window `windowKey`; `as` may put another command in one's place.
 */
export function menuEntries(
  category: CommandCategory,
  windowKey: string,
  as: (c: Command) => Command = (c) => c,
): SystemMenuEntry[] {
  const out: SystemMenuEntry[] = [];
  let group: string | undefined;
  for (const [i, listed] of menuCommands(category).entries()) {
    if (i > 0 && listed.menuGroup !== group) out.push({ separator: true });
    group = listed.menuGroup;
    const c = as(listed);
    const key = shortcutIn(c, windowKey).shortcut;
    out.push({
      id: c.id,
      label: commandName(c),
      ...(key ? { key } : {}),
      disabled: !isAvailable(c),
      ...(c.checked ? { checked: isChecked(c.checked) } : {}),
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
  // Edit is the project's: a command of it waiting for a project keeps no Edit menu up
  return MENU_ORDER.filter((c) => c === "Settings" || (c === "Edit" ? hasProject : live.has(c)));
}
