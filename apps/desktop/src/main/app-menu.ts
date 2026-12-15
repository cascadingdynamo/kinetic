import type { MenuItemConstructorOptions } from "electron";

/**
 * The native application menu, or null for none. Linux and Windows: none, the app draws its own
 * menu bar and Electron's default would show a second one above it. macOS: the system menu bar is
 * outside the window, and macOS sends Cmd+Q, Cmd+H and the text editing keys (Cmd+Z/C/V/X/A)
 * through it, so it holds those. A key reaches the menu only when the page leaves it unhandled:
 * Cmd+Z stays the app's Undo (its history) everywhere but a text field, which the app's key
 * handler leaves to the field (commands/registry.ts), so Undo and Redo here undo the typing.
 * Labels come from the roles, in the system's language.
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
