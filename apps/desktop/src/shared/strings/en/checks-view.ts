import type { StringEntry } from "../types.js";

/** English strings, area: Live Checks' filters and muted checks (#15; ui/panels/Checks.tsx,
    ui/checks/). Merged with the other areas in ./index.ts. */
export const checksView = {
  "checks.row.retryComponent": {
    text: "Try {component} Again",
    slot: "aria",
    note: "Button beside a clip disabled after a crash. Retries all uses of the same component.",
  },
  "checks.row.retry": {
    text: "Try {clip} Again in Preview",
    slot: "aria",
    note: "Button beside a clip that took too long to draw. clip is its id.",
  },
  "checks.row.retrying": {
    text: "Trying again in Preview",
    slot: "description",
    note: "Why the button is unavailable while Preview draws the clip again.",
  },
  "checks.row.find": {
    text: "Find “{file}”…",
    slot: "menu",
    note: "Icon button (a magnifying glass) at the end of a Live Checks row about a missing file, and over that file's badge in the Assets panel: asks for the file in the system's file dialog. Its tooltip and accessible name. {file}: the missing file's name, such as logo.png.",
  },
  "checks.filter.button": {
    text: "Filter Checks",
    slot: "menu",
    note: "Icon button (a funnel) at the top right of Live Checks: opens the menu that chooses which checks the list shows. Its tooltip and accessible name.",
  },
  "checks.filter.narrowed": {
    text: "The filters hide checks the counts include.",
    slot: "description",
    note: "Read by screen readers as the description of Live Checks' filter button (a funnel) while a filter hides rows; the funnel is tinted then. The counts beside it always count every check.",
  },
  "checks.filter.listed": {
    text: "{count, plural, =0 {No checks listed} one {# check listed} other {# checks listed}}",
    slot: "status",
    note: "Said by screen readers (not shown) after a filter of Live Checks changes: how many rows the list shows now.",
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
    text: "Kind",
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
  "checks.row.muteClip": {
    text: "Mute “{check}” for “{clip}”…",
    slot: "menu",
    note: "Icon button (a crossed-out bell) at the end of a Live Checks row about one clip: asks why, then stops counting and listing the check for that clip. Its tooltip and accessible name; the dialog it opens has the same words without the ellipsis. {check} is the check's name (such as Unknown key), {clip} the clip's id.",
  },
  "checks.row.muteFile": {
    text: "Mute “{check}” for “{file}”…",
    slot: "menu",
    note: "Icon button (a crossed-out bell) at the end of a Live Checks suggestion about a component file: asks why, then stops counting and listing the suggestion for that file. {check} is the check's name (such as Fixed value in draw), {file} the file from the project folder (components/Title.ts).",
  },
  "checks.row.unmuteClip": {
    text: "Unmute “{check}” for “{clip}”",
    slot: "aria",
    note: "Icon button (a bell) at the end of a muted Live Checks row about one clip: counts and lists the check again. Its tooltip and accessible name; {check} is the check's name (such as Unknown key), {clip} the clip's id.",
  },
  "checks.row.unmuteFile": {
    text: "Unmute “{check}” for “{file}”",
    slot: "aria",
    note: "Icon button (a bell) at the end of a muted Live Checks suggestion about a component file: counts and lists it again. {check} is the check's name (such as Fixed value in draw), {file} the file from the project folder.",
  },
  "checks.row.unmuteUntitledClip": {
    text: "Unmute Check for “{clip}”",
    slot: "aria",
    note: "As 'Unmute “{check}” for “{clip}”', for a check whose extension gives it no name (or is not installed); {clip} is the clip's id.",
  },
  "checks.row.unmuteUntitledFile": {
    text: "Unmute Check for “{file}”",
    slot: "aria",
    note: "As 'Unmute “{check}” for “{file}”', for a check whose extension gives it no name (or is not installed); {file} is the file from the project folder.",
  },
  "checks.row.unmuteMissing": {
    text: "Unmute Checks for Clip “{clip}”",
    slot: "aria",
    note: "Icon button (a bell) on the Live Checks warning about checks muted for a clip that is not in the project (a hand edit of project.json): takes those entries out. {clip} is the missing clip's id.",
  },
  "checks.row.idle": {
    text: "Muted",
    slot: "status",
    note: "Tooltip and hidden word of the badge (a crossed-out bell) on a muted Live Checks row whose check reports nothing now: it has no severity of its own to show.",
  },
  "checks.idle.clip": {
    text: "“{check}” finds nothing on clip “{clip}”",
    slot: "status",
    note: "Message of a muted Live Checks row (listed with Muted Checks on) whose check reports nothing for its clip; if it does again, it stays muted. {check} is the check's name (such as Unknown key), {clip} the clip's id.",
  },
  "checks.idle.file": {
    text: "“{check}” finds nothing in {file}",
    slot: "status",
    note: "Message of a muted Live Checks row (listed with Muted Checks on) whose check reports nothing for its component file. {check} is the check's name (such as Fixed value in draw), {file} the file from the project folder.",
  },
  "checks.idle.clipUntitled": {
    text: "The muted check finds nothing on clip “{clip}”",
    slot: "status",
    note: "As '“{check}” finds nothing on clip “{clip}”', for a check whose extension gives it no name (or is not installed); {clip} is the clip's id.",
  },
  "checks.idle.fileUntitled": {
    text: "The muted check finds nothing in {file}",
    slot: "status",
    note: "As '“{check}” finds nothing in {file}', for a check whose extension gives it no name (or is not installed); {file} is the file from the project folder.",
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
  "checks.mute.titleClip": {
    text: "Mute “{check}” for “{clip}”",
    slot: "title",
    note: "Title of the dialog that asks why a Live Checks result doesn't apply to one clip (the row's mute button without its ellipsis); {check} is the check's name (such as Unknown key), {clip} the clip's id from project.json.",
  },
  "checks.mute.titleFile": {
    text: "Mute “{check}” for “{file}”",
    slot: "title",
    note: "Title of the dialog that asks why a Live Checks suggestion doesn't apply to one component file; {check} is the check's name (such as Fixed value in draw), {file} the file from the project folder.",
  },
  "checks.mute.reason": {
    text: "Reason",
    slot: "label",
    note: "Label of the text field in the Mute dialog: why the check doesn't apply to the clip or component file.",
  },
  "checks.mute.hint": {
    text: "Saved in project.json, where agents read it too.",
    slot: "description",
    note: "Under the Reason field in the Mute dialog: where the reason is kept and who reads it (AI agents working on the project).",
  },
  "checks.mute.noReason": {
    text: "Type why the check doesn't apply.",
    slot: "errorFix",
    note: "Under the Reason field of the Mute dialog when Mute is pressed with it empty.",
  },
  "checks.mute.mute": {
    text: "Mute",
    slot: "button",
    note: "Main button of the Mute dialog: saves the reason and stops counting and listing the check for the clip or component file.",
  },
  "checks.mute.cancel": {
    text: "Cancel",
    slot: "button",
    note: "Button of the Mute dialog that closes it without muting.",
  },
} as const satisfies Record<string, StringEntry>;
