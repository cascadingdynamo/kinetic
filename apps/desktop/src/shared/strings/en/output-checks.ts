import type { StringEntry } from "../types.js";

/** English strings, area: Output panel, Live Checks, opening a file in the editor, status badges. Merged with the other areas in ./index.ts. */
export const outputChecks = {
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
  "checks.severity.suggestion": {
    text: "Suggestion",
    slot: "status",
    note: "Tooltip and hidden word of the badge on a Live Checks row that is a suggestion: advice that fails nothing, such as making a fixed value in a component's code a prop.",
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
  "checks.summary.suggestions": {
    text: "{suggestions, plural, one {# suggestion} other {# suggestions}}",
    slot: "status",
    note: "As above, when nothing fails but there are suggestions (advice, such as making a fixed value a prop); {suggestions} is how many.",
  },
  "checks.summary.errorsSuggestions": {
    text: "{errors, plural, one {# error} other {# errors}}, {suggestions, plural, one {# suggestion} other {# suggestions}}",
    slot: "status",
    note: "As above, with errors and suggestions; {errors} and {suggestions} are how many of each.",
  },
  "checks.summary.warningsSuggestions": {
    text: "{warnings, plural, one {# warning} other {# warnings}}, {suggestions, plural, one {# suggestion} other {# suggestions}}",
    slot: "status",
    note: "As above, with warnings and suggestions; {warnings} and {suggestions} are how many of each.",
  },
  "checks.summary.all": {
    text: "{errors, plural, one {# error} other {# errors}}, {warnings, plural, one {# warning} other {# warnings}}, {suggestions, plural, one {# suggestion} other {# suggestions}}",
    slot: "status",
    note: "As above, with errors, warnings and suggestions; {errors}, {warnings} and {suggestions} are how many of each.",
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
    note: "Accessible name of a Live Checks row that opens its file: {severity} is Error, Warning or Suggestion (translated here), {message} the check's own text (from the project's code or files). Change the colon or the order if your language needs to.",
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
    note: "Where a clip failed, under its message in Live Checks; {component} is the component's name (Rectangle, or a project component's own), {frame} the frame number.",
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
  "editor.notFound.what": {
    text: "Couldn't find the editor ({command}).",
    slot: "errorWhat",
    note: "Toast when the program the editor command names doesn't exist (E18); {command} is that program (kate, code).",
  },
  "editor.notStarted.what": {
    text: "Couldn't start the editor ({command}).",
    slot: "errorWhat",
    note: "Toast when the program the editor command names exists but didn't run (E18); {command} is that program (kate, code).",
  },
  "editor.badCommand.what": {
    text: "Editor Command isn't valid.",
    slot: "errorWhat",
    note: "Toast when the editor command in Settings can't be read (it is empty or has a quote that is never closed).",
  },
  "editor.command.fix": {
    text: "Check Editor Command in Settings.",
    slot: "errorFix",
    note: "After an editor that wasn't found or didn't start, or a command that isn't valid (E18).",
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
  "sandbox-status.label": {
    text: "Sandbox off: the window runs unconfined; install the .deb to turn it on",
    slot: "status",
    note: "Status bar warning badge (a shield icon), tooltip and accessible name: the app runs with Chromium's sandbox off (some Linux systems block it for the AppImage). The .deb package is the Linux install that keeps it on; clicking opens the guide.",
  },
  "unsaved.status.label": {
    text: "{count, plural, one {# change isn't saved to project.json} other {# changes aren't saved to project.json}}",
    slot: "status",
    note: "Status bar badge (a floppy disk icon, after the read-only lock's place), tooltip and accessible name of the button, while changes on screen couldn't be saved to project.json (a full or read-only disk, a busy file, a missing folder). {count}: how many. Clicking it runs the command Retry Save, as the check count opens Live Checks. The window title says '(Not Saved)' meanwhile.",
  },
  "read-only-status.label": {
    text: "Read-only: this project is from a newer version of Kinetic",
    slot: "status",
    note: "Status bar badge (a lock icon, beside the sandbox shield when that shows, left of the check count), tooltip and accessible name, while the open project was saved by a newer Kinetic: this version shows it but never changes it. The same state is in the window title ('(Read-Only)') and the notice over the Preview.",
  },
} as const satisfies Record<string, StringEntry>;
