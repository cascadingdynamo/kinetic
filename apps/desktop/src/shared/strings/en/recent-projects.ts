import type { StringEntry } from "../types.js";

/** Recent project shortcuts and recovery when a folder cannot be opened. */
export const recentProjects = {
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
  "start.recent.missing": {
    text: "Missing",
    slot: "status",
    note: "Badge on a recent project whose folder was not found. Keep short.",
  },
  "start.recent.removeFolder": {
    text: "Remove {folder} from Recents",
    slot: "aria",
    note: "Name and tooltip of the X beside a recent project. {folder} is the full path. Only the shortcut goes away.",
  },
  "start.recent.removeFailed": {
    text: "Couldn't remove the project from the recent list",
    slot: "toast",
    note: "The list of recent project shortcuts could not be saved.",
  },
  "start.recent.recovery": {
    text: "Open Recent Project",
    slot: "title",
    note: "Dialog shown when Kinetic cannot reopen a project from Recents.",
  },
  "start.recent.remove": {
    text: "Remove from Recents",
    slot: "button",
    note: "Forget the shortcut to the original folder. Does not delete files.",
  },
  "start.recent.retry": {
    text: "Try Again",
    slot: "button",
    note: "Retry the original folder, for example after connecting a drive.",
  },
  "start.recent.locate": {
    text: "Locate Folder…",
    slot: "button",
    note: "Pick a project folder to reopen in place of the saved path.",
  },
  "start.recent.output": {
    text: "Show Output",
    slot: "button",
    note: "Show the error details in Output from the recent project dialog.",
  },
  "start.recent.original": {
    text: "Original Folder",
    slot: "label",
    note: "Identifies the unchanged saved path after a replacement did not open.",
  },
} as const satisfies Record<string, StringEntry>;
