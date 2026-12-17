import type { Menu, MenuItemConstructorOptions } from "electron";

/**
 * The native application menu, or null for none. Linux and Windows: none, the app draws its own
 * menu bar and Electron's default would show a second one above it. macOS: the system menu bar is
 * outside the window, and macOS sends Cmd+Q, Cmd+H and the text editing keys (Cmd+Z/C/V/X/A)
 * through it, so it holds those. A key reaches the menu only when the page leaves it unhandled:
 * Cmd+Z stays the app's Undo (its history) everywhere but a text field, which the app's key
 * handler leaves to the field (commands/registry.ts), so Undo and Redo here undo the typing.
 * The roles' labels are Electron's own, in English whatever the system's language.
 */
export function appMenuTemplate(platform: NodeJS.Platform): MenuItemConstructorOptions[] | null {
  if (platform !== "darwin") return null;
  return [
    { role: "appMenu" },
    {
      role: "editMenu",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
  ];
}

/** How long after the menus close a click still counts as chosen in them (macOS may close the menu
    before it sends the click). */
const CHOSEN_MS = 250;

/**
 * Whether a click on an item of `menu` was made in an open menu, by mouse, Return or VoiceOver,
 * and not by the item's key. On macOS a shown key always works (`registerAccelerator` is for
 * Windows and Linux only), and Electron's `triggeredByAccelerator` is true for Return too. The
 * page is the one place that runs keys, so a click outside an open menu is dropped.
 */
export function chosenInMenu(menu: Pick<Menu, "on">, now: () => number = Date.now): () => boolean {
  let open = false;
  let closedAt = Number.NEGATIVE_INFINITY;
  menu.on("menu-will-show", () => {
    open = true;
  });
  menu.on("menu-will-close", () => {
    open = false;
    closedAt = now();
  });
  return () => open || now() - closedAt < CHOSEN_MS;
}
