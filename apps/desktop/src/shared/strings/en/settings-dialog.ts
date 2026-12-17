import type { StringEntry } from "../types.js";

/** English strings, area: The Settings window. Merged with the other areas in ./index.ts. */
export const settingsDialog = {
  // The Settings window (settings/SettingsView.tsx, settings/SettingRow.tsx, settings/controls.tsx)
  "settings.dialog.title": {
    text: "Settings",
    slot: "title",
    note: "Title of the Settings window (Ctrl+,).",
  },
  "settings.dialog.tabs": {
    text: "Settings For",
    slot: "aria",
    note: "Accessible name of the App | Project switch at the top of the Settings window: whose settings are shown.",
  },
  "settings.dialog.tab.app": {
    text: "App",
    slot: "label",
    note: "Segment of the Settings window's switch: settings of the app on this computer (interface size, language...).",
  },
  "settings.dialog.tab.project": {
    text: "Project",
    slot: "label",
    note: "Segment of the Settings window's switch: settings of the open project (video size, frame rate...).",
  },
  "settings.dialog.tab.noProject": {
    text: "Open a project to change its settings.",
    slot: "tooltip",
    note: "Tooltip of the Project segment of the Settings window while no project is open (the segment is grayed out).",
  },
  "settings.dialog.sections": {
    text: "Sections",
    slot: "aria",
    note: "Accessible name of the list of sections on the left of the Settings window (Appearance, Editing, Output...).",
  },
  "settings.dialog.more": {
    text: "More",
    slot: "aria",
    note: "Accessible name of the ⋯ button at the top right of the Settings window; it opens a menu with Reset All, Export Settings… and Import Settings….",
  },
  "settings.dialog.resetAll": {
    text: "Reset All",
    slot: "menu",
    note: "Item of the Settings window's ⋯ menu: puts every Kinetic setting of the shown tab (App or Project) back to its default; an extension's settings are left alone (each extension section has its own Reset {section}). Settings' footer then offers Undo.",
  },
  "settings.dialog.resetSection": {
    text: "Reset {section}",
    slot: "menu",
    note: "Item of the Settings window's ⋯ menu, above Reset All: puts every setting of the shown section back to its default. {section} is the section's name (Appearance). Settings' footer then offers Undo.",
  },
  "settings.dialog.resetSection.none": {
    text: "Every setting in {section} is at its default.",
    slot: "tooltip",
    note: "Tooltip of the grayed-out Reset {section} item: nothing in the shown section differs from its default. {section} is the section's name (Appearance).",
  },
  "settings.dialog.resetAll.none": {
    text: "Every Kinetic setting on this tab is at its default.",
    slot: "tooltip",
    note: "Tooltip of the grayed-out Reset All item: no Kinetic setting on the shown tab differs from its default (extension settings don't count).",
  },
  "settings.resetAll.confirm.title": {
    text: "Reset all settings?",
    slot: "confirm",
    note: "Title of the question the Settings window asks after Reset All in its ⋯ menu, before anything changes.",
  },
  "settings.resetAll.confirm.body": {
    text: "Every Kinetic setting on this tab goes back to its default. Extension settings stay as they are.",
    slot: "description",
    note: "Line under the 'Reset all settings?' title: what Reset All does. 'This tab' is the App or Project tab shown in the Settings window; extension settings are not reset.",
  },
  "settings.resetAll.confirm.action": {
    text: "Reset All",
    slot: "button",
    note: "Button of the 'Reset all settings?' question: resets the settings of the shown tab. Next to Cancel.",
  },
  "settings.import.confirm.title": {
    text: "Import settings?",
    slot: "confirm",
    note: "Title of the question the Settings window asks after Import Settings… in its ⋯ menu, after the user chose a file whose settings would replace ones they changed.",
  },
  "settings.import.confirm.body": {
    text: "{count, plural, one {This file replaces # setting you changed.} other {This file replaces # settings you changed.}}",
    slot: "description",
    note: "Line under the 'Import settings?' title: what an import does to settings the user changed. {count}: how many of them it replaces. The file is already chosen.",
  },
  "settings.import.confirm.action": {
    text: "Import",
    slot: "button",
    note: "Button of the 'Import settings?' question: applies the chosen file. Next to Cancel.",
  },
  "settings.search.label": {
    text: "Search Settings",
    slot: "aria",
    note: "Accessible name of the search field at the top left of the Settings window (Ctrl+F focuses it).",
  },
  "settings.search.placeholder": {
    text: "Search settings",
    slot: "placeholder",
    note: "Placeholder of the Settings window's search field. It finds settings by their names and words; @changed, @restart and @ext:<name> filter them (not translated).",
  },
  "settings.search.results": {
    text: "Search Results",
    slot: "aria",
    note: "Accessible name of the Settings window's pane while it shows what the search field found, grouped by section.",
  },
  "settings.search.matches": {
    text: "{count, plural, one {# match} other {# matches}}",
    slot: "status",
    note: "Tooltip and accessible description of the badge (a magnifier and a number) beside a section name while the Settings window searches. {count} is how many of the section's settings the search found (1 or more).",
  },
  "settings.search.found": {
    text: "{count, plural, =0 {No matching settings} one {# setting found} other {# settings found}}",
    slot: "status",
    note: "Said to a screen reader after each change of the Settings window's search: how many settings it found on the shown tab. {count} is 0 or more.",
  },
  "settings.search.none": {
    text: "No matching settings",
    slot: "emptyTitle",
    note: "Shown in the Settings window's pane when the search finds nothing on the shown tab.",
  },
  "settings.row.reset": {
    text: "Reset to Default ({value})",
    slot: "aria",
    note: "Tooltip and accessible name of the round-arrow button at the end of a setting's row, there while the value differs from the default and shown while the pointer is over the row or the focus is in it. {value} is the default it goes back to, as shown: 100%, On, English...",
  },
  "settings.row.restart": {
    text: "Applies after a restart",
    slot: "status",
    note: "Tooltip of the badge (a clockwise circular arrow) on a setting that takes effect the next time the app starts (Language).",
  },
  "settings.restart.pending": {
    text: "{count, plural, one {{names} applies after a restart} other {{names} apply after a restart}}",
    slot: "status",
    note: "Tooltip and accessible name of the status bar badge (a clockwise circular arrow) shown while a changed setting waits for a restart; clicking it offers Restart Now. {names} lists the settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many.",
  },
  "settings.restart.title": {
    text: "Restart Kinetic?",
    slot: "confirm",
    note: "Title of the question shown when the Settings window closes with a changed setting that applies after a restart (or the status bar's restart badge is clicked).",
  },
  "settings.restart.body": {
    text: "{count, plural, one {{names} applies after a restart. Kinetic saves {project}, then closes and opens it again. Undo history is cleared.} other {{names} apply after a restart. Kinetic saves {project}, then closes and opens it again. Undo history is cleared.}}",
    slot: "description",
    note: "The restart question's text while a project is open: which settings wait, then what restarting does. {names} lists the changed settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many; {project} is the open project's folder name. The history of Undo is not kept across a restart.",
  },
  "settings.restart.bodyNone": {
    text: "{count, plural, one {{names} applies after a restart. Kinetic saves your settings, then closes and opens again.} other {{names} apply after a restart. Kinetic saves your settings, then closes and opens again.}}",
    slot: "description",
    note: "The restart question's text when no project is open: which settings wait, then what restarting does. {names} lists the changed settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many.",
  },
  "settings.restart.now": {
    text: "Restart Now",
    slot: "button",
    note: "Restart prompt's main button: saves everything, closes Kinetic and starts it again.",
  },
  "settings.restart.saving": {
    text: "Saving…",
    slot: "button",
    note: "The restart prompt's main button while Restart Now saves everything before closing Kinetic; it can't be pressed then.",
  },
  "settings.restart.later": {
    text: "Later",
    slot: "button",
    note: "Restart prompt button: closes the prompt; the changes wait for the next start, and the status bar shows a restart badge until then.",
  },
  "settings.restart.afterwards": {
    text: "Restart Kinetic Afterwards",
    slot: "label",
    note: "Checkbox, unticked, in the Import Settings and Reset All questions when the change includes a setting that applies after a restart (Language): ticked, the change is made, then Kinetic saves everything, closes and starts again. Unticked, the change waits for the next start.",
  },
  "settings.import.busy": {
    text: "Importing…",
    slot: "button",
    note: "The Import button of the 'Import settings?' question while the settings are written; it can't be pressed then.",
  },
  "settings.resetAll.busy": {
    text: "Resetting…",
    slot: "button",
    note: "The Reset All button of the 'Reset all settings?' question while the settings are reset; it can't be pressed then.",
  },
  "settings.undo.notUndone": {
    text: "{count, plural, one {{names} not undone: it was changed after your change here} other {{names} not undone: they were changed after your change here}}",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Z (or Undo) leaves settings alone because they were changed after the change made in Settings: their newer value is kept. {names} lists the settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many. The last resort, when the app can't tell who changed them (a change it has no record of any more); \"here\" is the Settings window.",
  },
  "settings.undo.notUndone.main": {
    text: "{count, plural, one {{names} not undone: you changed it in the main window} other {{names} not undone: you changed them in the main window}}",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Z (or Undo) leaves settings alone because they were changed after the change made in Settings: their newer value is kept. {names} lists the settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many. You changed them in the main window.",
  },
  "settings.undo.notUndone.undid": {
    text: "{count, plural, one {{names} not undone: you undid it in the main window} other {{names} not undone: you undid them in the main window}}",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Z (or Undo) leaves settings alone because they were changed after the change made in Settings: their newer value is kept. {names} lists the settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many. You undid the change in the main window (its Ctrl+Z or the History).",
  },
  "settings.undo.notUndone.agent": {
    text: "{count, plural, one {{names} not undone: {agent} changed it after} other {{names} not undone: {agent} changed them after}}",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Z (or Undo) leaves settings alone because they were changed after the change made in Settings: their newer value is kept. {names} lists the settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many. An agent changed them after; {agent} is its name as the History shows it (Claude).",
  },
  "settings.undo.notUndone.extension": {
    text: "{count, plural, one {{names} not undone: extension “{extension}” changed it after} other {{names} not undone: extension “{extension}” changed them after}}",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Z (or Undo) leaves settings alone because they were changed after the change made in Settings: their newer value is kept. {names} lists the settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many. An extension changed them; {extension} is its id.",
  },
  "settings.undo.notUndone.import": {
    text: "{count, plural, one {{names} not undone: an import in the main window changed it} other {{names} not undone: an import in the main window changed them}}",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Z (or Undo) leaves settings alone because they were changed after the change made in Settings: their newer value is kept. {names} lists the settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many. An import of settings run from the main window (Import Settings…) changed them. Owner's wording.",
  },
  "settings.undo.notUndone.importUndo": {
    text: "{count, plural, one {{names} not undone: you undid an import in the main window} other {{names} not undone: you undid an import in the main window}}",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Z (or Undo) leaves settings alone because they were changed after the change made in Settings: their newer value is kept. {names} lists the settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many. The Undo of a settings import, run from the main window (the import's message), put them back to how they were before it.",
  },
  "settings.undo.notUndone.file": {
    text: "{count, plural, one {{names} not undone: another program changed {file}} other {{names} not undone: another program changed {file}}}",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Z (or Undo) leaves settings alone because they were changed after the change made in Settings: their newer value is kept. {names} lists the settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many. Another program (an editor, a sync tool) changed Kinetic's settings file; {file} is its file name, shown as is (settings.json, machine.json). Owner's wording.",
  },
  "settings.undo.notUndone.then": {
    text: "{all}; {next}",
    slot: "toast",
    note: "Joins two of the footer's 'not undone' (or, after Ctrl+Shift+Z, 'not redone') parts when the key left settings that different people or programs changed: {all} is the part (or parts) so far, {next} the next one, each naming its settings and who changed them (Language not undone: you changed it in the main window; Runs Kept not undone: Claude changed it after). The footer is one line with no final period: keep the semicolon and space between them, or the language's own mark that joins two clauses in one line.",
  },
  "settings.undo.notUndone.outside": {
    text: "{count, plural, one {{names} not undone: another program saved project.json} other {{names} not undone: another program saved project.json}}",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Z (or Undo) leaves settings alone because they were changed after the change made in Settings: their newer value is kept. {names} lists the settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many. Another program saved project.json with them changed.",
  },
  "settings.undo.notUndone.laterMain": {
    text: "{names} not undone: you then changed {values} in the main window",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Z (or Undo) leaves a Video setting changed in Settings as it is: undoing it would also take back a later change of yours (a frame rate's undo reaches every timing value, such as Length or a clip's timing), so nothing is undone by that key press and the change stays on Settings' list until that later change is undone. {names} lists the settings' names (Frame Rate). {values} names what the later change changed, joined as a list (Length and Timing of “Title”). You made that change in the main window.",
  },
  "settings.undo.notUndone.laterSettings": {
    text: "{names} not undone: you then changed {values} in Settings",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Z (or Undo) leaves a Video setting changed in Settings as it is: undoing it would also take back a later change of yours (a frame rate's undo reaches every timing value, such as Length or a clip's timing), so nothing is undone by that key press and the change stays on Settings' list until that later change is undone. {names} lists the settings' names (Frame Rate). {values} names what the later change changed, joined as a list (Length and Timing of “Title”). You made that change in the Settings window itself (\"Settings\" is the window's name).",
  },
  "settings.undo.notUndone.laterExtension": {
    text: "{names} not undone: extension “{extension}” then set {values}",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Z (or Undo) leaves a Video setting changed in Settings as it is: undoing it would also take back a later change of yours (a frame rate's undo reaches every timing value, such as Length or a clip's timing), so nothing is undone by that key press and the change stays on Settings' list until that later change is undone. {names} lists the settings' names (Frame Rate). {values} names what the later change changed, joined as a list (Length and Timing of “Title”). An extension action you started made that change; {extension} is the extension's id.",
  },
  "settings.redo.notRedone": {
    text: "{count, plural, one {{names} not redone: it was changed after your undo here} other {{names} not redone: they were changed after your undo here}}",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Shift+Z (Redo) leaves settings alone because they were changed after the change made in Settings was undone there: their newer value is kept. {names} lists the settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many. The last resort, when the app can't tell who changed them; \"here\" is the Settings window.",
  },
  "settings.redo.notRedone.main": {
    text: "{count, plural, one {{names} not redone: you changed it in the main window} other {{names} not redone: you changed them in the main window}}",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Shift+Z (Redo) leaves settings alone because they were changed after the change made in Settings was undone there: their newer value is kept. {names} lists the settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many. You changed them in the main window.",
  },
  "settings.redo.notRedone.undid": {
    text: "{count, plural, one {{names} not redone: you undid it in the main window} other {{names} not redone: you undid them in the main window}}",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Shift+Z (Redo) leaves settings alone because they were changed after the change made in Settings was undone there: their newer value is kept. {names} lists the settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many. You undid a change to them in the main window (its Ctrl+Z or the History).",
  },
  "settings.redo.notRedone.agent": {
    text: "{count, plural, one {{names} not redone: {agent} changed it after} other {{names} not redone: {agent} changed them after}}",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Shift+Z (Redo) leaves settings alone because they were changed after the change made in Settings was undone there: their newer value is kept. {names} lists the settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many. An agent changed them after; {agent} is its name as the History shows it (Claude).",
  },
  "settings.redo.notRedone.extension": {
    text: "{count, plural, one {{names} not redone: extension “{extension}” changed it after} other {{names} not redone: extension “{extension}” changed them after}}",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Shift+Z (Redo) leaves settings alone because they were changed after the change made in Settings was undone there: their newer value is kept. {names} lists the settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many. An extension changed them; {extension} is its id.",
  },
  "settings.redo.notRedone.import": {
    text: "{count, plural, one {{names} not redone: an import in the main window changed it} other {{names} not redone: an import in the main window changed them}}",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Shift+Z (Redo) leaves settings alone because they were changed after the change made in Settings was undone there: their newer value is kept. {names} lists the settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many. An import of settings run from the main window (Import Settings…) changed them.",
  },
  "settings.redo.notRedone.importUndo": {
    text: "{count, plural, one {{names} not redone: you undid an import in the main window} other {{names} not redone: you undid an import in the main window}}",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Shift+Z (Redo) leaves settings alone because they were changed after the change made in Settings was undone there: their newer value is kept. {names} lists the settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many. The Undo of a settings import, run from the main window, put them back to how they were before it.",
  },
  "settings.redo.notRedone.file": {
    text: "{count, plural, one {{names} not redone: another program changed {file}} other {{names} not redone: another program changed {file}}}",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Shift+Z (Redo) leaves settings alone because they were changed after the change made in Settings was undone there: their newer value is kept. {names} lists the settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many. Another program (an editor, a sync tool) changed Kinetic's settings file; {file} is its file name, shown as is (settings.json, machine.json).",
  },
  "settings.redo.notRedone.outside": {
    text: "{count, plural, one {{names} not redone: another program saved project.json} other {{names} not redone: another program saved project.json}}",
    slot: "toast",
    note: "Said in the Settings window's footer when Ctrl+Shift+Z (Redo) leaves settings alone because they were changed after the change made in Settings was undone there: their newer value is kept. {names} lists the settings' names, joined as the language joins a list (Language and Runs Kept); {count} is how many. Another program saved project.json with them changed.",
  },
  "settings.restart.failed": {
    text: "Couldn't finish saving, so Kinetic didn't restart",
    slot: "toast",
    note: "Warning toast when Restart Now couldn't write the settings or the project first, or the disk was too slow to finish in time: nothing was restarted.",
  },
  "settings.row.machine": {
    text: "Saved on this computer only, not in exported settings",
    slot: "status",
    note: "Tooltip of the badge (a computer screen) on a setting kept per computer, such as the editor command; Export Settings… leaves it out.",
  },
  "settings.row.history": {
    text: "Saved in this project; Ctrl+Z undoes changes to it",
    slot: "status",
    note: "Tooltip of the badge (a curled arrow) on every project setting: it is saved in the project, and a change to it is in the project's undo history.",
  },
  "settings.row.extension": {
    text: "Added by the extension “{extension}”",
    slot: "status",
    note: "Tooltip of the badge (a puzzle piece) on a setting that an extension added. {extension} is the extension's id, shown as is.",
  },
  "settings.row.invalid": {
    text: "Kinetic can't use what you typed.",
    slot: "errorWhat",
    note: "Error line under a setting's text field when the typed value can't be used (and no more precise message exists). It is not saved.",
  },
  "settings.value.on": {
    text: "On",
    slot: "label",
    note: "How an on/off setting's default is named in 'Reset to Default (On)'.",
  },
  "settings.value.off": {
    text: "Off",
    slot: "label",
    note: "How an on/off setting's default is named in 'Reset to Default (Off)'.",
  },
  "settings.value.empty": {
    text: "Empty",
    slot: "label",
    note: "How an empty text setting's default is named in 'Reset to Default (Empty)'.",
  },
  "settings.value.mb": {
    text: "{value, number} MB",
    slot: "label",
    note: "A size in megabytes, shown with a setting's slider and in its default ('Reset to Default (2 MB)'). {value} is the number.",
  },
  "settings.unit.mb": {
    text: "MB",
    slot: "label",
    note: "Unit after a number field that holds a size in megabytes (Run Size Limit).",
  },
  "settings.reset.done": {
    text: "{setting} reset",
    slot: "toast",
    note: "Settings window, at the left of its footer, after a reset button or Reset {section} put things back to their defaults; an Undo button follows. {setting} is the setting's or section's name (Interface Size, Appearance).",
  },
  "settings.resetAll.done": {
    text: "Settings reset",
    slot: "toast",
    note: "Settings window, at the left of its footer, after Reset All put every setting of the shown tab back to its default; an Undo button follows.",
  },
  "settings.reset.undo": {
    text: "Undo",
    slot: "button",
    note: "Button after the 'reset' words at the left of the Settings window's footer: puts back the values from before the reset.",
  },
  "settings.save.failed.what": {
    text: "Couldn't save {setting}.",
    slot: "errorWhat",
    note: "Error toast, first sentence, when a setting couldn't be written to Kinetic's settings file (a full disk, say). {setting} is the setting's name (Interface Size). The setting shows its old value again.",
  },
  "settings.editing.editorCommand.placeholder": {
    text: "Automatic (Kate or VS Code)",
    slot: "placeholder",
    note: "Shown in the empty Editor Command field: with no command, Kinetic looks for Kate, then VS Code. Kate and VS Code are product names.",
  },
  "settings.editing.editorCommand.presets": {
    text: "Editor Presets",
    slot: "aria",
    note: "Accessible name of the chevron button at the end of the Editor Command field; it opens a list of known editors (Kate, VS Code) that fill in the command.",
  },
  "settings.editing.editorCommand.preset.kate": {
    text: "Kate",
    slot: "menu",
    note: "Item of the editor list under Editor Command: fills in the command for the Kate editor. A product name: keep it as is.",
  },
  "settings.editing.editorCommand.preset.vscode": {
    text: "VS Code",
    slot: "menu",
    note: "Item of the editor list under Editor Command: fills in the command for Visual Studio Code. A product name: keep it as is.",
  },
} as const satisfies Record<string, StringEntry>;
