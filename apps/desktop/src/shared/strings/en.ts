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
    text: "Couldn't save Layout Presets.",
    slot: "errorWhat",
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
} as const satisfies Record<string, StringEntry>;
