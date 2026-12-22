import type { StringEntry } from "../types.js";

/** English strings, area: Menu bar menus, palette groups, built-in commands, the palette, the shell. Merged with the other areas in ./index.ts. */
export const menus = {
  // The menu bar's menus and the palette's groups (plan Task 19; commands/registry.ts)
  "menu.kinetic": {
    text: "Kinetic",
    slot: "menu",
    note: "Name of the first menu of the menu bar: the app's own items (Command Palette and Settings). On macOS this is the system's app menu. The product name; usually not translated.",
  },
  "menu.file": {
    text: "File",
    slot: "menu",
    note: "Menu bar menu with the project items (Open Project…, Close Project, recent projects).",
  },
  "menu.edit": {
    text: "Edit",
    slot: "menu",
    note: "Menu bar menu with Undo and Redo.",
  },
  "menu.add": {
    text: "Add",
    slot: "menu",
    note: "Menu bar menu, after Edit, with what can be put into the video (Add Text). A verb.",
  },
  "menu.view": {
    text: "View",
    slot: "menu",
    note: "Menu bar menu with what the window shows (the Preview's zoom, safe areas and similar).",
  },
  "menu.playback": {
    text: "Playback",
    slot: "menu",
    note: "Menu bar menu with play, pause and frame stepping.",
  },
  "menu.layout": {
    text: "Layout",
    slot: "menu",
    note: "Menu bar menu with the panel layout presets and panel moves.",
  },
  "menu.window": {
    text: "Window",
    slot: "menu",
    note: "Menu bar menu with Full Screen and the panels to show.",
  },
  "menu.help": {
    text: "Help",
    slot: "menu",
    note: "Menu bar menu with Keyboard Shortcuts and the guides.",
  },
  // The Mac menu bar's own items (ui/shell/system-menu.ts): Electron has them in English only
  "menu.mac.about": {
    text: "About Kinetic",
    slot: "menu",
    note: "Kinetic menu item on a Mac: shows the system's About window with the version.",
  },
  "menu.mac.settings": {
    text: "Settings…",
    slot: "menu",
    note: "Kinetic menu item on a Mac (Cmd+,): opens the Settings window. With an ellipsis, as Apple's own apps have it; elsewhere it is “Settings”.",
  },
  "menu.mac.services": {
    text: "Services",
    slot: "menu",
    note: "Kinetic menu item on a Mac: the system's Services submenu. Use Apple's word in your language.",
  },
  "menu.mac.hide": {
    text: "Hide Kinetic",
    slot: "menu",
    note: "Kinetic menu item on a Mac (Cmd+H): hides every Kinetic window.",
  },
  "menu.mac.hideOthers": {
    text: "Hide Others",
    slot: "menu",
    note: "Kinetic menu item on a Mac: hides every other app's windows.",
  },
  "menu.mac.showAll": {
    text: "Show All",
    slot: "menu",
    note: "Kinetic menu item on a Mac: shows the windows of every hidden app again.",
  },
  "menu.mac.quit": {
    text: "Quit Kinetic",
    slot: "menu",
    note: "Kinetic menu item on a Mac (Cmd+Q): saves everything and ends Kinetic.",
  },
  "menu.mac.closeWindow": {
    text: "Close Window",
    slot: "menu",
    note: "File menu item on a Mac (Cmd+W): closes the window in front.",
  },
  "menu.mac.cut": {
    text: "Cut",
    slot: "menu",
    note: "Edit menu item on a Mac (Cmd+X), for text.",
  },
  "menu.mac.copy": {
    text: "Copy",
    slot: "menu",
    note: "Edit menu item on a Mac (Cmd+C), for text.",
  },
  "menu.mac.paste": {
    text: "Paste",
    slot: "menu",
    note: "Edit menu item on a Mac (Cmd+V), for text.",
  },
  "menu.mac.selectAll": {
    text: "Select All",
    slot: "menu",
    note: "Edit menu item on a Mac (Cmd+A), for text.",
  },
  "menu.mac.minimize": {
    text: "Minimize",
    slot: "menu",
    note: "Window menu item on a Mac (Cmd+M): puts the window in the Dock.",
  },
  "menu.mac.zoom": {
    text: "Zoom",
    slot: "menu",
    note: "Window menu item on a Mac: makes the window larger, or its old size again. Apple's word for it, not the Preview's zoom.",
  },
  "menu.mac.front": {
    text: "Bring All to Front",
    slot: "menu",
    note: "Window menu item on a Mac: puts every Kinetic window in front of other apps.",
  },
  "command.group.settings": {
    text: "Settings",
    slot: "title",
    note: "Group name in the command palette and the keyboard shortcut list for Command Palette, Settings, Export Settings…, Import Settings… and one entry per setting. In the menu bar these sit in the Kinetic menu.",
  },
  // Built-in commands: menu items and palette entries (commands/defaults.ts, commands/project.ts)
  "command.app.palette": {
    text: "Command Palette",
    slot: "menu",
    note: "Kinetic menu item and command (Ctrl+K), above Settings: opens the command palette, a search over every command. In the shortcut list it sits in the Settings group.",
  },
  "command.app.shortcuts": {
    text: "Keyboard Shortcuts",
    slot: "menu",
    note: "Help menu item and command (?): shows the list of keyboard shortcuts.",
  },
  "command.app.fullscreen": {
    text: "Full Screen",
    slot: "menu",
    note: "Window menu item and command (F11), checked while the window fills the screen; choosing it turns full screen on or off.",
  },
  "command.help.sandboxGuide": {
    text: "Sandbox Guide",
    slot: "menu",
    note: "Help menu item and command, only while Chromium's sandbox is off: opens the guide on how to run Kinetic with it on.",
  },
  "command.app.restart": {
    text: "Restart Kinetic",
    slot: "menu",
    note: "Command in the palette's Settings group: saves everything, then closes Kinetic and starts it again with the same project and layout (settings that apply after a restart take effect).",
  },
  "command.app.checkUpdates": {
    text: "Check for Updates",
    slot: "menu",
    note: "Kinetic menu item and command: looks for a newer verified release now and says what it found. Nothing is downloaded or installed. No ellipsis: it asks nothing first.",
  },
  "command.app.settings": {
    text: "Settings",
    slot: "menu",
    note: "Kinetic menu item and command (Ctrl+,): opens the Settings window (or brings it forward). No ellipsis: it asks nothing first.",
  },
  "command.file.new": {
    text: "New Project…",
    slot: "menu",
    note: "File menu item and command (Ctrl+N): opens the dialog that makes a new project from a template. Also the New Project button's tooltip on the start screen.",
  },
  "command.file.open": {
    text: "Open Project…",
    slot: "menu",
    note: "File menu item and command (Ctrl+O): asks for a project folder, then opens it. Also the Open button's tooltip on the start screen and in the empty Preview.",
  },
  "command.file.close": {
    text: "Close Project",
    slot: "menu",
    note: "File menu item and command: closes the open project and shows the start screen.",
  },
  "command.file.revealFolder": {
    text: "Show Project Folder",
    slot: "menu",
    note: "File menu item and command: shows the project's folder in the system's file manager.",
  },
  "command.project.retrySave": {
    text: "Retry Save",
    slot: "menu",
    note: "File menu item and command, shown while changes couldn't be saved to project.json (a full or read-only disk, a busy file, a missing folder): writes them again, in order. The error toast names it ('…, then choose Retry Save.'), so keep the two the same.",
  },
  "command.file.openRecent": {
    text: "Open Recent: {project}",
    slot: "menu",
    note: "File menu item and command, one per recently opened project; {project} is the project's folder name.",
  },
  // The command palette and the shortcut list (palette/Palette.tsx, commands/ShortcutList.tsx)
  "palette.title": {
    text: "Command Palette",
    slot: "title",
    note: "Title of the command palette (Ctrl+K), read by screen readers: a search over every command.",
  },
  "palette.search": {
    text: "Search Commands",
    slot: "label",
    note: "Accessible name of the command palette's search field.",
  },
  "palette.placeholder": {
    text: "Type a command",
    slot: "placeholder",
    note: "Placeholder in the command palette's empty search field.",
  },
  "palette.none": {
    text: "No commands match “{query}”",
    slot: "emptyTitle",
    note: "Command palette, when no command matches the search; {query} is what the user typed.",
  },
  "palette.list": {
    text: "Commands",
    slot: "aria",
    note: "Accessible name of the command palette's result list.",
  },
  "palette.unavailable.panel": {
    text: "Needs the {panel} panel on screen",
    slot: "description",
    note: "Command palette: why a dimmed row can't run now; the command works only while its panel shows. {panel} is the panel's name (Code). Enter does nothing on it; nothing opens the panel.",
  },
  "palette.unavailable.project": {
    text: "Open a project first",
    slot: "description",
    note: "Command palette: why a dimmed row can't run now; the command acts on the open project and none is open (the start screen shows). Enter does nothing on it.",
  },
  "palette.unavailable.mainWindow": {
    text: "Only in the main window",
    slot: "description",
    note: "Command palette in another window (Settings, a popped-out panel): why a dimmed row can't run there; the command acts on the main window's own parts (the dock's layout and panels). Enter does nothing on it.",
  },
  "palette.tip.group": {
    text: "In the {area} group",
    slot: "tooltip",
    note: "Command palette, the tooltip of a row while the list is filtered (unfiltered, the group is a header above the rows); {area} is the group's name (Playback).",
  },
  "palette.tip.section": {
    text: "In Settings at {section}",
    slot: "tooltip",
    note: "Command palette, the tooltip of a setting's row: where the setting is in Settings; {section} is the section's name (Appearance).",
  },
  "palette.tip.alsoKey": {
    text: "Also {shortcut}",
    slot: "tooltip",
    note: "Command palette, the tooltip of a row whose command has a second shortcut (the row shows the first); {shortcut} is that key, such as Ctrl+Y.",
  },
  // The command palette's ask stage (palette/AskStage.tsx) and a value's home field in edit mode
  "values.editing": {
    text: "{title}, editing",
    slot: "aria",
    note: "Accessible name of the field where a command asks for a value: the command palette's ask stage (its field), or the value's own field (such as the frame number under the Preview) opened by the command. {title} is the command's name without its ellipsis (Go to Frame). Screen readers hear the same words in both places.",
  },
  "shortcuts.title": {
    text: "Keyboard Shortcuts",
    slot: "title",
    note: "Title of the dialog listing every keyboard shortcut, grouped like the menus.",
  },
  "shortcuts.done": {
    text: "Done",
    slot: "button",
    note: "Closes the keyboard shortcut list.",
  },
  "shortcuts.none": {
    text: "No shortcuts",
    slot: "emptyTitle",
    note: "Keyboard shortcut list when no command has a shortcut.",
  },
  // The shell: menu bar, status bar and window title (shell/App.tsx, shell/PlaybackStatus.tsx, project.ts)
  "app.name": {
    text: "Kinetic",
    slot: "title",
    note: "The product name, next to its mark at the left of the menu bar, and the window title while no project is open. Usually not translated.",
  },
  "app.menuBar": {
    text: "Menu Bar",
    slot: "aria",
    note: "Accessible name of the bar with the menus at the top of the window.",
  },
  "app.noProject": {
    text: "No project open",
    slot: "status",
    note: "Status bar, left, where the project's name shows once one is open.",
  },
  "app.version": {
    text: "Kinetic {version}",
    slot: "status",
    note: "Status bar, right: the app and its version; {version} is like 0.7.2.",
  },
  "app.window.title": {
    text: "{project} – Kinetic",
    slot: "title",
    note: "Window title (taskbar and window switcher) while a project is open; {project} is its folder name.",
  },
  "app.window.titleErrors": {
    text: "{project} (Errors) – Kinetic",
    slot: "title",
    note: "Window title while the open project has errors (Live Checks lists them); {project} is its folder name.",
  },
  "app.window.titleUnsaved": {
    text: "{project} (Not Saved) – Kinetic",
    slot: "title",
    note: "Window title while changes on screen couldn't be saved to project.json (a full or read-only disk, a busy file, a missing folder), as office apps mark an unsaved document; {project} is its folder name. Shown instead of the errors title. The status bar shows the same state as a badge.",
  },
  "app.window.titleReadOnly": {
    text: "{project} (Read-Only) – Kinetic",
    slot: "title",
    note: "Window title while the open project is read-only (a newer Kinetic saved it, so this version never changes it), as office apps mark a read-only document; {project} is its folder name. Shown instead of the errors title.",
  },
  "status.frame": {
    text: "Frame {frame} ({time})",
    slot: "status",
    note: "Status bar: the playhead's frame, then the same point as a time in the user's time format; {frame} is the frame number, {time} like 4.33s or 00:00:04:10.",
  },
  "status.frame.alone": {
    text: "Frame {frame}",
    slot: "status",
    note: "Status bar: the playhead's frame, when the user's time format is frames (the time would only repeat it); {frame} is the frame number.",
  },
  "status.dropping": {
    text: "Dropping frames",
    slot: "status",
    note: "Status bar warning badge (an icon), tooltip and accessible name: playback can't keep up, so frames are skipped. Also said to screen readers from under the Preview when it starts.",
  },
  "status.size": {
    text: "Frame size and aspect ratio",
    slot: "tooltip",
    note: "Tooltip of the status bar's video size, like 1920 × 1080 px, 16:9.",
  },
  "status.size.aria": {
    text: "Frame Size: {size}",
    slot: "aria",
    note: "Accessible name of the status bar's video size; {size} is like 1920 × 1080 px, 16:9.",
  },
  "size.describe": {
    text: "{w} × {h} px, {a}",
    slot: "label",
    note: "A video size in pixels with its aspect ratio, like 1920 × 1080 px, 16:9: in the status bar and in the New Project dialog's size list. {w} and {h} are pixels, {a} is the ratio (16:9); × is the multiplication sign. The owner chose this form (px, a comma, Title Case Vertical): keep it.",
  },
  "size.describe.vertical": {
    text: "{w} × {h} px, {a} Vertical",
    slot: "label",
    note: "Like the plain size, for a 9:16 video (1080 × 1920 px, 9:16 Vertical): the last word says the frame is taller than wide. The owner chose this form (px, a comma, Title Case Vertical): keep it.",
  },
  "size.describe.plain": {
    text: "{w} × {h} px",
    slot: "label",
    note: "A video size in pixels with no aspect ratio, like 1920 × 1080 px: used when no ratio can be worked out. The owner chose px as the unit: keep it.",
  },
} as const satisfies Record<string, StringEntry>;
