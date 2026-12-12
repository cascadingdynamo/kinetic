import type { StringEntry } from "../types.js";

/** English strings, area: The Preview frame number, errors as toasts, project writes, local project settings, the Edit menu, failed commands and the diagnostics folder. Merged with the other areas in ./index.ts. */
export const errorsAndWrites = {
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
  "preview.frame.formats": {
    text: "Type a frame or a time like {example}.",
    slot: "description",
    note: "Shown under the field of the command palette where Go to Frame asks for a frame (picked in the palette, or G with the Preview not on screen). {example} is an example time in the user's time format (2.33s or 00:00:02:10), the same as in the error.",
  },
  "preview.frame.range": {
    text: "of {last}",
    slot: "label",
    note: "Shown dim at the end of the command palette's frame field, after the typed frame: 120 … of 449. {last} is the project's last frame number.",
  },
  "preview.frame.invalid.fix": {
    text: "Type {first}–{last}, or a time like {example}.",
    slot: "errorFix",
    note: "Follows the error above. {first} and {last} are the project's first and last frame numbers; {example} is an example time in the user's time format (2.33s or 00:00:02:10).",
  },
  // An error shown as a toast: what failed, then what to do (copy.md, Error)
  "app.error.toast": {
    text: "{what} {fix}",
    slot: "toast",
    note: "An error in one line: a toast, a line in Live Checks, an error shown in a panel or the start screen, or what a screen reader says of it. {what} is one sentence saying what failed, {fix} one sentence saying what to do; both come from this file already translated, except that {fix} may be an error's own message from the user's code. Keep the order unless your language needs another.",
  },
  // Saving a change to the open project's project.json (shared/project-write.ts)
  "project.write.save.what": {
    text: "Couldn't save project.json.",
    slot: "errorWhat",
    note: "Error toast, first sentence, when the change that wasn't saved has no name (an Undo or Redo): project.json couldn't be written. The next sentence says why and what to do. project.json is a file name: keep it as is.",
  },
  "project.write.saveNamed.what": {
    text: "Couldn't save “{name}” to project.json.",
    slot: "errorWhat",
    note: "Error toast, first sentence: a change couldn't be written to the project's file project.json. {name}: the change as its History row names it ('Change Opacity'). The next sentence says why and what to do.",
  },
  "project.write.hasErrors.fix": {
    text: "Fix its errors, then try again.",
    slot: "errorFix",
    note: "Follows 'Couldn't save the change to project.json.': project.json can't be read as a project (not valid JSON), so Kinetic doesn't write it. A file with other errors (listed in Live Checks) can still be changed.",
  },
  "project.write.readOnly.what": {
    text: "Couldn't save project.json: it's read-only.",
    slot: "errorWhat",
    note: "Error toast, first sentence: a change couldn't be written to the project's file project.json because the file, or the project folder it is in, is read-only (no permission). project.json is a file name: keep it as is.",
  },
  "project.write.readOnly.fix": {
    text: "Changes are kept: make it writable, then choose “Retry Save”.",
    slot: "errorFix",
    note: "Follows 'Couldn't save project.json: …' (the file is read-only). The change stays on screen, marked unsaved, and is written on the next change or with the command Retry Save (its menu name, keep it the same).",
  },
  "project.write.diskFull.what": {
    text: "Couldn't save project.json: the disk is full.",
    slot: "errorWhat",
    note: "Error toast, first sentence: a change couldn't be written to the project's file project.json because the disk it is on is full. project.json is a file name: keep it as is.",
  },
  "project.write.diskFull.fix": {
    text: "Changes are kept: free some space, then choose “Retry Save”.",
    slot: "errorFix",
    note: "Follows 'Couldn't save project.json: …' (the disk is full). The change stays on screen, marked unsaved, and is written on the next change or with the command Retry Save (its menu name, keep it the same).",
  },
  "project.write.readOnlyDisk.what": {
    text: "Couldn't save project.json: the disk is read-only.",
    slot: "errorWhat",
    note: "Error toast, first sentence: a change couldn't be written to the project's file project.json because the whole disk is read-only (a locked USB stick, a read-only mount). project.json is a file name: keep it as is.",
  },
  "project.write.readOnlyDisk.fix": {
    text: "Changes are kept: make the disk writable, then choose “Retry Save”.",
    slot: "errorFix",
    note: "Follows 'Couldn't save project.json: …' (the disk is read-only). The change stays on screen, marked unsaved, and is written on the next change or with the command Retry Save (its menu name, keep it the same).",
  },
  "project.write.busy.what": {
    text: "Couldn't save project.json: another program is using it.",
    slot: "errorWhat",
    note: "Error toast, first sentence: a change couldn't be written to the project's file project.json because another program (an antivirus scanner, a sync tool) held the file through every retry. project.json is a file name: keep it as is.",
  },
  "project.write.busy.fix": {
    text: "Changes are kept: close that program, then choose “Retry Save”.",
    slot: "errorFix",
    note: "Follows 'Couldn't save project.json: …' (another program holds it). The change stays on screen, marked unsaved, and is written on the next change or with the command Retry Save (its menu name, keep it the same).",
  },
  "project.write.locked.what": {
    text: "Couldn't save project.json: another Kinetic is writing it.",
    slot: "errorWhat",
    note: "Error toast, first sentence: a change couldn't be written to the project's file project.json because another Kinetic (a second window, or the kinetic command line run by an agent) kept writing the same project for several seconds. project.json and Kinetic are names: keep them as they are.",
  },
  "project.write.locked.fix": {
    text: "Changes are kept: choose “Retry Save” once it has finished.",
    slot: "errorFix",
    note: "Follows 'Couldn't save project.json: another Kinetic is writing it.' The change stays on screen, marked unsaved, and is written on the next change or with the command Retry Save (its menu name, keep it the same).",
  },
  "project.write.gone.what": {
    text: "Couldn't save project.json: it or its folder is missing.",
    slot: "errorWhat",
    note: "Error toast, first sentence: a change couldn't be written to the project's file project.json because the file or the project folder is gone (a USB stick pulled out, the folder moved). project.json is a file name: keep it as is.",
  },
  "project.write.gone.fix": {
    text: "Changes are kept: put the project back, then choose “Retry Save”.",
    slot: "errorFix",
    note: "Follows 'Couldn't save project.json: …' (it is missing). The change stays on screen, marked unsaved, and is written on the next change or with the command Retry Save (its menu name, keep it the same).",
  },
  "project.write.ioFailed.what": {
    text: "Couldn't save project.json.",
    slot: "errorWhat",
    note: "Error toast, first sentence: a change couldn't be written to the project's file project.json because the system refused the write for another reason, named with its code in the Output panel. project.json is a file name: keep it as is.",
  },
  "project.write.ioFailed.fix": {
    text: "Changes are kept: see Output, then choose “Retry Save”.",
    slot: "errorFix",
    note: "Follows 'Couldn't save project.json: …' (another disk error; Output names it). The change stays on screen, marked unsaved, and is written on the next change or with the command Retry Save (its menu name, keep it the same).",
  },
  "project.write.failed.fix": {
    text: "Make the project folder writable, or free disk space.",
    slot: "errorFix",
    note: "Follows 'Couldn't save the change to project.json.': the write failed (no permission for the folder, a full disk). The exact cause goes to the diagnostics log.",
  },
  "project.write.prefsNotObject.fix": {
    text: "Make “prefs” in it an object, such as '{}'.",
    slot: "errorFix",
    note: "Follows 'Couldn't save the change to project.json.': the file's \"prefs\" member isn't an object. “prefs” is the name in the file and '{}' the empty object, both shown as is: don't translate them.",
  },
  "project.write.refused.what": {
    text: "Couldn't apply the change.",
    slot: "errorWhat",
    note: "An operation refused the edit. The second part gives the operation's own reason.",
  },
  "project.write.refusedNamed.what": {
    text: "Couldn't apply “{name}”.",
    slot: "errorWhat",
    note: "An operation refused the edit named {name} as in History. Its reason follows.",
  },
  "project.write.overlap.what": {
    text: "“{moved}” would overlap “{other}” on track “{track}”.",
    slot: "errorWhat",
    note: "The edit would overlap two clips. {moved} and {other} are their ids, {track} is the track name.",
  },
  "project.write.overlap.start": {
    text: "Try starting at frame {frame, number}.",
    slot: "errorFix",
    note: "The closest free start frame {frame} for the moved or added clip.",
  },
  "project.write.overlap.fix": {
    text: "Leave room for both clips on the track.",
    slot: "errorFix",
    note: "For an overlap without a single start frame to suggest, such as a ripple edit.",
  },
  "project.write.relock.what": {
    text: "Undoing “{change}” would lock track “{track}” again.",
    slot: "errorWhat",
    note: "Undo would also undo {change}, the History entry that unlocked the track named {track}. It is unlocked now.",
  },
  "project.write.relock.fix": {
    text: "Edit the clips directly instead.",
    slot: "errorFix",
    note: "The requested Undo needs the track unlocked. No changes were made.",
  },
  "project.write.refused.fix": {
    text: "See Output for the reason.",
    slot: "errorFix",
    note: "Fallback when the operation supplied no structured refusal. Output holds the technical reason.",
  },
  "project.write.trackLocked.what": {
    text: "Couldn't change the clips of track “{track}”: it is locked.",
    slot: "errorWhat",
    note: "Error toast, first sentence: a change would alter a clip on a locked track, so it was refused and nothing changed. {track}: the track's name as the Timeline shows it.",
  },
  "project.write.trackLockedNamed.what": {
    text: "Couldn't apply “{name}”: track “{track}” is locked.",
    slot: "errorWhat",
    note: "Error toast, first sentence: the change named {name} (as its History row names it, such as Move Clip) would alter a clip on a locked track, so it was refused and nothing changed. {track}: the track's name as the Timeline shows it.",
  },
  "project.write.trackLocked.fix": {
    text: "Turn off “Lock Track” on “{track}”, then try again.",
    slot: "errorFix",
    note: "Follows 'Couldn't change the clips of track …: it is locked.' Lock Track is the padlock toggle's name (its tooltip) in the track's header on the Timeline; keep it the same as that toggle's name. {track}: the track's name as the Timeline shows it.",
  },
  "project.write.upgradeFailed.fix": {
    text: "Updating it to the new format failed; see Output for the reason.",
    slot: "errorFix",
    note: "Follows 'Couldn't save the change to project.json.': the project was made by an older Kinetic, and its first change also updates the file to the current format; that update couldn't be written, so nothing was. The exact cause goes to the Output panel (in English).",
  },
  "project.write.backupFailed.what": {
    text: "Couldn't back up project.json before updating it.",
    slot: "errorWhat",
    note: "Error toast, first sentence: the project was made by an older Kinetic; before its first change updates the file to the current format, Kinetic copies it to project.json.backup, and that copy couldn't be written, so nothing was. Followed by 'Check that its folder can be written to and the disk has space.'. project.json is a file name: keep it as is.",
  },
  "project.readOnly.newer.what": {
    text: "This project is from a newer version of Kinetic.",
    slot: "errorWhat",
    note: "First sentence of the notice over the Preview while such a project is open, and of the error toast when a change to it is refused: a newer Kinetic saved it, so this version only shows it and never changes it. Followed by 'Update Kinetic to change it.'.",
  },
  "project.readOnly.newer.fix": {
    text: "Update Kinetic to change it.",
    slot: "errorFix",
    note: "Follows 'This project is from a newer version of Kinetic.': install a newer Kinetic to edit the project.",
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
    text: "Couldn't save the change: no project is open.",
    slot: "errorWhat",
    note: "Error toast, first sentence, when an unnamed change arrived after its project was closed.",
  },
  "project.write.noProjectNamed.what": {
    text: "Couldn't save “{name}”: no project is open.",
    slot: "errorWhat",
    note: "Error toast, first sentence: a change arrived after its project was closed. {name}: the change as its History row names it.",
  },
  "project.write.noProject.fix": {
    text: "Open the project, then try again.",
    slot: "errorFix",
    note: "Follows 'Couldn't save the change.'.",
  },
  // The open project's local settings, .kinetic/prefs.json (main/project-local.ts)
  "project.local.notice.damaged": {
    text: ".kinetic/prefs.json is damaged; using project defaults",
    slot: "toast",
    note: "Warning toast when a project opens: its .kinetic/prefs.json (settings kept only on this computer, such as the last safe-zone set) isn't valid. Kinetic leaves the file as it is, and this project's computer-only settings use their defaults until it is fixed; nothing else resets.",
  },
  "project.local.notice.unreadable": {
    text: "Couldn't read .kinetic/prefs.json; using project defaults",
    slot: "toast",
    note: "Warning toast when a project opens: its .kinetic/prefs.json couldn't be opened (no permission, say). This project's computer-only settings use their defaults and the file isn't written; nothing else resets.",
  },
  "project.local.save.what": {
    text: "Couldn't save .kinetic/prefs.json.",
    slot: "errorWhat",
    note: "Error, first sentence, when no setting is named: the project's local settings file wasn't saved. The next sentence says what to do.",
  },
  "project.local.saveNamed.what": {
    text: "Couldn't save {setting} to .kinetic/prefs.json.",
    slot: "errorWhat",
    note: "Error, first sentence: a setting kept only on this computer for this project wasn't saved. {setting}: the setting's name as Settings shows it. The next sentence says what to do.",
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
  // Settings' own undo, in the Settings window (plan Task 6)
  "command.settings.undo": {
    text: "Undo Setting Change",
    slot: "menu",
    note: "Command (Ctrl+Z in the Settings window): takes back the last setting change made in Settings.",
  },
  "command.settings.redo": {
    text: "Redo Setting Change",
    slot: "menu",
    note: "Command (Ctrl+Shift+Z in the Settings window): puts back the last setting change Undo took back.",
  },
  "command.history.undoOthers": {
    text: "Undo Agent Change",
    slot: "menu",
    note: "Edit menu item and command (Ctrl+Alt+Z): takes back the last change by an AI agent to the project. Saves of project.json by other programs count as agents' changes here. Plain Undo (Ctrl+Z) takes back only the user's own changes.",
  },
  "command.history.redoOthers": {
    text: "Redo Agent Change",
    slot: "menu",
    note: "Edit menu item and command (Ctrl+Alt+Shift+Z): makes the agent's change (or another program's save) that 'Undo Agent Change' took back again.",
  },
  "project.unsaved.quit.title": {
    text: "Quit without saving changes?",
    slot: "confirm",
    note: "Title of the question when the user quits (or closes the window) while changes couldn't be saved to project.json (a full or read-only disk, a busy file, a missing folder).",
  },
  "project.unsaved.close.title": {
    text: "Close without saving changes?",
    slot: "confirm",
    note: "Title of the question when the user closes the project, or opens another one, while changes couldn't be saved to project.json (a full or read-only disk, a busy file, a missing folder).",
  },
  "project.unsaved.body": {
    text: "{count, plural, one {# change isn't in project.json. To keep it, choose “Cancel”, then “Retry Save”.} other {# changes aren't in project.json. To keep them, choose “Cancel”, then “Retry Save”.}}",
    slot: "description",
    note: "Line under 'Quit without saving changes?' and 'Close without saving changes?'. {count}: how many changes are unsaved. Retry Save is the command's menu name: keep the two the same.",
  },
  "project.unsaved.codeBody": {
    text: "{files, plural, one {Your typing in {file} isn't in the file.} other {Your typing in # code files isn't in them.}}",
    slot: "description",
    note: "Line under 'Quit without saving changes?' and 'Close without saving changes?' when the only changes not saved are typing in the Code Editor whose save was refused (a full or read-only disk, a locked file, another program changed the file). {files}: how many files; {file}: the file's name (one file), like Title.ts.",
  },
  "project.unsaved.bothBody": {
    text: "{count, plural, one {# change isn't in project.json} other {# changes aren't in project.json}}, and {files, plural, one {your typing in {file} isn't in the file.} other {your typing in # code files isn't in them.}}",
    slot: "description",
    note: "Line under 'Quit without saving changes?' and 'Close without saving changes?' when both project changes and Code Editor typing couldn't be saved. {count}: the project changes; {files}: how many code files; {file}: the file's name (one file), like Title.ts.",
  },
  "project.unsaved.quit.action": {
    text: "Quit Without Saving",
    slot: "button",
    note: "Danger button of 'Quit without saving changes?': drops the unsaved changes and quits. Next to Cancel.",
  },
  "project.unsaved.close.action": {
    text: "Close Without Saving",
    slot: "button",
    note: "Danger button of 'Close without saving changes?': drops the unsaved changes and closes the project (or opens the other one). Next to Cancel.",
  },
  // Failed commands and the diagnostics folder (command-errors.ts, shell/CrashDialog.tsx)
  "app.internalError.what": {
    text: "Internal error.",
    slot: "errorWhat",
    note: "Warning toast, first sentence, when a command failed inside Kinetic (not the user's project). The next sentence says where the details are.",
  },
  "app.internalError.fix": {
    text: "Choose “Show Diagnostics Folder” for the details.",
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
  "history.code.capped": {
    text: "{count, plural, one {# older code change can no longer be undone} other {# older code changes can no longer be undone}}: the history keeps at most {mib, number} MB of code text",
    slot: "console",
    note: "Output line when the undo history drops its oldest changes to code files, to stay under its size limit. {count} is how many changes can't be undone any more; {mib} is the limit in megabytes (like 64).",
  },
} as const satisfies Record<string, StringEntry>;
