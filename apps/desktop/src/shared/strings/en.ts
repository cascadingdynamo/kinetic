import type { StringEntry } from "./types.js";

/**
 * Every English UI string: the only English source. Keys are flat and dotted; an extension's keys
 * start with its owner id. Rules: docs/guide/copy.md; format and how to add a key: docs/guide/strings.md.
 */
export const en = {
  // Settings sections
  "settings.section.appearance": {
    text: "Appearance",
    slot: "title",
    note: "Settings dialog, App tab: section with the interface size and language.",
  },
  "settings.section.editing": {
    text: "Editing",
    slot: "title",
    note: "Settings dialog, App tab: section with the editor command.",
  },
  "settings.section.layout": {
    text: "Layout",
    slot: "title",
    note: "Settings dialog, App tab: section with the saved layout presets.",
  },
  "settings.section.preview": {
    text: "Preview",
    slot: "title",
    note: "Settings dialog, App tab: section with what the Preview panel's safe-zone overlay shows.",
  },
  "settings.section.output": {
    text: "Output",
    slot: "title",
    note: "Settings dialog, App tab: section with how many log runs are kept and what a crash report includes.",
  },
  "settings.section.video": {
    text: "Video",
    slot: "title",
    note: "Settings dialog, Project tab: section with the project's video settings (size, fps, length).",
  },
  // Core settings
  "settings.appearance.uiScale.title": {
    text: "Interface Size",
    slot: "label",
    note: "Settings row label: a slider that scales the whole interface, shown in percent.",
  },
  "settings.appearance.language.title": {
    text: "Language",
    slot: "label",
    note: "Settings row label: the language of the interface; applies after a restart.",
  },
  "settings.editing.editorCommand.title": {
    text: "Editor Command",
    slot: "label",
    note: "Settings row label: the command line that opens a component file in the user's code editor.",
  },
  "settings.editing.editorCommand.description": {
    text: "Kinetic fills in '{file}' and '{line}'.",
    slot: "description",
    note: "Hint under Editor Command. {file} and {line} are shown literally: they are the tokens the user types into the command, not placeholders.",
  },
  "settings.editing.editorCommand.fileMissing": {
    text: "Add '{file}' where the file name goes.",
    slot: "errorFix",
    note: "Error line under Editor Command when the command has no {file} token. '{file}' is shown literally: the token the user types, not a placeholder.",
  },
  "settings.layout.presets.title": {
    text: "Layout Presets",
    slot: "label",
    note: "Name of the setting that holds the user's saved layout presets; listed in exported settings and the settings doc, managed from the Layout menu.",
  },
  "settings.layout.presets.saveFailed": {
    text: "Couldn't save Layout Presets",
    slot: "toast",
    note: "Warning toast when the saved layout presets couldn't be written (a full disk, say). Layout Presets is the setting's name.",
  },
  // Notices main sends at start or while the app runs (shared/notices.ts): one toast each
  "settings.notice.reset": {
    text: "Settings were damaged and reset to defaults; a copy was kept",
    slot: "toast",
    note: "Warning toast at start: a settings or app state file (window, recent projects) wasn't valid; a copy was kept and defaults are in use.",
  },
  "settings.notice.unreadable": {
    text: "Settings couldn't be read; using defaults until restart",
    slot: "toast",
    note: "Warning toast at start: a settings file couldn't be opened at all (no permission, say), so defaults are used and nothing is written this session. The cause goes to the diagnostics log.",
  },
  "settings.notice.notUpdated": {
    text: "Settings couldn't be updated; changes revert on restart",
    slot: "toast",
    note: "Warning toast at start: settings from an older version couldn't be moved to the new files (a full disk, say); this session keeps changes in memory only. The cause goes to the diagnostics log.",
  },
  "settings.notice.badValues": {
    text: "Some settings had unusable values and use their defaults",
    slot: "toast",
    note: "Warning toast at start: one or more stored settings were invalid; each uses its default and the stored value is kept.",
  },
  "settings.notice.saveFailed": {
    text: "Couldn't save settings; recent changes revert on restart",
    slot: "toast",
    note: "Warning toast, shown once a session, when a settings or app state file couldn't be written (a full disk, say).",
  },
  "settings.notice.languageUnavailable": {
    text: "Language “{language}” isn't available; using English",
    slot: "toast",
    note: "Warning toast at start: the chosen interface language has no usable file in this build (removed or damaged), so the interface is in English. {language} is that language's name in itself (Deutsch, polski), or its code. The setting keeps the choice.",
  },
  "app.notice.restarted": {
    text: "The window stopped responding and was restarted",
    slot: "toast",
    note: "Warning toast after the app's window crashed and was reloaded; the open project comes back.",
  },
  "settings.output.runsKept.title": {
    text: "Runs Kept",
    slot: "label",
    note: "Settings row label: how many past app runs keep their Output log file.",
  },
  "settings.output.runSizeMb.title": {
    text: "Run Size Limit",
    slot: "label",
    note: "Settings row label: the largest size, in MB, of one run's Output log file.",
  },
  "settings.output.reportIncludeOutput.title": {
    text: "Include Output",
    slot: "label",
    note: "Checkbox label in the crash report viewer and Settings: add the Output log to a copied report.",
  },
  "settings.output.reportIncludeSystem.title": {
    text: "Include System Info",
    slot: "label",
    note: "Checkbox label in the crash report viewer and Settings: add the OS and graphics summary to a copied report.",
  },
  "settings.preview.safeZones.showOptional.title": {
    text: "Show Optional Areas",
    slot: "label",
    note: "Settings row label (a switch), the same words as the item in the Preview's Safe Zones menu: also hatch the areas an app covers only sometimes.",
  },
  "settings.preview.safeZones.showOptional.description": {
    text: "Safe zones hatch the areas an app covers only sometimes.",
    slot: "description",
    note: "Tooltip of the Show Optional Areas row in Settings: what the switch adds to the Preview's safe-zone overlay.",
  },
  "settings.preview.safeZones.lastSet.title": {
    text: "Chosen Safe Zones",
    slot: "label",
    note: "Name of the setting that remembers, per project on this computer, which safe-zone set the Preview shows; listed in the settings doc, changed only from the Preview's Safe Zones menu.",
  },
  // The Settings dialog (shell/SettingsDialog.tsx, settings/SettingRow.tsx, settings/controls.tsx)
  "settings.dialog.title": {
    text: "Settings",
    slot: "title",
    note: "Title of the Settings dialog (Ctrl+,).",
  },
  "settings.dialog.done": {
    text: "Done",
    slot: "button",
    note: "Button at the bottom of the Settings dialog: closes it. Changes apply at once, so there is nothing to save.",
  },
  "settings.dialog.tabs": {
    text: "Settings For",
    slot: "aria",
    note: "Accessible name of the App | Project switch at the top of the Settings dialog: whose settings are shown.",
  },
  "settings.dialog.tab.app": {
    text: "App",
    slot: "label",
    note: "Segment of the Settings dialog's switch: settings of the app on this computer (interface size, language...).",
  },
  "settings.dialog.tab.project": {
    text: "Project",
    slot: "label",
    note: "Segment of the Settings dialog's switch: settings of the open project (video size, frame rate...).",
  },
  "settings.dialog.tab.noProject": {
    text: "Open a project to change its settings.",
    slot: "tooltip",
    note: "Tooltip of the Project segment of the Settings dialog while no project is open (the segment is greyed out).",
  },
  "settings.dialog.sections": {
    text: "Sections",
    slot: "aria",
    note: "Accessible name of the list of sections on the left of the Settings dialog (Appearance, Editing, Output...).",
  },
  "settings.dialog.more": {
    text: "More",
    slot: "aria",
    note: "Accessible name of the ⋯ button at the top right of the Settings dialog; it opens a menu with Reset All, Export Settings… and Import Settings….",
  },
  "settings.dialog.resetAll": {
    text: "Reset All",
    slot: "menu",
    note: "Item of the Settings dialog's ⋯ menu: puts every setting of the shown tab (App or Project) back to its default. The dialog's footer then offers Undo.",
  },
  "settings.dialog.resetSection": {
    text: "Reset {section}",
    slot: "menu",
    note: "Item of the Settings dialog's ⋯ menu, above Reset All: puts every setting of the shown section back to its default. {section} is the section's name (Appearance). The dialog's footer then offers Undo.",
  },
  "settings.dialog.resetSection.none": {
    text: "Every setting in {section} is at its default.",
    slot: "tooltip",
    note: "Tooltip of the greyed-out Reset {section} item: nothing in the shown section differs from its default. {section} is the section's name (Appearance).",
  },
  "settings.dialog.resetAll.none": {
    text: "Every setting here is at its default.",
    slot: "tooltip",
    note: "Tooltip of the greyed-out Reset All item: nothing on the shown tab differs from its default.",
  },
  "settings.dialog.section.changed": {
    text: "{count, plural, one {# changed setting} other {# changed settings}}",
    slot: "status",
    note: "Tooltip and accessible description of the badge (a dot and a number) beside a section name in the Settings dialog. {count} is how many of the section's settings differ from their defaults (1 or more).",
  },
  "settings.search.label": {
    text: "Search Settings",
    slot: "aria",
    note: "Accessible name of the search field at the top left of the Settings dialog (Ctrl+F focuses it).",
  },
  "settings.search.placeholder": {
    text: "Search settings",
    slot: "placeholder",
    note: "Placeholder of the Settings dialog's search field. It finds settings by their names and words; @changed, @restart and @ext:<name> filter them (not translated).",
  },
  "settings.search.clear": {
    text: "Clear Search",
    slot: "aria",
    note: "Accessible name of the X inside the Settings dialog's search field: empties it, so the sections show again.",
  },
  "settings.search.results": {
    text: "Search Results",
    slot: "aria",
    note: "Accessible name of the Settings dialog's pane while it shows what the search field found, grouped by section.",
  },
  "settings.search.matches": {
    text: "{count, plural, one {# match} other {# matches}}",
    slot: "status",
    note: "Tooltip and accessible description of the badge (a magnifier and a number) beside a section name while the Settings dialog searches. {count} is how many of the section's settings the search found (1 or more).",
  },
  "settings.search.found": {
    text: "{count, plural, =0 {No matching settings} one {# setting found} other {# settings found}}",
    slot: "status",
    note: "Said to a screen reader after each change of the Settings dialog's search: how many settings it found on the shown tab. {count} is 0 or more.",
  },
  "settings.search.none": {
    text: "No matching settings",
    slot: "emptyTitle",
    note: "Shown in the Settings dialog's pane when the search finds nothing on the shown tab.",
  },
  "settings.dialog.section.locked": {
    text: "Set in project.json",
    slot: "status",
    note: "Tooltip and accessible description of the lock badge beside the Video section: its values are shown but can only be changed in the project's file project.json for now. project.json is a file name: don't translate it.",
  },
  "settings.row.changed": {
    text: "Changed; the default is {value}",
    slot: "tooltip",
    note: "Tooltip of the dot before a setting's name when its value differs from the default. {value} is the default as shown: 100%, On, English...",
  },
  "settings.row.reset": {
    text: "Reset to {value}",
    slot: "button",
    note: "Tooltip and accessible name of the round-arrow button at the end of a changed setting's row. {value} is the default it goes back to: 100%, On, English...",
  },
  "settings.row.restart": {
    text: "Applies after Kinetic restarts",
    slot: "status",
    note: "Tooltip of the badge (a power symbol) on a setting that takes effect the next time the app starts (Language).",
  },
  "settings.row.machine": {
    text: "Saved on this computer only, not in exported settings",
    slot: "status",
    note: "Tooltip of the badge (a computer screen) on a setting kept per computer, such as the editor command; Export Settings… leaves it out.",
  },
  "settings.row.history": {
    text: "Changed in this project; Ctrl+Z undoes it",
    slot: "status",
    note: "Tooltip of the badge (a curled arrow) on a changed project setting: the change is in the project's undo history.",
  },
  "settings.row.extension": {
    text: "Added by the extension “{extension}”",
    slot: "status",
    note: "Tooltip of the badge (a puzzle piece) on a setting that an extension added. {extension} is the extension's id, shown as is.",
  },
  "settings.row.invalid": {
    text: "Not a value this setting can use.",
    slot: "errorWhat",
    note: "Error line under a setting's text field when the typed value can't be used (and no more precise message exists). It is not saved.",
  },
  "settings.value.on": {
    text: "On",
    slot: "label",
    note: "How an on/off setting's default is named in 'Changed; the default is On' and 'Reset to On'.",
  },
  "settings.value.off": {
    text: "Off",
    slot: "label",
    note: "How an on/off setting's default is named in 'Changed; the default is Off' and 'Reset to Off'.",
  },
  "settings.value.empty": {
    text: "Empty",
    slot: "label",
    note: "How an empty text setting's default is named in 'Changed; the default is Empty' and 'Reset to Empty'.",
  },
  "settings.value.mb": {
    text: "{value, number} MB",
    slot: "label",
    note: "A size in megabytes, shown with a setting's slider and in its default ('Reset to 2 MB'). {value} is the number.",
  },
  "settings.unit.mb": {
    text: "MB",
    slot: "label",
    note: "Unit after a number field that holds a size in megabytes (Run Size Limit).",
  },
  "settings.reset.done": {
    text: "{setting} reset",
    slot: "notice",
    note: "Settings dialog, at the left of its footer, after a reset button or Reset {section} put things back to their defaults; an Undo button follows. {setting} is the setting's or section's name (Interface Size, Appearance).",
  },
  "settings.resetAll.done": {
    text: "Settings reset",
    slot: "notice",
    note: "Settings dialog, at the left of its footer, after Reset All put every setting of the shown tab back to its default; an Undo button follows.",
  },
  "settings.reset.undo": {
    text: "Undo",
    slot: "button",
    note: "Button after the 'reset' words at the left of the Settings dialog's footer: puts back the values from before the reset.",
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
  "settings.video.size.title": {
    text: "Size",
    slot: "label",
    note: "Settings dialog, Project tab, Video section: row label of the video's width and height.",
  },
  "settings.video.fps.title": {
    text: "Frame Rate",
    slot: "label",
    note: "Settings dialog, Project tab, Video section: row label of the video's frames per second.",
  },
  "settings.video.duration.title": {
    text: "Duration",
    slot: "label",
    note: "Settings dialog, Project tab, Video section: row label of the video's length.",
  },
  "settings.video.background.title": {
    text: "Background",
    slot: "label",
    note: "Settings dialog, Project tab, Video section: row label of the video's background colour.",
  },
  "settings.video.size.value": {
    text: "{width} × {height}",
    slot: "status",
    note: "The video's size, read-only in the Video section: {width} and {height} in pixels (1080 × 1920).",
  },
  "settings.video.fps.value": {
    text: "{fps, number} fps",
    slot: "status",
    note: "The video's frame rate, read-only in the Video section: {fps} frames per second.",
  },
  "settings.video.duration.value": {
    text: "{frames, plural, one {# frame} other {# frames}} ({time})",
    slot: "status",
    note: "The video's length, read-only in the Video section: {frames} is the number of frames, {time} the same as a time (0:10.00, minutes:seconds.frames).",
  },
  // Preview: the frame number in the transport (#29)
  "preview.frame.value": {
    text: "Frame {frame}",
    slot: "aria",
    note: "Accessible name of the frame number under the Preview, a button that opens an editor. {frame} is the current frame number, as shown.",
  },
  "preview.frame.edit": {
    text: "Go to Frame",
    slot: "aria",
    note: "Accessible name of the field that replaces the frame number while the user types a frame to go to.",
  },
  "preview.frame.hint": {
    text: "Double-click to edit",
    slot: "tooltip",
    note: "Tooltip on the frame number under the Preview. The app adds the shortcut after it in brackets: (G).",
  },
  "preview.frame.invalid.what": {
    text: "Not a frame or time.",
    slot: "errorWhat",
    note: "Shown above the frame field when Enter is pressed on text that is neither a frame number nor a time.",
  },
  "preview.frame.invalid.fix": {
    text: "Type {first}–{last}, or a time like 0:02.10.",
    slot: "errorFix",
    note: "Follows the error above. {first} and {last} are the project's first and last frame numbers; 0:02.10 is an example time (minutes:seconds.frames) and stays as is.",
  },
  // Dock tabs and a narrow strip's hidden-tab list (layout/DockTabContent.tsx, layout/TabMore.tsx)
  "layout.tab.close": {
    text: "Close {title}",
    slot: "aria",
    note: "Accessible name of a dock tab's X button, and of the X on a row of the hidden-tab list. {title} is the panel's title (Preview, Timeline...).",
  },
  "layout.more.count": {
    text: "{count, plural, one {# more tab} other {# more tabs}}",
    slot: "tooltip",
    note: "Tooltip and accessible name of the button at the end of a narrow tab strip that opens the list of tabs with no room; its face is a chevron and the count. {count} is how many tabs are hidden (1 or more).",
  },
  "layout.more.list": {
    text: "More Tabs",
    slot: "aria",
    note: "Accessible name of the list that the hidden-tab button opens: one row per tab the strip has no room for.",
  },
  // An error shown as a toast: what failed, then what to do (copy.md, Error)
  "app.error.toast": {
    text: "{what} {fix}",
    slot: "toast",
    note: "An error toast: {what} is one sentence saying what failed, {fix} one sentence saying what to do; both come from this file already translated. Keep the order unless your language needs another.",
  },
  // Saving a change to the open project's project.json (shared/project-write.ts)
  "project.write.save.what": {
    text: "Couldn't save the change to project.json.",
    slot: "errorWhat",
    note: "Error toast, first sentence: a project setting (or its Undo or Redo) couldn't be written to the project's file project.json. The next sentence says why and what to do.",
  },
  "project.write.hasErrors.fix": {
    text: "Fix its errors, then try again.",
    slot: "errorFix",
    note: "Follows 'Couldn't save the change to project.json.': the file has errors (listed in Live Checks), so Kinetic doesn't write it.",
  },
  "project.write.readOnly.fix": {
    text: "It's read-only. Make it writable, then try again.",
    slot: "errorFix",
    note: "Follows 'Couldn't save the change to project.json.': the file is marked read-only.",
  },
  "project.write.failed.fix": {
    text: "Check that its folder can be written to and the disk has space.",
    slot: "errorFix",
    note: "Follows 'Couldn't save the change to project.json.': the write failed (no permission for the folder, a full disk). The exact cause goes to the diagnostics log.",
  },
  "project.write.prefsNotObject.fix": {
    text: "Make “prefs” in it an object, such as '{}'.",
    slot: "errorFix",
    note: "Follows 'Couldn't save the change to project.json.': the file's \"prefs\" member isn't an object. “prefs” is the name in the file and '{}' the empty object, both shown as is: don't translate them.",
  },
  "project.write.refused.fix": {
    text: "Details are in Output.",
    slot: "errorFix",
    note: "Follows 'Couldn't save the change to project.json.': Kinetic refused the change for a reason written to the Output panel (in English).",
  },
  "project.write.unreadable.what": {
    text: "Couldn't read project.json.",
    slot: "errorWhat",
    note: "Error toast, first sentence: saving a project setting needs the file read first, and it couldn't be (missing, no permission, not text).",
  },
  "project.write.unreadable.fix": {
    text: "Check that it exists and is UTF-8 text, then try again.",
    slot: "errorFix",
    note: "Follows 'Couldn't read project.json.'.",
  },
  "project.write.changedOutside.what": {
    text: "Another program kept changing project.json.",
    slot: "errorWhat",
    note: "Error toast, first sentence: another program (an editor, a sync tool) kept rewriting project.json, so Kinetic didn't write over it and the change wasn't saved. project.json is a file name: keep it as is, lower case.",
  },
  "project.write.changedOutside.fix": {
    text: "Wait for the other program to finish, then try again.",
    slot: "errorFix",
    note: "Follows 'Another program kept changing project.json.'.",
  },
  "project.write.undoImpossible.what": {
    text: "Couldn't change “{id}”: undo can't put its current value back.",
    slot: "errorWhat",
    note: "Error toast, first sentence: the change was refused because Kinetic couldn't write the setting's current, hand-written value back on Undo (a number too large, say). {id} is the setting's id as written in project.json, such as acme.export.preset.",
  },
  "project.write.undoImpossible.fix": {
    text: "Fix its value in project.json, then try again.",
    slot: "errorFix",
    note: "Follows 'Couldn't change “{id}”: …': the user edits that setting in the file by hand.",
  },
  "project.write.noProject.what": {
    text: "Couldn't save the change.",
    slot: "errorWhat",
    note: "Error toast, first sentence: a project setting changed after its project was closed.",
  },
  "project.write.noProject.fix": {
    text: "Open the project, then try again.",
    slot: "errorFix",
    note: "Follows 'Couldn't save the change.'.",
  },
  // The open project's local settings, .kinetic/prefs.json (main/project-local.ts)
  "project.local.notice.damaged": {
    text: "This project's local settings file is damaged; using defaults",
    slot: "toast",
    note: "Warning toast when a project opens: its .kinetic/prefs.json (settings kept only on this computer, such as the last safe-zone set) isn't valid. Kinetic leaves the file as it is and uses defaults until it is fixed.",
  },
  "project.local.notice.unreadable": {
    text: "This project's local settings couldn't be read; using defaults",
    slot: "toast",
    note: "Warning toast when a project opens: its .kinetic/prefs.json couldn't be opened (no permission, say). Defaults are in use and the file isn't written.",
  },
  "project.local.save.what": {
    text: "Couldn't save this project's local setting.",
    slot: "errorWhat",
    note: "Error, first sentence: a setting kept only on this computer for this project (in .kinetic/prefs.json) wasn't saved. The next sentence says what to do.",
  },
  "project.local.unreadable.fix": {
    text: "Fix or delete .kinetic/prefs.json, then try again.",
    slot: "errorFix",
    note: "Follows 'Couldn't save this project's local setting.': the file is damaged or can't be read, so Kinetic doesn't write over it. .kinetic/prefs.json is a path: keep it as is.",
  },
  "project.local.notFolder.fix": {
    text: "Make .kinetic a plain folder with no links in it, then try again.",
    slot: "errorFix",
    note: "Follows 'Couldn't save this project's local setting.': .kinetic (or the prefs.json in it) is a link, or .kinetic is a file; Kinetic doesn't write through links. .kinetic is a folder name: keep it as is.",
  },
  "project.local.failed.fix": {
    text: "Check that .kinetic can be written to and the disk has space.",
    slot: "errorFix",
    note: "Follows 'Couldn't save this project's local setting.': the write failed (no permission, a full disk). The cause goes to the diagnostics log.",
  },
  // The Edit menu (plan Task 10)
  "command.app.undo": {
    text: "Undo",
    slot: "menu",
    note: "Edit menu item and command (Ctrl+Z): takes back the last change to the project.",
  },
  "command.app.redo": {
    text: "Redo",
    slot: "menu",
    note: "Edit menu item and command (Ctrl+Shift+Z): makes the change Undo took back again.",
  },
  // Settings import and export (plan Task 11; main/settings-transfer.ts, ui/settings/transfer.ts)
  "command.app.settings.export": {
    text: "Export Settings…",
    slot: "menu",
    note: "File menu item and command: saves the user's own settings (interface size, language, layout presets…) to a file chosen next, to move them to another computer or keep as a backup. Settings tied to this computer are left out.",
  },
  "command.app.settings.import": {
    text: "Import Settings…",
    slot: "menu",
    note: "File menu item and command: reads a file made by Export Settings and sets the settings in it; a file is chosen next.",
  },
  "settings.export.done": {
    text: "Settings exported",
    slot: "toast",
    note: "Toast after the settings file was written.",
  },
  "settings.export.failed.what": {
    text: "Couldn't export settings.",
    slot: "errorWhat",
    note: "Error toast, first sentence: the settings file couldn't be written where the user chose. The next sentence says what to do.",
  },
  "settings.export.failed.fix": {
    text: "Choose a folder you can write to, then try again.",
    slot: "errorFix",
    note: "Follows 'Couldn't export settings.': the folder can't be written to, or the disk is full.",
  },
  "settings.import.done": {
    text: "Settings imported",
    slot: "toast",
    note: "Toast after every setting in the chosen file was imported. It has an Undo button that puts the settings back as they were.",
  },
  "settings.import.partial": {
    text: "Some settings imported; Output lists the skipped ones",
    slot: "toast",
    note: "Toast after an import where some settings in the file were not used (set on each computer, or a value this version can't use); each skipped one and why is a line in the Output panel. It has an Undo button.",
  },
  "settings.import.none": {
    text: "No settings imported; the reasons are in Output",
    slot: "toast",
    note: "Warning toast: the chosen file held no setting that could be imported; the Output panel says why for each.",
  },
  "settings.import.undo": {
    text: "Undo",
    slot: "button",
    note: "Button on the 'Settings imported' toast: puts every setting the import changed back as it was.",
  },
  "settings.import.undonePartly": {
    text: "Import undone, except settings you changed since",
    slot: "toast",
    note: "Toast after Undo on 'Settings imported' when some of the imported settings were changed again after the import: those keep their newer value (each is listed in Output), the rest are back as they were.",
  },
  "settings.import.undone": {
    text: "Import undone",
    slot: "toast",
    note: "Toast after Undo on 'Settings imported': the settings are back as they were before the import.",
  },
  "settings.import.tooLarge.what": {
    text: "That file is too large to be a settings file.",
    slot: "errorWhat",
    note: "Error toast, first sentence: the file chosen to import is over 1 MB, so it isn't read. Nothing changed.",
  },
  "settings.import.tooMany.what": {
    text: "That file holds too many settings to import.",
    slot: "errorWhat",
    note: "Error toast, first sentence: the file chosen to import holds over 1000 settings, more than any file Kinetic writes, so none is imported. Nothing changed.",
  },
  "settings.export.tooLarge.what": {
    text: "Couldn't export settings: together they're over 1 MB.",
    slot: "errorWhat",
    note: "Error toast, first sentence: the user's settings are too large for one settings file (a file over 1 MB can't be imported again), so none was written. Saved layout presets are what grows.",
  },
  "settings.export.tooLarge.fix": {
    text: "Delete some saved layout presets, then try again.",
    slot: "errorFix",
    note: "Follows 'Couldn't export settings: together they're over 1 MB.'.",
  },
  "settings.import.notSettings.what": {
    text: "That file isn't a Kinetic settings file.",
    slot: "errorWhat",
    note: "Error toast, first sentence: the file chosen to import isn't one Export Settings made (not JSON, another kind of file). Nothing changed.",
  },
  "settings.import.chooseExport": {
    text: "Choose a file made by exporting settings from Kinetic.",
    slot: "errorFix",
    note: "Follows 'That file isn't a Kinetic settings file.' or 'That file is too large…': the user picks the file Export Settings wrote.",
  },
  "settings.import.unreadable.what": {
    text: "Couldn't read that file.",
    slot: "errorWhat",
    note: "Error toast, first sentence: the file chosen to import couldn't be opened (gone, no permission). Nothing changed.",
  },
  "settings.import.unreadable.fix": {
    text: "Check that it still exists and you can open it.",
    slot: "errorFix",
    note: "Follows 'Couldn't read that file.'.",
  },
  "settings.import.failed.what": {
    text: "Couldn't save the imported settings, so nothing changed.",
    slot: "errorWhat",
    note: "Error toast, first sentence: Kinetic's own settings file couldn't be written, so no setting from the file was imported.",
  },
  "settings.import.restoreFailed.what": {
    text: "Couldn't undo the import.",
    slot: "errorWhat",
    note: "Error toast, first sentence: Undo on 'Settings imported' couldn't write the old settings back; the imported ones stay.",
  },
  "settings.save.fix": {
    text: "Check that the disk has space and isn't read-only.",
    slot: "errorFix",
    note: "Second sentence after a failed write of Kinetic's own settings file: an import or its undo, or a setting changed in Settings or the report viewer (the setting shows its old value again).",
  },
  "extensions.failed": {
    text: "“{extension}” didn't start; Output says why",
    slot: "toast",
    note: "Warning toast when an extension fails to start; {extension} is its name (or its id). Why it failed is a line in the Output panel.",
  },
  // In-tree extensions (each under its owner id, read through api.t)
  "check-count.status.pass": {
    text: "All checks pass",
    slot: "status",
    note: "Status bar check count, tooltip and accessible name when a project is open and no check fails (the badge is a quiet tick).",
  },
  "check-count.status.errors": {
    text: "{errors, plural, one {# error} other {# errors}}",
    slot: "status",
    note: "Status bar check count, tooltip and accessible name when only errors fail; {errors} is how many (1 or more).",
  },
  "check-count.status.warnings": {
    text: "{warnings, plural, one {# warning} other {# warnings}}",
    slot: "status",
    note: "Status bar check count, tooltip and accessible name when only warnings fail; {warnings} is how many (1 or more).",
  },
  "check-count.status.both": {
    text: "{errors, plural, one {# error} other {# errors}}, {warnings, plural, one {# warning} other {# warnings}}",
    slot: "status",
    note: "Status bar check count, tooltip and accessible name when errors and warnings both fail; {errors} and {warnings} are how many of each (1 or more).",
  },
  // The kit's own words
  "kit.dialog.close": {
    text: "Close",
    slot: "aria",
    note: "Accessible name of the X at the top right of every dialog (it has no tooltip): closes the dialog.",
  },
  "kit.toast.dismiss": {
    text: "Dismiss",
    slot: "aria",
    note: "Accessible name of the X on a notification (it has no tooltip): hides that notification.",
  },
  "kit.toasts.label": {
    text: "Notifications",
    slot: "aria",
    note: "Accessible name of the region at the bottom right that holds the notifications (toasts).",
  },
  "sandbox-status.label": {
    text: "Sandbox off; install the .deb for full protection",
    slot: "status",
    note: "Status bar warning badge (a shield icon), tooltip and accessible name: the app runs with Chromium's sandbox off (some Linux systems block it for the AppImage). The .deb package is the Linux install that keeps it on; clicking opens the guide.",
  },
} as const satisfies Record<string, StringEntry>;
