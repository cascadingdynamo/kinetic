import type { StringEntry } from "../types.js";

/** English strings, area: Settings import and export, in-tree extensions. Merged with the other areas in ./index.ts. */
export const transferExtensions = {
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
    text: "Settings imported; they revert on restart",
    slot: "toast",
    note: "Warning toast after an import while the settings file couldn't be read at start: the imported settings are in use now but are not written to disk. It has an Undo button.",
  },
  "settings.import.partial": {
    text: "{count, plural, one {Settings imported; # skipped, see Output} other {Settings imported; # skipped, see Output}}",
    slot: "toast",
    note: "Toast after an import where some settings in the file were not used (set on each computer, or a value this version can't use). {count}: how many were skipped; each one and why is a line in the Output panel. It has an Undo button.",
  },
  "settings.import.none": {
    text: "No settings imported; see Output",
    slot: "toast",
    note: "Warning toast: the chosen file held no setting that could be imported; the Output panel says why for each.",
  },
  "settings.import.nothing": {
    text: "Nothing to import: your settings already match the file",
    slot: "toast",
    note: "Toast, or the Settings dialog's footer, after Import Settings when every setting in the chosen file already has the value it holds now. Nothing was written; there is no Undo.",
  },
  "settings.import.undo": {
    text: "Undo",
    slot: "button",
    note: "Button on the 'Settings imported' toast: puts every setting the import changed back as it was.",
  },
  "settings.import.undonePartly": {
    text: "{count, plural, one {Import undone, except # setting you changed since} other {Import undone, except # settings you changed since}}",
    slot: "toast",
    note: "Toast after Undo on 'Settings imported' when some of the imported settings were changed again after the import: those keep their newer value (each is listed in Output), the rest are back as they were. {count}: how many kept their newer value.",
  },
  "settings.import.undone": {
    text: "Import undone",
    slot: "toast",
    note: "Toast after Undo on 'Settings imported': the settings are back as they were before the import.",
  },
  "settings.import.tooLarge.what": {
    text: "The chosen file is too large to be a settings file.",
    slot: "errorWhat",
    note: "Error toast, first sentence: the file chosen to import is over 1 MB, so it isn't read. Nothing changed.",
  },
  "settings.import.tooLargeNamed.what": {
    text: "{file} is too large to be a settings file.",
    slot: "errorWhat",
    note: "Error toast, first sentence: the file chosen to import is over 1 MB, so it isn't read. {file}: its name. Nothing changed.",
  },
  "settings.import.tooMany.what": {
    text: "The chosen file holds too many settings to import.",
    slot: "errorWhat",
    note: "Error toast, first sentence: the file chosen to import holds over 1000 settings, more than any file Kinetic writes, so none is imported. Nothing changed.",
  },
  "settings.import.tooManyNamed.what": {
    text: "{file} holds too many settings to import.",
    slot: "errorWhat",
    note: "Error toast, first sentence: the file chosen to import holds over 1000 settings, more than any file Kinetic writes, so none is imported. {file}: its name. Nothing changed.",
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
    text: "“{extension}” didn't start; see Output",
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
} as const satisfies Record<string, StringEntry>;
