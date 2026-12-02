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
  "settings.appearance.language.en": {
    text: "English",
    slot: "label",
    note: "Option in the Language list: English. Each language is named in itself.",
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
} as const satisfies Record<string, StringEntry>;
