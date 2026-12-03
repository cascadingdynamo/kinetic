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
  "settings.notice.backupUsed": {
    text: "Couldn't read your settings, so the backup is in use",
    slot: "toast",
    note: "Warning toast at start: a settings or app state file (window, recent projects) wasn't valid; it was set aside and the copy Kinetic kept from the last start that read it cleanly is in use instead of defaults.",
  },
  "settings.notice.backupUnsaved": {
    text: "Using your settings backup, but changes won't be saved",
    slot: "toast",
    note: "Warning toast at start: a settings or app state file couldn't be used, and the copy Kinetic kept from the last clean start is in use, but the file couldn't be replaced (a read-only or locked folder), so changes made now stay until Kinetic closes.",
  },
  "settings.notice.locked": {
    text: "Settings file is busy, so changes are kept until it's free",
    slot: "toast",
    note: "Warning toast, at most once a session: another program (often an antivirus scanner or a sync tool) has held a settings file for 30 seconds. Kinetic keeps the changes made meanwhile in a separate file and puts them in the settings file once it can read it again.",
  },
  "settings.notice.pendingStale": {
    text: "Settings changed elsewhere, so recent changes were set aside",
    slot: "toast",
    note: "Warning toast, at most once a session: while a settings file was held by another program, Kinetic kept the changes made meanwhile in a separate file; then the settings file was changed by something else (another copy or version of Kinetic, an editor). Kinetic uses that file as it is and keeps the earlier changes in a separate file (.pending.stale) instead of applying them.",
  },
  "settings.notice.reset": {
    text: "Settings were damaged and reset to defaults; a copy was kept",
    slot: "toast",
    note: "Warning toast at start: a settings or app state file (window, recent projects) wasn't valid; a copy was kept and defaults are in use.",
  },
  "settings.notice.unreadable": {
    text: "Couldn't read your settings, so changes won't be saved",
    slot: "toast",
    note: "Warning toast at start: a settings file couldn't be opened at all (no permission, say), so defaults are used and nothing is written this session: a change made now is lost when Kinetic quits. The cause goes to the diagnostics log.",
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
    text: "Also hatch the areas an app covers only sometimes.",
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
    slot: "toast",
    note: "Settings dialog, at the left of its footer, after a reset button or Reset {section} put things back to their defaults; an Undo button follows. A toast with the same Undo if the dialog closes first. {setting} is the setting's or section's name (Interface Size, Appearance).",
  },
  "settings.resetAll.done": {
    text: "Settings reset",
    slot: "toast",
    note: "Settings dialog, at the left of its footer, after Reset All put every setting of the shown tab back to its default; an Undo button follows. A toast with the same Undo if the dialog closes first.",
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
    text: "Close {panel}",
    slot: "aria",
    note: "Accessible name of a dock tab's X button, and of the X on a row of the hidden-tab list. {panel} is the panel's title (Preview, Timeline...).",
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
    note: "An error in one line: a toast, a line in Live Checks, an error shown in a panel or the start screen, or what a screen reader says of it. {what} is one sentence saying what failed, {fix} one sentence saying what to do; both come from this file already translated, except that {fix} may be an error's own message from the user's code. Keep the order unless your language needs another.",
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
    note: "Follows 'Couldn't save the change to project.json.': the file, or the project folder it is in, is read-only.",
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
    note: "Command in the palette's Settings group and the Settings dialog's ⋯ menu: saves the user's own settings (interface size, language, layout presets…) to a file chosen next, to move them to another computer or keep as a backup. Settings tied to this computer are left out.",
  },
  "command.app.settings.import": {
    text: "Import Settings…",
    slot: "menu",
    note: "Command in the palette's Settings group and the Settings dialog's ⋯ menu: reads a file made by Export Settings and sets the settings in it; a file is chosen next.",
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
  "settings.import.notSaved": {
    text: "Settings imported, but they can't be saved",
    slot: "toast",
    note: "Warning toast after an import while the settings file couldn't be read at start: the imported settings are in use now but are not written to disk. It has an Undo button.",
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
  // The menu bar's menus and the palette's groups (plan Task 19; commands/registry.ts)
  "menu.kinetic": {
    text: "Kinetic",
    slot: "menu",
    note: "Name of the first menu of the menu bar: the app's own items (Settings today). On macOS this is the system's app menu. The product name; usually not translated.",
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
  "menu.view": {
    text: "View",
    slot: "menu",
    note: "Menu bar menu with what the window shows (the command palette).",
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
  "command.group.settings": {
    text: "Settings",
    slot: "title",
    note: "Group name in the command palette and the keyboard shortcut list for Settings, Export Settings…, Import Settings… and one entry per setting. In the menu bar these sit in the Kinetic menu.",
  },
  // Built-in commands: menu items and palette entries (commands/defaults.ts, commands/project.ts)
  "command.app.palette": {
    text: "Command Palette",
    slot: "menu",
    note: "View menu item and command (Ctrl+K): opens the command palette, a search over every command.",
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
  "command.app.settings": {
    text: "Settings",
    slot: "menu",
    note: "Kinetic menu item and command (Ctrl+,): opens the Settings dialog. No ellipsis: it opens a window and asks nothing first.",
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
  "command.file.openRecent": {
    text: "Open Recent: {project}",
    slot: "menu",
    note: "File menu item and command, one per recently opened project; {project} is the project's folder name.",
  },
  // The command palette and the shortcut list (commands/Palette.tsx, commands/ShortcutList.tsx)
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
  "status.frame": {
    text: "Frame {frame} ({time})",
    slot: "status",
    note: "Status bar: the playhead's frame, then the same point as a time; {frame} is the frame number, {time} like 0:05 or 1:02:10.",
  },
  "status.dropping": {
    text: "Dropping frames",
    slot: "status",
    note: "Status bar warning badge (an icon), tooltip and accessible name: playback can't keep up, so frames are skipped. Also said to screen readers from under the Preview when it starts.",
  },
  "status.size": {
    text: "Frame size and aspect ratio",
    slot: "tooltip",
    note: "Tooltip of the status bar's video size, like 1920 × 1080 (16:9).",
  },
  "status.size.aria": {
    text: "Frame Size: {size}",
    slot: "aria",
    note: "Accessible name of the status bar's video size; {size} is like 1920 × 1080 (16:9).",
  },
  // Failed commands and the diagnostics folder (command-errors.ts, shell/CrashDialog.tsx)
  "app.internalError.what": {
    text: "Internal error.",
    slot: "errorWhat",
    note: "Warning toast, first sentence, when a command failed inside Kinetic (not the user's project). The next sentence says where the details are.",
  },
  "app.internalError.fix": {
    text: "Details are in the diagnostics folder.",
    slot: "errorFix",
    note: "Follows 'Internal error.': the failure was written to the diagnostics log, in the folder Show Diagnostics Folder opens.",
  },
  "app.diagnostics.show": {
    text: "Show Diagnostics Folder",
    slot: "button",
    note: "Button on the internal-error toast and in the crash dialog: shows the folder with Kinetic's logs and crash reports in the file manager.",
  },
  "app.diagnostics.showFailed": {
    text: "Couldn't show the diagnostics folder",
    slot: "toast",
    note: "Error toast when the file manager couldn't be asked to show the diagnostics folder.",
  },
  // The start screen and dropping a folder (shell/StartScreen.tsx, shell/FileDropOverlay.tsx)
  "start.title": {
    text: "Open a Project",
    slot: "title",
    note: "Heading of the start screen, shown while no project is open.",
  },
  "start.body": {
    text: "A project is a folder with a project.json file. Pick one, or drop it anywhere in this window.",
    slot: "description",
    note: "Start screen, under the heading. project.json is a file name: never translated.",
  },
  "start.open": {
    text: "Open Project…",
    slot: "button",
    note: "Start screen's main button (Ctrl+O), and the button under 'No project open' in the Preview: asks for a project folder, then opens it.",
  },
  "start.recent": {
    text: "Recent",
    slot: "title",
    note: "Start screen heading over the recently opened projects.",
  },
  "start.recent.none": {
    text: "No recent projects",
    slot: "emptyTitle",
    note: "Start screen, under Recent, before any project was opened.",
  },
  "drop.title": {
    text: "Open Project",
    slot: "title",
    note: "Large overlay while a folder is dragged over the window.",
  },
  "drop.body": {
    text: "Release to open this folder.",
    slot: "description",
    note: "Overlay under 'Open Project' while a folder is dragged over the window.",
  },
  "drop.announce": {
    text: "Release to open this project folder.",
    slot: "description",
    note: "Read by screen readers when a folder is dragged over the window (the overlay says 'Open Project').",
  },
  "drop.several.what": {
    text: "Can't open several items.",
    slot: "errorWhat",
    note: "Warning toast, first sentence, after several files or folders were dropped on the window.",
  },
  "drop.several.fix": {
    text: "Drop one project folder.",
    slot: "errorFix",
    note: "Follows 'Can't open several items.'",
  },
  "drop.file.what": {
    text: "That's a file.",
    slot: "errorWhat",
    note: "Warning toast, first sentence, after a file (not a folder) was dropped on the window.",
  },
  "drop.file.fix": {
    text: "Drop the project folder instead.",
    slot: "errorFix",
    note: "Follows 'That's a file.'",
  },
  "drop.path.what": {
    text: "Couldn't read that folder's location.",
    slot: "errorWhat",
    note: "Error toast, first sentence, when the dropped folder's path couldn't be read.",
  },
  "drop.path.fix": {
    text: "Use Open Project instead.",
    slot: "errorFix",
    note: "Follows 'Couldn't read that folder's location.': Open Project is the File menu item (Ctrl+O).",
  },
  // The crash dialog and the crash report viewer (shell/CrashDialog.tsx, shell/ReportViewer.tsx). The copied report stays English.
  "crash.title": {
    text: "Kinetic Quit Unexpectedly",
    slot: "title",
    note: "Title of the dialog at launch when the last session didn't end normally.",
  },
  "crash.saved": {
    text: "Kinetic saved a report on this computer. Nothing was sent anywhere.",
    slot: "description",
    note: "Crash dialog text when a crash report was saved.",
  },
  "crash.notSaved": {
    text: "Kinetic didn't get to save a report. It may have been stopped from outside.",
    slot: "description",
    note: "Crash dialog text when no report was saved (the app was killed, say).",
  },
  "crash.notReopened": {
    text: "It didn't reopen {project} on its own, in case that caused this.",
    slot: "description",
    note: "Crash dialog note; {project} is the folder name of the project that was open.",
  },
  "crash.viewReport": {
    text: "View Report",
    slot: "button",
    note: "Crash dialog button: opens the crash report viewer.",
  },
  "crash.reopen": {
    text: "Reopen {project}",
    slot: "button",
    note: "Crash dialog button: opens the project that was open; {project} is its folder name.",
  },
  "crash.dismiss": {
    text: "Dismiss",
    slot: "button",
    note: "Crash dialog's main button: closes it.",
  },
  "report.title": {
    text: "Crash Report",
    slot: "title",
    note: "Title of the crash report viewer.",
  },
  "report.includeOutput": {
    text: "Include Output Log",
    slot: "label",
    note: "Checkbox in the crash report viewer: copy the Output lines of that run with the report.",
  },
  "report.includeOutput.none": {
    text: "This report has no Output log.",
    slot: "tooltip",
    note: "Tooltip of the greyed Include Output Log checkbox: the report has no Output lines.",
  },
  "report.includeSystem": {
    text: "Include System Info",
    slot: "label",
    note: "Checkbox in the crash report viewer: copy the system facts (OS, graphics, runtime versions) with the report.",
  },
  "report.includeSystem.hint": {
    text: "OS, graphics and runtime versions",
    slot: "tooltip",
    note: "Tooltip of Include System Info: what the system facts are.",
  },
  "report.copy": {
    text: "Copy as Text",
    slot: "button",
    note: "Crash report viewer button: copies the report, as plain text, to the clipboard.",
  },
  "report.close": {
    text: "Close",
    slot: "button",
    note: "Crash report viewer's main button.",
  },
  "report.loading": {
    text: "Loading",
    slot: "status",
    note: "Crash report viewer while the report is read.",
  },
  "report.unreadable.what": {
    text: "Couldn't read this report.",
    slot: "errorWhat",
    note: "Crash report viewer, first sentence, when the report file couldn't be read.",
  },
  "report.unreadable.fix": {
    text: "It may have been deleted.",
    slot: "errorFix",
    note: "Follows 'Couldn't read this report.'",
  },
  "report.copied": {
    text: "Report copied",
    slot: "toast",
    note: "Toast after the crash report was copied.",
  },
  "report.copyFailed": {
    text: "Couldn't copy the report",
    slot: "toast",
    note: "Error toast when the crash report couldn't be copied.",
  },
  "report.section.what": {
    text: "What Happened",
    slot: "title",
    note: "Crash report viewer section: the error message, when and where.",
  },
  "report.section.stack": {
    text: "Stack",
    slot: "title",
    note: "Crash report viewer section: the error's stack trace.",
  },
  "report.section.setup": {
    text: "System",
    slot: "title",
    note: "Crash report viewer section: the app's version, the OS and the runtime versions.",
  },
  "report.section.edits": {
    text: "Recent Edits",
    slot: "title",
    note: "Crash report viewer section: the last edits before the crash.",
  },
  "report.section.output": {
    text: "Output of That Run",
    slot: "title",
    note: "Crash report viewer section: the Output panel's lines of the session that crashed.",
  },
  "report.section.log": {
    text: "Recent Log",
    slot: "title",
    note: "Crash report viewer section: the diagnostics log's last lines.",
  },
  "report.stack": {
    text: "Stack Trace",
    slot: "aria",
    note: "Accessible name of the scrolling box with the stack trace.",
  },
  "report.edits": {
    text: "Recent Edits",
    slot: "aria",
    note: "Accessible name of the scrolling box with the recent edits.",
  },
  "report.outputLines": {
    text: "Output Lines",
    slot: "aria",
    note: "Accessible name of the scrolling box with the Output lines.",
  },
  "report.logLines": {
    text: "Recent Log Lines",
    slot: "aria",
    note: "Accessible name of the scrolling box with the diagnostics log lines.",
  },
  "report.none.edits": {
    text: "No edits before this",
    slot: "emptyTitle",
    note: "Recent Edits section when nothing was edited before the crash.",
  },
  "report.none.output": {
    text: "Output was empty",
    slot: "emptyTitle",
    note: "Output section when the Output panel had no lines.",
  },
  "report.none.log": {
    text: "Nothing was logged",
    slot: "emptyTitle",
    note: "Recent Log section when the log had no lines.",
  },
  "report.fact.when": {
    text: "When",
    slot: "label",
    note: "Crash report viewer, a fact's name; its value is the date and time of the crash.",
  },
  "report.fact.kind": {
    text: "Kind",
    slot: "label",
    note: "Crash report viewer, a fact's name; its value is what kind of failure.",
  },
  "report.fact.where": {
    text: "Where",
    slot: "label",
    note: "Crash report viewer, a fact's name; its value is which part of Kinetic failed.",
  },
  "report.fact.kinetic": {
    text: "Kinetic",
    slot: "label",
    note: "Crash report viewer, a fact's name; its value is Kinetic's version (product name, usually not translated).",
  },
  "report.fact.system": {
    text: "System",
    slot: "label",
    note: "Crash report viewer, a fact's name; its value is the operating system and processor.",
  },
  "report.fact.electron": {
    text: "Electron",
    slot: "label",
    note: "Crash report viewer, a fact's name; its value is the Electron version (a product name, not translated).",
  },
  "report.fact.chromium": {
    text: "Chromium",
    slot: "label",
    note: "Crash report viewer, a fact's name; its value is the Chromium version (a product name, not translated).",
  },
  "report.fact.node": {
    text: "Node",
    slot: "label",
    note: "Crash report viewer, a fact's name; its value is the Node.js version (a product name, not translated).",
  },
  "report.fact.graphics": {
    text: "Graphics",
    slot: "label",
    note: "Crash report viewer, a fact's name; its value is the graphics card and driver.",
  },
  "report.kind.exception": {
    text: "Unexpected error",
    slot: "status",
    note: "Crash report viewer, the value of Kind: an error nothing caught.",
  },
  "report.kind.rejection": {
    text: "Unhandled error in a background task",
    slot: "status",
    note: "Crash report viewer, the value of Kind: an error in work that ran in the background.",
  },
  "report.kind.rendererGone": {
    text: "A window process stopped",
    slot: "status",
    note: "Crash report viewer, the value of Kind: the process drawing a window stopped.",
  },
  "report.kind.workerError": {
    text: "Error in the render worker",
    slot: "status",
    note: "Crash report viewer, the value of Kind: the background process that renders frames failed.",
  },
  "report.kind.childProcessGone": {
    text: "A helper process stopped",
    slot: "status",
    note: "Crash report viewer, the value of Kind: a helper process (GPU, utility) stopped.",
  },
  "report.kind.native": {
    text: "Native crash",
    slot: "status",
    note: "Crash report viewer, the value of Kind: a crash below JavaScript.",
  },
  "report.part.main": {
    text: "Kinetic",
    slot: "status",
    note: "Crash report viewer, the value of Where: the app itself.",
  },
  "report.part.ui": {
    text: "Kinetic window",
    slot: "status",
    note: "Crash report viewer, the value of Where: the window's page.",
  },
  "report.part.cli": {
    text: "Command line",
    slot: "status",
    note: "Crash report viewer, the value of Where: the kinetic command.",
  },
  "report.part.host": {
    text: "Render window",
    slot: "status",
    note: "Crash report viewer, the value of Where: the hidden window that renders videos.",
  },
  "report.part.worker": {
    text: "Render worker",
    slot: "status",
    note: "Crash report viewer, the value of Where: the background process that renders frames.",
  },
  // The dock: layout presets and the Compact suggestion (shell/Dock.tsx)
  "layout.compact.suggest": {
    text: "The Compact layout fits this window better",
    slot: "toast",
    note: "Toast, once, when the window is narrow. Compact is a layout preset's name.",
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
    text: "Project folder is gone, showing the last good version",
    slot: "toast",
    note: "Error toast when the open project's folder was deleted or moved; the window keeps showing the last version that loaded.",
  },
  "project.reload.errors": {
    text: "Project has errors, showing the last good version",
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
    text: "Project folder is gone.",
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
  // Panels (panels/builtins.tsx, Placeholder.tsx, PanelErrorBoundary.tsx)
  "panel.preview.title": {
    text: "Preview",
    slot: "title",
    note: "Name of a panel (the video viewer): its dock tab, Window > Show {panel}, the move menus.",
  },
  "panel.checks.title": {
    text: "Live Checks",
    slot: "title",
    note: "Name of a panel (the list of what is wrong with the open project right now): its dock tab, Window > Show {panel}, the move menus.",
  },
  "panel.inspector.title": {
    text: "Inspector",
    slot: "title",
    note: "Name of a panel (the selected clip's settings, from milestone 3): its dock tab, Window > Show {panel}, the move menus.",
  },
  "panel.timeline.title": {
    text: "Timeline",
    slot: "title",
    note: "Name of a panel (the clips and tracks, from milestone 3): its dock tab, Window > Show {panel}, the move menus.",
  },
  "panel.output.title": {
    text: "Output",
    slot: "title",
    note: "Name of a panel (the log of events and errors): its dock tab, Window > Show {panel}, the move menus.",
  },
  "panel.placeholder.title": {
    text: "Arrives in milestone 3",
    slot: "emptyTitle",
    note: "Timeline and Inspector panels, which are empty until milestone 3 of the app's roadmap (E14). No hint follows.",
  },
  "panel.crashed.title": {
    text: "{panel} stopped working",
    slot: "emptyTitle",
    note: "A panel that crashed shows this in its place; {panel} is its name (Preview, Output). The error's own words follow, then a Try Again button.",
  },
  "panel.crashed.again": {
    text: "{panel} still isn't working",
    slot: "emptyTitle",
    note: "As '{panel} stopped working', after Try Again failed too.",
  },
  "panel.crashed.noDetails": {
    text: "No details.",
    slot: "errorWhat",
    note: "Under '{panel} stopped working' when the error gave no message.",
  },
  "panel.crashed.retry": {
    text: "Try Again",
    slot: "button",
    note: "Button in a crashed panel: draws the panel again.",
  },
  // Preview: the empty state, the picture and the transport (panels/preview/)
  "preview.empty.title": {
    text: "No project open",
    slot: "emptyTitle",
    note: "Preview panel with no project open (E11).",
  },
  "preview.empty.hint": {
    text: "Open a project folder, or drop one here.",
    slot: "emptyHint",
    note: "Under 'No project open' in the Preview (E11); an Open Project… button follows.",
  },
  "preview.canvas": {
    text: "Video Preview",
    slot: "aria",
    note: "Accessible name of the picture in the Preview panel: the open project's video at the current frame.",
  },
  "preview.drawFailed": {
    text: "Couldn't draw this frame.",
    slot: "errorWhat",
    note: "Over the Preview's picture when the project's code failed to draw the current frame; the error's own message (from the user's code, untranslated) follows.",
  },
  "preview.playhead": {
    text: "Playhead",
    slot: "aria",
    note: "Accessible name of the scrub bar above the Preview's controls: a slider for the current frame.",
  },
  "preview.playhead.value": {
    text: "Frame {frame, number}, {time}",
    slot: "aria",
    note: "What a screen reader says for the scrub bar's value (E10): {frame} is the frame number, {time} the same as a time (0:04.10, minutes:seconds.frames).",
  },
  "preview.play": {
    text: "Play",
    slot: "button",
    note: "Accessible name and tooltip of the play button under the Preview (Space).",
  },
  "preview.pause": {
    text: "Pause",
    slot: "button",
    note: "The play button's name while playing (Space).",
  },
  "preview.zoom": {
    text: "Zoom",
    slot: "aria",
    note: "Name of the zoom button under the Preview; it shows the zoom (Fit or a percentage) and opens a menu of zooms.",
  },
  "preview.zoom.fit": {
    text: "Fit",
    slot: "menu",
    note: "Zoom menu item under the Preview: the picture as large as the panel allows.",
  },
  "preview.zoom.fitValue": {
    text: "Fit",
    slot: "label",
    note: "The zoom button's face under the Preview while the picture fits the panel (its name reads 'Zoom: Fit').",
  },
  "preview.safeZones": {
    text: "Safe Zones",
    slot: "aria",
    note: "Name of the Safe Zones button under the Preview and of its menu: overlays that mark where an app's buttons and captions cover the video. Its face shows the chosen set ('Safe Zones: Reels').",
  },
  "preview.safeZones.noneValue": {
    text: "None",
    slot: "label",
    note: "The Safe Zones button's face when no set is chosen (its name reads 'Safe Zones: None').",
  },
  // Playback and Preview view commands (panels/preview/commands.ts): Playback and View menus, Ctrl+K, button tooltips
  "command.playback.toggle": {
    text: "Play/Pause",
    slot: "menu",
    note: "Command and menu item: plays or pauses (Space). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.stepBack": {
    text: "Back 1 Frame",
    slot: "menu",
    note: "Command and menu item: moves one frame back (Left arrow). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.stepForward": {
    text: "Forward 1 Frame",
    slot: "menu",
    note: "Command and menu item: moves one frame on (Right arrow). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.stepBackSecond": {
    text: "Back 1 Second",
    slot: "menu",
    note: "Command and menu item: moves one second of frames back (Shift+Left). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.stepForwardSecond": {
    text: "Forward 1 Second",
    slot: "menu",
    note: "Command and menu item: moves one second of frames on (Shift+Right). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.start": {
    text: "Go to Start",
    slot: "menu",
    note: "Command and menu item: goes to the first frame (Home). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.end": {
    text: "Go to End",
    slot: "menu",
    note: "Command and menu item: goes to the last frame (End). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.shuttleBack": {
    text: "Play Reverse",
    slot: "menu",
    note: "Command and menu item: plays backwards; pressing it again plays faster (J, E03). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.shuttleStop": {
    text: "Stop",
    slot: "menu",
    note: "Command and menu item: stops playback (K). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.shuttleForward": {
    text: "Play Forward",
    slot: "menu",
    note: "Command and menu item: plays forwards; pressing it again plays faster (L). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.goTo": {
    text: "Go to Frame…",
    slot: "menu",
    note: "Command and menu item: opens the frame number for typing a frame or a time (G). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.stopAndReturn": {
    text: "Stop and Return",
    slot: "menu",
    note: "Command and menu item: stops and goes back to the frame where play started (Enter, E04). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.loop": {
    text: "Loop Playback",
    slot: "menu",
    note: "Command and menu item: on/off item with a check: playback starts again at the end (Shift+L). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.view.previewFullscreen": {
    text: "Full Screen Preview",
    slot: "menu",
    note: "Command and menu item: the Preview fills the window (F). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.view.exitPreviewFullscreen": {
    text: "Exit Full Screen Preview",
    slot: "menu",
    note: "Command and menu item: the Preview goes back into the layout (Esc). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.view.zoomFit": {
    text: "Zoom Preview to Fit",
    slot: "menu",
    note: "Command and menu item: the picture as large as the panel allows. Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.view.zoom100": {
    text: "Zoom Preview to 100%",
    slot: "menu",
    note: "Command and menu item: one video pixel per screen pixel. Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  // Safe zones (panels/preview/safe-zones*.ts, safe-zones/apps.ts)
  "command.safeZones.set": {
    text: "Safe Zones: {set}",
    slot: "menu",
    note: "Ctrl+K command that shows one set of safe zones over the Preview; {set} is the set's name (Reels, TikTok, a user's set) or 'None'.",
  },
  "command.safeZones.viewer": {
    text: "Safe Zones Viewer: {viewer}",
    slot: "menu",
    note: "Ctrl+K command that picks which viewer of the chosen user set is drawn; {viewer} is its name from the set file (Stories, Main Feed).",
  },
  "command.safeZones.crop": {
    text: "Safe Zones: Crop Marks",
    slot: "menu",
    note: "Ctrl+K on/off command with a check: marks where taller phones crop the video's sides.",
  },
  "command.safeZones.optional": {
    text: "Safe Zones: Optional Areas",
    slot: "menu",
    note: "Ctrl+K on/off command with a check: the same as Show Optional Areas in the Safe Zones menu.",
  },
  "command.safeZones.showFolder": {
    text: "Show Safe Zones Folder",
    slot: "menu",
    note: "Command and the last item of the Safe Zones menu: opens the folder of the user's own safe zone sets in the file manager.",
  },
  "safeZones.none": {
    text: "None",
    slot: "menu",
    note: "First item of the Safe Zones menu: no safe zones drawn. Also the {set} of 'Safe Zones: {set}'.",
  },
  "safeZones.crop": {
    text: "Crop Marks",
    slot: "menu",
    note: "On/off item of the Safe Zones menu: marks where taller phones crop the video's sides.",
  },
  "safeZones.optional": {
    text: "Show Optional Areas",
    slot: "menu",
    note: "On/off item of the Safe Zones menu: also hatches the areas an app covers only sometimes (the same setting as the Settings row).",
  },
  "safeZones.crop.hint": {
    text: "Mark where taller phones crop the sides.",
    slot: "description",
    note: "Tooltip beside the Crop Marks item of the Safe Zones menu.",
  },
  "safeZones.optional.hint": {
    text: "Hatch areas that only sometimes cover the video.",
    slot: "description",
    note: "Tooltip beside the Show Optional Areas item of the Safe Zones menu.",
  },
  "safeZones.folder.hint": {
    text: "Add a set file here to list it in this menu.",
    slot: "description",
    note: "Tooltip beside Show Safe Zones Folder in the Safe Zones menu.",
  },
  "safeZones.noSet": {
    text: "Choose a set first.",
    slot: "description",
    note: "Tooltip of the Crop Marks and Show Optional Areas items while they are greyed out because no set is chosen.",
  },
  "safeZones.fromFile": {
    text: "From {file} in the safe zones folder",
    slot: "tooltip",
    note: "Tooltip of the folder badge on a user's own set in the Safe Zones menu; {file} is its file name (my-brand.json).",
  },
  "safeZones.viewer": {
    text: "Viewer",
    slot: "title",
    note: "Name of the group in the Safe Zones menu that lists the viewers of the chosen user set (Stories, Main Feed).",
  },
  "safeZones.mainFeed": {
    text: "Main Feed",
    slot: "label",
    note: "The name of a safe zone set's viewer when its file names none: the app's main feed.",
  },
  "safeZones.unfit.wide": {
    text: "Use with landscape video.",
    slot: "description",
    note: "Tooltip of a greyed-out set in the Safe Zones menu that is made for landscape video.",
  },
  "safeZones.unfit.tall": {
    text: "Use with vertical video.",
    slot: "description",
    note: "Tooltip of a greyed-out set in the Safe Zones menu that is made for vertical video.",
  },
  "safeZones.unfit.square": {
    text: "Use with 9:16 video.",
    slot: "description",
    note: "Tooltip of a greyed-out set in the Safe Zones menu that needs a 9:16 video exactly.",
  },
  "safeZones.folder.failed": {
    text: "Couldn't show the safe zones folder.",
    slot: "errorWhat",
    note: "Error toast after Show Safe Zones Folder failed; a sentence saying what to do follows.",
  },
  "safeZones.folder.fix.retry": {
    text: "Try again.",
    slot: "errorFix",
    note: "After 'Couldn't show the safe zones folder.' when no other step helps.",
  },
  "safeZones.folder.fix.allowWriting": {
    text: "Allow writing to {folder}, then try again.",
    slot: "errorFix",
    note: "After 'Couldn't show the safe zones folder.': Kinetic may not make the folder there. {folder} is the parent folder's path.",
  },
  "safeZones.folder.fix.removeLink": {
    text: "Remove the link or make the folder it points to, then try again.",
    slot: "errorFix",
    note: "After 'Couldn't show the safe zones folder.': the folder is a link to a folder that doesn't exist.",
  },
  "safeZones.folder.fix.moveFile": {
    text: "Move the file that is in the way, then try again.",
    slot: "errorFix",
    note: "After 'Couldn't show the safe zones folder.': a file is where the folder (or a folder above it) should be.",
  },
  "safeZones.folder.fix.makeIt": {
    text: "Make the folder {folder} yourself, then try again.",
    slot: "errorFix",
    note: "After 'Couldn't show the safe zones folder.': it couldn't be made. {folder} is its full path.",
  },
  "safeZones.folder.fix.openIt": {
    text: "Open the folder {folder} yourself.",
    slot: "errorFix",
    note: "After 'Couldn't show the safe zones folder.': the file manager didn't start. {folder} is its full path.",
  },
  "safeZones.folder.fix.restart": {
    text: "Restart Kinetic.",
    slot: "errorFix",
    note: "After 'Couldn't show the safe zones folder.': this run of Kinetic has no folder for its own data.",
  },
  // Layout: commands, presets, the tab menu and the move chooser (layout/)
  "command.layout.preset": {
    text: "{preset} Layout",
    slot: "menu",
    note: "Layout menu item and command: switches to a built-in layout; {preset} is its name (Edit, Focus, Compact).",
  },
  "command.layout.userPreset": {
    text: "“{name}” Layout",
    slot: "menu",
    note: "Layout menu item and command: switches to a layout the user saved; {name} is the name they gave it.",
  },
  "layout.preset.edit": {
    text: "Edit",
    slot: "menu",
    note: "Name of the built-in layout for editing (every panel), in '{preset} Layout'.",
  },
  "layout.preset.focus": {
    text: "Focus",
    slot: "menu",
    note: "Name of the built-in layout with the side panels hidden, in '{preset} Layout'.",
  },
  "layout.preset.compact": {
    text: "Compact",
    slot: "menu",
    note: "Name of the built-in layout for small windows, in '{preset} Layout'.",
  },
  "command.layout.focusMode": {
    text: "Focus Mode",
    slot: "menu",
    note: "Layout menu on/off item with a check (Ctrl+B): switches to the Focus layout, and back to the layout from before.",
  },
  "command.layout.savePreset": {
    text: "Save Layout Preset…",
    slot: "menu",
    note: "Layout menu item and command: asks for a name, then saves the current layout under it.",
  },
  "command.layout.movePanel": {
    text: "Move Panel…",
    slot: "menu",
    note: "Layout menu item and command: lists the places the focused panel can move to.",
  },
  "command.layout.moveTabLeft": {
    text: "Move Tab Left",
    slot: "menu",
    note: "Ctrl+K command (Ctrl+Shift+Page Up): moves the focused group's shown tab one place left.",
  },
  "command.layout.moveTabRight": {
    text: "Move Tab Right",
    slot: "menu",
    note: "Ctrl+K command (Ctrl+Shift+Page Down): moves the focused group's shown tab one place right.",
  },
  "command.layout.reset": {
    text: "Reset Layout",
    slot: "menu",
    note: "Layout menu item and command: back to the Edit layout.",
  },
  "command.window.show": {
    text: "Show {panel}",
    slot: "menu",
    note: "Window menu item and command, one per panel: shows the panel (opens it where it belongs if it was closed); {panel} is its name.",
  },
  "layout.preset.unusable": {
    text: "Couldn't use the “{name}” layout",
    slot: "toast",
    note: "Toast when a saved layout no longer fits the app's panels; {name} is the name the user gave it.",
  },
  "layout.restore.failed": {
    text: "Couldn't read the saved layout, showing the {preset} layout",
    slot: "toast",
    note: "Warning toast at start when the layout saved last time can't be used; {preset} is the built-in layout shown instead (Edit).",
  },
  "layout.tab.menu": {
    text: "{panel} Tab",
    slot: "aria",
    note: "Accessible name of a dock tab's right-click menu; {panel} is the tab's panel name.",
  },
  "layout.tab.maximise": {
    text: "Maximise",
    slot: "menu",
    note: "Tab menu item: the tab's group fills the dock (double-click on the tab does the same).",
  },
  "layout.tab.restore": {
    text: "Restore Size",
    slot: "menu",
    note: "Tab menu item while the tab's group fills the dock: back to its place.",
  },
  "layout.tab.closeItem": {
    text: "Close",
    slot: "menu",
    note: "Tab menu item: closes the panel (Delete).",
  },
  "layout.tab.closeOthers": {
    text: "Close Others",
    slot: "menu",
    note: "Tab menu item: closes the other tabs of the same group.",
  },
  "layout.tab.doubleClick": {
    text: "Double-Click",
    slot: "label",
    note: "Shown where a shortcut goes, beside Maximise in a tab's menu: a double-click on the tab does the same.",
  },
  "layout.move.inGroup": {
    text: "In This Group…",
    slot: "menu",
    note: "Tab menu item: lists the places for the tab in its own group (first tab, after another tab).",
  },
  "layout.move.tabWith": {
    text: "Tab with {panels}…",
    slot: "menu",
    note: "Tab menu item: lists the places for the tab in another group; {panels} names that group's panels (Preview, or Preview and Output).",
  },
  "layout.move.nextTo": {
    text: "Next to {panels}…",
    slot: "menu",
    note: "Tab menu item: lists the places beside another group; {panels} names that group's panels.",
  },
  "layout.chooser.move": {
    text: "Move {panel}",
    slot: "aria",
    note: "Accessible name of the list that Move Panel… opens (the places a panel can go); {panel} is the panel being moved.",
  },
  "layout.chooser.inGroup": {
    text: "Move {panel} in This Group",
    slot: "aria",
    note: "Accessible name of the list that 'In This Group…' opens; {panel} is the tab being moved.",
  },
  "layout.chooser.tabWith": {
    text: "Move {panel} to a Tab with {panels}",
    slot: "aria",
    note: "Accessible name of the list that 'Tab with {panels}…' opens; {panel} is the tab being moved, {panels} the panels of the group it goes to.",
  },
  "layout.chooser.nextTo": {
    text: "Move {panel} Next to {panels}",
    slot: "aria",
    note: "Accessible name of the list that 'Next to {panels}…' opens; {panel} is the tab being moved, {panels} the panels it goes beside.",
  },
  "layout.place.firstTab": {
    text: "First Tab",
    slot: "menu",
    note: "A place in the move list: the tab becomes its group's first tab.",
  },
  "layout.place.after": {
    text: "After {tab}",
    slot: "menu",
    note: "A place in the move list: the tab goes right after another tab; {tab} is that tab's panel name.",
  },
  "layout.place.top": {
    text: "Across the Top",
    slot: "menu",
    note: "A place in the move list: the panel spans the whole width of the dock, at the top.",
  },
  "layout.place.bottom": {
    text: "Across the Bottom",
    slot: "menu",
    note: "A place in the move list: the panel spans the whole width of the dock, at the bottom.",
  },
  "layout.place.left": {
    text: "Down the Left Side",
    slot: "menu",
    note: "A place in the move list: the panel is a full-height column on the left.",
  },
  "layout.place.right": {
    text: "Down the Right Side",
    slot: "menu",
    note: "A place in the move list: the panel is a full-height column on the right.",
  },
  "layout.place.above": {
    text: "Above {panels}",
    slot: "menu",
    note: "A place in the move list: above the named panels ({panels}: Preview, or Preview and Output).",
  },
  "layout.place.under": {
    text: "Under {panels}",
    slot: "menu",
    note: "A place in the move list: under the named panels.",
  },
  "layout.place.leftOf": {
    text: "Left of {panels}",
    slot: "menu",
    note: "A place in the move list: left of the named panels.",
  },
  "layout.place.rightOf": {
    text: "Right of {panels}",
    slot: "menu",
    note: "A place in the move list: right of the named panels.",
  },
  "layout.drop.none": {
    text: "Nothing changed",
    slot: "status",
    note: "Said to screen readers after a drop or move that changed nothing.",
  },
  "layout.drop.firstTab": {
    text: "{panel} is now the first tab",
    slot: "status",
    note: "Said to screen readers after a move; {panel} is the moved panel's name.",
  },
  "layout.drop.after": {
    text: "{panel} is now after {tab}",
    slot: "status",
    note: "Said to screen readers after a move within a group; {panel} is the moved panel, {tab} the tab it now follows.",
  },
  "layout.drop.tabWith": {
    text: "{panel} is now a tab with {panels}",
    slot: "status",
    note: "Said to screen readers after a move into another group; {panels} names that group's other panels.",
  },
  "layout.drop.top": {
    text: "{panel} is now across the top",
    slot: "status",
    note: "Said to screen readers after a move to the top edge of the dock. Same place words as the move menu's 'Across the Top' (layout.place.top).",
  },
  "layout.drop.bottom": {
    text: "{panel} is now across the bottom",
    slot: "status",
    note: "Said to screen readers after a move to the bottom edge of the dock. Same place words as the move menu's 'Across the Bottom' (layout.place.bottom).",
  },
  "layout.drop.left": {
    text: "{panel} is now down the left side",
    slot: "status",
    note: "Said to screen readers after a move to the left edge of the dock. Same place words as the move menu's 'Down the Left Side' (layout.place.left).",
  },
  "layout.drop.right": {
    text: "{panel} is now down the right side",
    slot: "status",
    note: "Said to screen readers after a move to the right edge of the dock. Same place words as the move menu's 'Down the Right Side' (layout.place.right).",
  },
  "layout.drop.above": {
    text: "{panel} now sits above {panels}",
    slot: "status",
    note: "Said to screen readers after a move above other panels ({panels}: Preview, or Preview and Output).",
  },
  "layout.drop.under": {
    text: "{panel} now sits under {panels}",
    slot: "status",
    note: "Said to screen readers after a move under other panels.",
  },
  "layout.drop.leftOf": {
    text: "{panel} now sits left of {panels}",
    slot: "status",
    note: "Said to screen readers after a move to the left of other panels.",
  },
  "layout.drop.rightOf": {
    text: "{panel} now sits right of {panels}",
    slot: "status",
    note: "Said to screen readers after a move to the right of other panels.",
  },
  // Output panel (output/)
  "output.copyAll": {
    text: "Copy All",
    slot: "button",
    note: "Output toolbar button: copies every line of the log as text.",
  },
  "output.clear": {
    text: "Clear",
    slot: "button",
    note: "Output toolbar button: empties the log.",
  },
  "output.copied": {
    text: "Copied",
    slot: "notice",
    note: "Shown for two seconds beside the Output toolbar after Copy All worked.",
  },
  "output.copyFailed": {
    text: "Couldn't copy",
    slot: "notice",
    note: "Shown for two seconds beside the Output toolbar after Copy All failed.",
  },
  "output.empty": {
    text: "No output yet",
    slot: "emptyTitle",
    note: "Output panel with an empty log (E12). No hint follows.",
  },
  "output.log": {
    text: "Output Log",
    slot: "aria",
    note: "Accessible name of the scrolling list of Output lines.",
  },
  "output.details.show": {
    text: "Show Details",
    slot: "button",
    note: "Chevron button on an Output line with more lines hidden: shows them.",
  },
  "output.details.hide": {
    text: "Hide Details",
    slot: "button",
    note: "The same chevron while the details show: hides them.",
  },
  "output.level.info": {
    text: "Info",
    slot: "status",
    note: "Tooltip and hidden word of the badge on an Output line that is information.",
  },
  "output.level.warn": {
    text: "Warning",
    slot: "status",
    note: "Tooltip and hidden word of the badge on an Output line that is a warning.",
  },
  "output.level.error": {
    text: "Error",
    slot: "status",
    note: "Tooltip and hidden word of the badge on an Output line that is an error.",
  },
  "output.status.newErrors": {
    text: "{count, plural, one {# new error} other {# new errors}}",
    slot: "status",
    note: "Status bar badge's tooltip and accessible name: errors arrived in Output since it was last looked at; {count} is how many (1 or more). Clicking shows Output.",
  },
  // Live Checks panel (panels/Checks.tsx, checks/builtin-sources.ts)
  "checks.empty.title": {
    text: "All checks pass",
    slot: "emptyTitle",
    note: "Live Checks panel when nothing is wrong with the open project (E13).",
  },
  "checks.empty.hint": {
    text: "Checks project.json and every component.",
    slot: "emptyHint",
    note: "Under 'All checks pass' in Live Checks (E13): what is checked.",
  },
  "checks.severity.error": {
    text: "Error",
    slot: "status",
    note: "Tooltip and hidden word of the badge on a Live Checks row that is an error.",
  },
  "checks.severity.warning": {
    text: "Warning",
    slot: "status",
    note: "Tooltip and hidden word of the badge on a Live Checks row that is a warning.",
  },
  "checks.summary.errors": {
    text: "{errors, plural, one {# error} other {# errors}}",
    slot: "status",
    note: "Tooltip and accessible name of the counts at the top of Live Checks when only errors fail; {errors} is how many.",
  },
  "checks.summary.warnings": {
    text: "{warnings, plural, one {# warning} other {# warnings}}",
    slot: "status",
    note: "As above, when only warnings fail; {warnings} is how many.",
  },
  "checks.summary.both": {
    text: "{errors, plural, one {# error} other {# errors}}, {warnings, plural, one {# warning} other {# warnings}}",
    slot: "status",
    note: "As above, when errors and warnings both fail; {errors} and {warnings} are how many of each.",
  },
  "checks.list": {
    text: "Project Checks",
    slot: "aria",
    note: "Accessible name of the list of the project's own checks (project.json, components, files) in Live Checks.",
  },
  "checks.group": {
    text: "Checks in {group}",
    slot: "aria",
    note: "Accessible name of the list of checks under one heading in Live Checks; {group} is the heading (Clip “intro-title”).",
  },
  "checks.row.name": {
    text: "{severity}: {message}",
    slot: "aria",
    note: "Accessible name of a Live Checks row that opens its file: {severity} is Error or Warning (translated here), {message} the check's own text (from the project's code or files). Change the colon or the order if your language needs to.",
  },
  "checks.row.nameWhere": {
    text: "{severity}: {message}, {where}",
    slot: "aria",
    note: "As '{severity}: {message}', with {where}, the place the check points at (components/Title.tsx, line 12).",
  },
  "checks.row.open": {
    text: "Open in editor",
    slot: "tooltip",
    note: "Hover text of a Live Checks row that opens its file at the line in the code editor.",
  },
  "checks.clip.title": {
    text: "Clip “{clip}”",
    slot: "title",
    note: "Heading over the checks of one clip that failed to draw; {clip} is the clip's id from project.json.",
  },
  "checks.clip.where": {
    text: "{component}, frame {frame}",
    slot: "status",
    note: "Where a clip failed, under its message in Live Checks; {component} is the component's name from the user's code, {frame} the frame number.",
  },
  "checks.clip.notFound": {
    text: "Couldn't find the code for clip “{clip}”",
    slot: "toast",
    note: "Error toast after clicking a failed clip whose code can't be found; {clip} is the clip's id.",
  },
  "checks.openSettings": {
    text: "Open Settings",
    slot: "button",
    note: "Action on the toast that says no code editor is set: opens Settings at Editor Command.",
  },
  // Opening a file in the code editor (main/editor.ts sends keys; checks/builtin-sources.ts shows them)
  "editor.noEditor.what": {
    text: "No code editor found.",
    slot: "errorWhat",
    note: "Toast when a file should open in an editor but none is set and none was found; an Open Settings button follows.",
  },
  "editor.noEditor.fix": {
    text: "Set Editor Command in Settings.",
    slot: "errorFix",
    note: "After 'No code editor found.'",
  },
  "editor.notStarted.what": {
    text: "Couldn't start the editor ({command}).",
    slot: "errorWhat",
    note: "Toast when the editor command didn't run (E18); {command} is the program it names (kate, code).",
  },
  "editor.badCommand.what": {
    text: "Editor Command isn't valid.",
    slot: "errorWhat",
    note: "Toast when the editor command in Settings can't be read (it is empty or has a quote that is never closed).",
  },
  "editor.command.fix": {
    text: "Check Editor Command in Settings.",
    slot: "errorFix",
    note: "After an editor that didn't start or a command that isn't valid (E18).",
  },
  "editor.file.what": {
    text: "Couldn't open {file}.",
    slot: "errorWhat",
    note: "Toast when a project file can't be handed to the editor; {file} is its path in the project (components/Title.tsx). A sentence saying why or what to do follows.",
  },
  "editor.file.missing": {
    text: "Check that the file exists.",
    slot: "errorFix",
    note: "After 'Couldn't open {file}.': the file is gone.",
  },
  "editor.file.outside": {
    text: "Kinetic opens only files inside the project folder.",
    slot: "errorFix",
    note: "After 'Couldn't open {file}.': the path leads out of the project folder.",
  },
  "editor.file.invalid": {
    text: "Check the file name.",
    slot: "errorFix",
    note: "After 'Couldn't open {file}.': the name can't be a file name.",
  },
  "editor.file.notFile": {
    text: "Pick a file, not a folder.",
    slot: "errorFix",
    note: "After 'Couldn't open {file}.': the path is a folder.",
  },
  "editor.file.notOpenable": {
    text: "Kinetic opens only code and text files.",
    slot: "errorFix",
    note: "After 'Couldn't open {file}.': the file is of a kind Kinetic never hands to an editor (a program, an image).",
  },
  // A project that didn't open, on the start screen (E16; main sends the cause)
  "start.failed.what": {
    text: "Couldn't open {folder}.",
    slot: "errorWhat",
    note: "Start screen, under the Open button or in a recent project's row, when a project didn't open (E16); {folder} is the folder's name.",
  },
  "start.failed.noProjectJson": {
    text: "Pick a folder with a project.json file.",
    slot: "errorFix",
    note: "After 'Couldn't open {folder}.' (E16): the folder has no project.json.",
  },
  "start.failed.missing": {
    text: "Check that the folder still exists.",
    slot: "errorFix",
    note: "After 'Couldn't open {folder}.': the folder is gone.",
  },
  "start.failed.unreadable": {
    text: "Check that Kinetic can read the folder.",
    slot: "errorFix",
    note: "After 'Couldn't open {folder}.': the folder or a file in it can't be read (permissions, a link that loops).",
  },
  "start.failed.errors": {
    text: "Fix the errors that Output lists.",
    slot: "errorFix",
    note: "After 'Couldn't open {folder}.': the project's files have errors; Output lists each one.",
  },
  // The kit's own words
  "kit.dialog.close": {
    text: "Close",
    slot: "aria",
    note: "Accessible name of the X at the top right of every dialog (it has no tooltip): closes the dialog.",
  },
  "kit.toast.dismiss": {
    text: "Close",
    slot: "aria",
    note: "Accessible name of the X on a notification (it has no tooltip): closes that notification (E08).",
  },
  "kit.iconButton.named": {
    text: "{label}: {value}",
    slot: "aria",
    note: "Accessible name of a toolbar button that shows a value or a name beside its icon, and its tooltip when that name is cut: {label} is the button's name (Safe Zones, Zoom), {value} what it shows now (Reels, Fit, 100%). Change the colon or the order if your language needs to.",
  },
  "kit.tooltip.shortcut": {
    text: "{name} ({shortcut})",
    slot: "tooltip",
    note: "A tooltip that names a command and its keyboard shortcut: {name} is the command's name (Play Reverse), {shortcut} the keys (J, Ctrl+K). Change the brackets if your language writes them otherwise.",
  },
  "kit.toasts.label": {
    text: "Notifications",
    slot: "aria",
    note: "Accessible name of the region at the bottom right that holds the notifications (toasts).",
  },
  // InlineNumber's field form (the Inspector's number fields): one block, moved whole when the
  // strings file splits by area
  "kit.inlineNumber.valueText": {
    text: "{value} {unit}",
    slot: "aria",
    note: "What a screen reader says for the value of a number field with a unit: {value} is the number as shown (12.5), {unit} the unit after it (px, %, °). Change the order or the space if your language needs to.",
  },
  "kit.inlineNumber.mixed": {
    text: "Mixed",
    slot: "aria",
    note: "What a screen reader says for the value of a number field when the selected clips have different values (the field shows a dash). Typing a number sets them all.",
  },
  "sandbox-status.label": {
    text: "Sandbox off; install the .deb for full protection",
    slot: "status",
    note: "Status bar warning badge (a shield icon), tooltip and accessible name: the app runs with Chromium's sandbox off (some Linux systems block it for the AppImage). The .deb package is the Linux install that keeps it on; clicking opens the guide.",
  },
} as const satisfies Record<string, StringEntry>;
