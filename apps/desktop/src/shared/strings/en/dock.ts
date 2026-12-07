import type { StringEntry } from "../types.js";

/** English strings, area: The dock presets, project reloads and problems, key names. Merged with the other areas in ./index.ts. */
export const dock = {
  // The dock: layout presets and the Compact suggestion (shell/Dock.tsx)
  "layout.compact.suggest": {
    text: "This window is under {width, number} px wide; Compact fits it",
    slot: "toast",
    note: "Toast, once per run, when a project is open and the window is narrow. {width}: the width below which it is suggested. Compact is a layout preset's name; the toast's buttons apply it or stop asking.",
  },
  "layout.compact.use": {
    text: "Use Compact",
    slot: "button",
    note: "Toast button: switches to the Compact layout preset.",
  },
  "layout.compact.dismiss": {
    text: "Don't Ask Again",
    slot: "button",
    note: "Toast button: never suggest the Compact layout again.",
  },
  "layout.save.title": {
    text: "Save Layout Preset",
    slot: "title",
    note: "Title of the dialog that names a layout preset (Layout menu, Save Layout Preset…).",
  },
  "layout.save.name": {
    text: "Name",
    slot: "label",
    note: "Save Layout Preset dialog: the preset's name.",
  },
  "layout.save.cancel": {
    text: "Cancel",
    slot: "button",
    note: "Save Layout Preset dialog: closes it without saving.",
  },
  "layout.save.save": {
    text: "Save",
    slot: "button",
    note: "Save Layout Preset dialog's main button while the name is new.",
  },
  "layout.save.replace": {
    text: "Replace",
    slot: "button",
    note: "Save Layout Preset dialog's main button while the name is a saved preset's: it replaces that preset.",
  },
  "layout.save.replaces": {
    text: "Replaces the saved “{name}” layout.",
    slot: "description",
    note: "Hint under the name while it matches a saved preset; {name} is that name.",
  },
  "layout.save.noName": {
    text: "Type a name for this layout.",
    slot: "errorFix",
    note: "Error under the name field when Save is pressed with no name.",
  },
  "layout.save.builtIn": {
    text: "“{name}” is a built-in layout. Pick another name.",
    slot: "errorFix",
    note: "Error under the name field: {name} is a built-in preset's name (Edit, Focus, Compact).",
  },
  "layout.save.saved": {
    text: "Layout “{name}” saved",
    slot: "toast",
    note: "Toast after a new layout preset was saved; {name} is its name.",
  },
  "layout.save.replaced": {
    text: "Layout “{name}” replaced",
    slot: "toast",
    note: "Toast after a saved layout preset was replaced; {name} is its name.",
  },
  // Reloads and problems of the open project (project.ts, store.ts)
  "project.reload.gone": {
    text: "Project folder is missing; showing it as last loaded",
    slot: "toast",
    note: "Error toast when the open project's folder was deleted or moved; the window keeps showing the last version that loaded.",
  },
  "project.reload.errors": {
    text: "project.json has errors; showing the last version without errors",
    slot: "toast",
    note: "Error toast when a change on disk broke the project; the window keeps showing the last version that loaded. Live Checks lists the errors.",
  },
  "project.reload.json": {
    text: "project.json reloaded",
    slot: "console",
    note: "Output line after project.json changed on disk. project.json is a file name: never translated.",
  },
  "project.reload.components": {
    text: "{count, plural, one {# component rebuilt} other {# components rebuilt}}",
    slot: "console",
    note: "Output line after component files changed on disk; {count} is how many were rebuilt.",
  },
  "project.reload.assets": {
    text: "{count, plural, one {# asset reloaded} other {# assets reloaded}}",
    slot: "console",
    note: "Output line after asset files (images, audio) changed on disk; {count} is how many.",
  },
  "project.reload.same": {
    text: "Project reloaded",
    slot: "console",
    note: "Output line after a change on disk that changed none of the above.",
  },
  "project.pickerFailed": {
    text: "Couldn't show the folder picker",
    slot: "toast",
    note: "Error toast when the system's folder picker (Open Project…) couldn't be shown.",
  },
  "project.problem.gone": {
    text: "Project folder is missing.",
    slot: "errorWhat",
    note: "Live Checks error when the open project's folder was deleted or moved.",
  },
  "project.problem.settings.what": {
    text: "Project settings are invalid.",
    slot: "errorWhat",
    note: "Live Checks error, first sentence: project.json's fps or durationFrames is missing or not valid.",
  },
  "project.problem.settings.fix": {
    text: "Set fps and durationFrames in project.json.",
    slot: "errorFix",
    note: "Follows 'Project settings are invalid.': fps, durationFrames and project.json are names in the file, never translated.",
  },
  // Key names in shortcuts (commands/keys.ts, the kit's Tooltip): the words on the key caps
  "key.ctrl": {
    text: "Ctrl",
    slot: "menu",
    note: "Name of the Control key in a shortcut shown in menus and tooltips (Ctrl+Shift+Page Up). Use the word printed on that key on keyboards for your language.",
  },
  "key.shift": {
    text: "Shift",
    slot: "menu",
    note: "Name of the Shift key in a shortcut shown in menus and tooltips (Ctrl+Shift+Page Up). Use the word printed on that key on keyboards for your language.",
  },
  "key.alt": {
    text: "Alt",
    slot: "menu",
    note: "Name of the Alt key in a shortcut shown in menus and tooltips (Ctrl+Shift+Page Up). Use the word printed on that key on keyboards for your language.",
  },
  "key.escape": {
    text: "Esc",
    slot: "menu",
    note: "Name of the Escape key in a shortcut shown in menus and tooltips (Ctrl+Shift+Page Up). Use the word printed on that key on keyboards for your language.",
  },
  "key.enter": {
    text: "Enter",
    slot: "menu",
    note: "Name of the Enter (Return) key in a shortcut shown in menus and tooltips (Ctrl+Shift+Page Up). Use the word printed on that key on keyboards for your language.",
  },
  "key.space": {
    text: "Space",
    slot: "menu",
    note: "Name of the space bar in a shortcut shown in menus and tooltips (Ctrl+Shift+Page Up). Use the word printed on that key on keyboards for your language.",
  },
  "key.tab": {
    text: "Tab",
    slot: "menu",
    note: "Name of the Tab key in a shortcut shown in menus and tooltips (Ctrl+Shift+Page Up). Use the word printed on that key on keyboards for your language.",
  },
  "key.backspace": {
    text: "Backspace",
    slot: "menu",
    note: "Name of the Backspace key in a shortcut shown in menus and tooltips (Ctrl+Shift+Page Up). Use the word printed on that key on keyboards for your language.",
  },
  "key.delete": {
    text: "Delete",
    slot: "menu",
    note: "Name of the Delete key in a shortcut shown in menus and tooltips (Ctrl+Shift+Page Up). Use the word printed on that key on keyboards for your language.",
  },
  "key.home": {
    text: "Home",
    slot: "menu",
    note: "Name of the Home key in a shortcut shown in menus and tooltips (Ctrl+Shift+Page Up). Use the word printed on that key on keyboards for your language.",
  },
  "key.end": {
    text: "End",
    slot: "menu",
    note: "Name of the End key in a shortcut shown in menus and tooltips (Ctrl+Shift+Page Up). Use the word printed on that key on keyboards for your language.",
  },
  "key.pageUp": {
    text: "Page Up",
    slot: "menu",
    note: "Name of the Page Up key in a shortcut shown in menus and tooltips (Ctrl+Shift+Page Up). Use the word printed on that key on keyboards for your language.",
  },
  "key.pageDown": {
    text: "Page Down",
    slot: "menu",
    note: "Name of the Page Down key in a shortcut shown in menus and tooltips (Ctrl+Shift+Page Up). Use the word printed on that key on keyboards for your language.",
  },
} as const satisfies Record<string, StringEntry>;
