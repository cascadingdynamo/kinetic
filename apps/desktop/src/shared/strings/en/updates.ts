import type { StringEntry } from "../types.js";

/** Checks for newer releases of Kinetic: the badge, and the answer to a check the user asked for. */
export const updates = {
  "updates.available": {
    text: "Verified release {version} is available",
    slot: "status",
    note: "Tooltip and accessible name of the status bar's update badge. {version} is the newer release, such as 0.60.0.",
  },
  "updates.found": {
    text: "Verified release {version} is available",
    slot: "toast",
    note: "Answer to Check for Updates when there is a newer release. {version} is that release, such as 0.60.0.",
  },
  "updates.current": {
    text: "No newer verified release found",
    slot: "toast",
    note: "Answer to Check for Updates when GitHub lists no newer release. Don't say 'up to date': Kinetic can't know that. 'Verified' is about the release, never the download.",
  },
  "updates.failed": {
    text: "Couldn't check for updates; try again later",
    slot: "toast",
    note: "Answer to Check for Updates when there is no connection, GitHub asks to wait, or the release isn't ready or can't be verified.",
  },
  "updates.unsupported": {
    text: "This copy of Kinetic can't check for updates",
    slot: "toast",
    note: "Answer to Check for Updates in a copy that isn't a released package, such as a development build.",
  },
  "settings.section.updates": {
    text: "Updates",
    slot: "title",
    note: "Settings window, App tab: section about checks for new releases of Kinetic.",
  },
  "settings.updates.automatic.title": {
    text: "Automatic Update Checks",
    slot: "label",
    note: "Settings row label: whether Kinetic looks for new releases in the background on this computer.",
  },
  "settings.updates.automatic.notify": {
    text: "Notify",
    slot: "label",
    note: "Choice of Automatic Update Checks: look once a day and show a badge when a newer release is available.",
  },
  "settings.updates.automatic.off": {
    text: "Off",
    slot: "label",
    note: "Choice of Automatic Update Checks: never look for new releases in the background.",
  },
} as const satisfies Record<string, StringEntry>;
