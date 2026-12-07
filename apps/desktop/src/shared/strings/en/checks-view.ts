import type { StringEntry } from "../types.js";

/** English strings, area: Live Checks' filters and muted checks (#15; ui/panels/Checks.tsx,
    ui/checks/). Merged with the other areas in ./index.ts. */
export const checksView = {
  "checks.filter.button": {
    text: "Filter Checks",
    slot: "menu",
    note: "Icon button (a funnel) at the top right of Live Checks: opens the menu that chooses which checks the list shows. Its tooltip and accessible name.",
  },
  "checks.filter.severity": {
    text: "Severity",
    slot: "title",
    note: "Heading of a group in Live Checks' filter menu: Errors, Warnings, Suggestions.",
  },
  "checks.filter.errors": {
    text: "Errors",
    slot: "menu",
    note: "Item in Live Checks' filter menu, checked while errors are listed.",
  },
  "checks.filter.warnings": {
    text: "Warnings",
    slot: "menu",
    note: "Item in Live Checks' filter menu, checked while warnings are listed.",
  },
  "checks.filter.suggestions": {
    text: "Suggestions",
    slot: "menu",
    note: "Item in Live Checks' filter menu, checked while suggestions (advice that fails nothing) are listed.",
  },
  "checks.filter.kind": {
    text: "Checks Of",
    slot: "title",
    note: "Heading of a group in Live Checks' filter menu: what is checked (the project's data and files, its code, how the video looks).",
  },
  "checks.filter.project": {
    text: "Project Data",
    slot: "menu",
    note: "Item in Live Checks' filter menu, checked while checks of project.json and the project's files are listed.",
  },
  "checks.filter.code": {
    text: "Code",
    slot: "menu",
    note: "Item in Live Checks' filter menu, checked while checks of the components' code (builds, clips that fail to draw, fixed values) are listed.",
  },
  "checks.filter.design": {
    text: "Design",
    slot: "menu",
    note: "Item in Live Checks' filter menu, checked while checks of how the video looks and reads (such as text over a safe zone, or too little time to read it) are listed.",
  },
  "checks.filter.selectedOnly": {
    text: "Selected Clips Only",
    slot: "menu",
    note: "Item in Live Checks' filter menu, checked while only checks about the selected clips are listed.",
  },
  "checks.filter.muted": {
    text: "Muted Checks",
    slot: "menu",
    note: "Item in Live Checks' filter menu, checked while muted checks are listed too (dimmed, with the reason they were muted).",
  },
  "checks.filter.empty.title": {
    text: "No matching checks",
    slot: "emptyTitle",
    note: "Live Checks when there are checks but the filters list none of them.",
  },
  "checks.filter.empty.hint": {
    text: "Change the filters to list the others.",
    slot: "emptyHint",
    note: "Under 'No matching checks' in Live Checks: the filter menu (a funnel at the top right) chooses what is listed.",
  },
  "checks.row.mute": {
    text: "Mute for This Clip…",
    slot: "button",
    note: "Icon button (a crossed-out bell) at the end of a Live Checks row about one clip: asks why, then stops counting and listing this check for that clip. Its tooltip and accessible name.",
  },
  "checks.row.unmute": {
    text: "Unmute",
    slot: "button",
    note: "Icon button (a bell) at the end of a muted Live Checks row: counts and lists the check again for its clip. Its tooltip and accessible name.",
  },
  "checks.row.muted": {
    text: "Muted: {reason}",
    slot: "status",
    note: "Last line of a muted Live Checks row; {reason} is the user's own words for why the check doesn't apply.",
  },
  "checks.row.mutedName": {
    text: "{name}. Muted: {reason}",
    slot: "aria",
    note: "Accessible name of a muted Live Checks row: {name} is the row's usual name ('Warning: Unknown key, project.json'), {reason} the user's own words for why it was muted.",
  },
  "checks.mute.title": {
    text: "Mute Check for Clip “{clip}”",
    slot: "title",
    note: "Title of the dialog that asks why a Live Checks result doesn't apply to one clip; {clip} is the clip's id from project.json.",
  },
  "checks.mute.reason": {
    text: "Reason",
    slot: "label",
    note: "Label of the text field in the Mute Check dialog: why the check doesn't apply to the clip.",
  },
  "checks.mute.hint": {
    text: "Saved in project.json, where agents read it too.",
    slot: "description",
    note: "Under the Reason field in the Mute Check dialog: where the reason is kept and who reads it (AI agents working on the project).",
  },
  "checks.mute.noReason": {
    text: "Type why the check doesn't apply to this clip.",
    slot: "errorFix",
    note: "Under the Reason field when Mute is pressed with it empty.",
  },
  "checks.mute.mute": {
    text: "Mute",
    slot: "button",
    note: "Main button of the Mute Check dialog: saves the reason and stops counting and listing the check for the clip.",
  },
  "checks.mute.cancel": {
    text: "Cancel",
    slot: "button",
    note: "Button of the Mute Check dialog that closes it without muting.",
  },
} as const satisfies Record<string, StringEntry>;
