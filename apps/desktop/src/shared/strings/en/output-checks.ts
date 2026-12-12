import type { StringEntry } from "../types.js";

/** English strings, area: Output panel, Live Checks, opening a file in the editor, project open failures, the kit. Merged with the other areas in ./index.ts. */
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
  // The kit's own words
  "kit.dialog.close": {
    text: "Close",
    slot: "aria",
    note: "Accessible name of the X at the top right of every dialog (it has no tooltip): closes the dialog.",
  },
  "kit.search.clear": {
    text: "Clear Search",
    slot: "aria",
    note: "Accessible name of the X inside a search field (Settings, New Project's templates): empties the field, so everything shows again.",
  },
  "kit.confirm.cancel": {
    text: "Cancel",
    slot: "button",
    note: "Button in every confirmation dialog, next to the action's own button: closes the dialog and changes nothing. It has the focus first.",
  },
  "kit.confirm.dontAsk": {
    text: "Don't Ask Again",
    slot: "label",
    note: "Checkbox, unticked, in a confirmation dialog for an action that can be undone: ticking it and choosing the action stops that question; a setting in Settings turns it back on.",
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
  // InlineNumber's field form (the Inspector's number fields)
  "kit.inlineNumber.valueText": {
    text: "{value} {unit}",
    slot: "aria",
    note: "What a screen reader says for the value of a number field with a unit: {value} is the number as shown (12.5), {unit} the unit after it (px, %, °). Change the order or the space if your language needs to.",
  },
  "kit.scrubber.in": {
    text: "In Point",
    slot: "aria",
    note: "Accessible name of the in point's handle on a time ruler (the bracket where the range starts). Arrows move it a frame.",
  },
  "kit.scrubber.out": {
    text: "Out Point",
    slot: "aria",
    note: "Accessible name of the out point's handle on a time ruler (the bracket where the range ends). Arrows move it a frame.",
  },
  // ColorField and KeyButton (the Inspector's color rows and keyframe diamonds)
  "kit.colorField.pick": {
    text: "Pick Color",
    slot: "aria",
    note: "Accessible name of a color field's swatch (the square showing the color): opens the system color picker.",
  },
  "kit.colorField.hex": {
    text: "Hex Color",
    slot: "aria",
    note: "Accessible name of the box beside a color swatch where the color's hex code (#ff6a4d) is typed.",
  },
  "kit.colorField.alpha": {
    text: "Alpha",
    slot: "label",
    note: "Name before the number box that sets how see-through a color is (0% clear, 100% solid). Shown beside the unit %.",
  },
  "kit.colorField.alphaUnit": {
    text: "%",
    slot: "label",
    note: "Unit after a color's alpha value.",
  },
  "kit.colorField.alphaWhat": {
    text: "Not a number.",
    slot: "errorWhat",
    note: "Under a color field when the alpha box holds text that is not a number.",
  },
  "kit.colorField.alphaFix": {
    text: "Type 0 to 100.",
    slot: "errorFix",
    note: "After 'Not a number.' for a color's alpha: the range it takes, in percent.",
  },
  "kit.colorField.hexWhat": {
    text: "Not a color.",
    slot: "errorWhat",
    note: "Under a color field when the typed hex code is not a color.",
  },
  "kit.colorField.hexFix": {
    text: "Type 6 digits, like #ff6a4d.",
    slot: "errorFix",
    note: "After 'Not a color.': the hex form that works (# and six digits; the # may be left out). Keep the example code as it is.",
  },
  "kit.keyButton.label": {
    text: "Keyframe",
    slot: "aria",
    note: "Accessible name and tooltip of the diamond button beside a property: adds a keyframe at the playhead, or removes the one under it. Whether the property has one here is its pressed state, and its easing is read as its description.",
  },
  "kit.keyButton.between": {
    text: "Between Keyframes",
    slot: "aria",
    note: "Description read after the keyframe diamond's name when the playhead sits between two keyframes of the property (the diamond is not pressed).",
  },
  "kit.keyButton.linear": {
    text: "Linear",
    slot: "aria",
    note: "Easing name: the value changes at a steady rate from one keyframe to the next. Read as the keyframe diamond's description when the playhead is on a keyframe.",
  },
  "kit.keyButton.eased": {
    text: "Eased",
    slot: "aria",
    note: "Easing name: the value speeds up and slows down between keyframes. Read as the keyframe diamond's description when the playhead is on a keyframe.",
  },
  "kit.keyButton.hold": {
    text: "Hold",
    slot: "aria",
    note: "Easing name: the value stays put until the next keyframe, then jumps. Read as the keyframe diamond's description when the playhead is on a keyframe.",
  },
  "kit.keyButton.custom": {
    text: "Custom",
    slot: "aria",
    note: "Easing name: a curve the user shaped. Read as the keyframe diamond's description when the playhead is on a keyframe.",
  },
  "kit.keyButton.prevFrame": {
    text: "Previous Keyframe, Frame {frame}",
    slot: "aria",
    note: "Accessible name and tooltip for the previous keyframe arrow. {frame} is its destination in project frames.",
  },
  "kit.keyButton.nextFrame": {
    text: "Next Keyframe, Frame {frame}",
    slot: "aria",
    note: "Accessible name and tooltip for the next keyframe arrow. {frame} is its destination in project frames.",
  },
  "kit.keyButton.prev": {
    text: "Previous Keyframe",
    slot: "aria",
    note: "Accessible name and tooltip of the arrow beside the keyframe diamond: moves the playhead to the property's previous keyframe.",
  },
  "kit.keyButton.next": {
    text: "Next Keyframe",
    slot: "aria",
    note: "Accessible name and tooltip of the arrow beside the keyframe diamond: moves the playhead to the property's next keyframe.",
  },
  "kit.mixed": {
    text: "Mixed",
    slot: "aria",
    note: "What a screen reader says for a field when the selected clips have different values there (the field shows a dash): a number field's value, a text box's, a list's or a color's description. Typing or choosing a value sets them all.",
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
