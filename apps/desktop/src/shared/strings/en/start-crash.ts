import type { StringEntry } from "../types.js";

/** English strings, area: Failed commands, the start screen, dropping a folder, the crash dialog and report viewer. Merged with the other areas in ./index.ts. */
export const startCrash = {
  // Failed commands and the diagnostics folder (command-errors.ts, shell/CrashDialog.tsx)
  "app.internalError.what": {
    text: "Internal error.",
    slot: "errorWhat",
    note: "Warning toast, first sentence, when a command failed inside Kinetic (not the user's project). The next sentence says where the details are.",
  },
  "app.internalError.fix": {
    text: "Details are in the diagnostics folder.",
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
  // The start screen and dropping a folder (shell/StartScreen.tsx, shell/FileDropOverlay.tsx)
  "start.title": {
    text: "Open a Project",
    slot: "title",
    note: "Heading of the start screen, shown while no project is open.",
  },
  "start.body": {
    text: "A project is a folder with a project.json file. Pick one, or drop it anywhere in this window.",
    slot: "description",
    note: "Start screen, under the heading. project.json is a file name: never translated.",
  },
  "start.new": {
    text: "New Project…",
    slot: "button",
    note: "Start screen's main button (Ctrl+N): opens the dialog that makes a new project from a template. Same words as the File menu command.",
  },
  "start.open": {
    text: "Open Project…",
    slot: "button",
    note: "Start screen's second button (Ctrl+O), and the button under 'No project open' in the Preview: asks for a project folder, then opens it.",
  },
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
  "drop.title": {
    text: "Open Project",
    slot: "title",
    note: "Large overlay while a folder is dragged over the window.",
  },
  "drop.body": {
    text: "Release to open this folder.",
    slot: "description",
    note: "Overlay under 'Open Project' while a folder is dragged over the window.",
  },
  "drop.announce": {
    text: "Release to open this project folder.",
    slot: "description",
    note: "Read by screen readers when a folder is dragged over the window (the overlay says 'Open Project').",
  },
  "drop.several.what": {
    text: "Can't open several items.",
    slot: "errorWhat",
    note: "Warning toast, first sentence, after several files or folders were dropped on the window.",
  },
  "drop.several.fix": {
    text: "Drop one project folder.",
    slot: "errorFix",
    note: "Follows 'Can't open several items.'",
  },
  "drop.file.what": {
    text: "That's a file.",
    slot: "errorWhat",
    note: "Warning toast, first sentence, after a file (not a folder) was dropped on the window.",
  },
  "drop.file.fix": {
    text: "Drop the project folder instead.",
    slot: "errorFix",
    note: "Follows 'That's a file.'",
  },
  "drop.path.what": {
    text: "Couldn't read that folder's location.",
    slot: "errorWhat",
    note: "Error toast, first sentence, when the dropped folder's path couldn't be read.",
  },
  "drop.path.fix": {
    text: "Use Open Project instead.",
    slot: "errorFix",
    note: "Follows 'Couldn't read that folder's location.': Open Project is the File menu item (Ctrl+O).",
  },
  // The crash dialog and the crash report viewer (shell/CrashDialog.tsx, shell/ReportViewer.tsx). The copied report stays English.
  "crash.title": {
    text: "Kinetic Quit Unexpectedly",
    slot: "title",
    note: "Title of the dialog at launch when the last session didn't end normally.",
  },
  "crash.saved": {
    text: "Kinetic saved a report on this computer. Nothing was sent anywhere.",
    slot: "description",
    note: "Crash dialog text when a crash report was saved.",
  },
  "crash.notSaved": {
    text: "Kinetic didn't get to save a report. It may have been stopped from outside.",
    slot: "description",
    note: "Crash dialog text when no report was saved (the app was killed, say).",
  },
  "crash.notReopened": {
    text: "It didn't reopen {project} on its own, in case that caused this.",
    slot: "description",
    note: "Crash dialog note; {project} is the folder name of the project that was open.",
  },
  "crash.viewReport": {
    text: "View Report",
    slot: "button",
    note: "Crash dialog button: opens the crash report viewer.",
  },
  "crash.reopen": {
    text: "Reopen {project}",
    slot: "button",
    note: "Crash dialog button: opens the project that was open; {project} is its folder name.",
  },
  "crash.dismiss": {
    text: "Dismiss",
    slot: "button",
    note: "Crash dialog's main button: closes it.",
  },
  "report.title": {
    text: "Crash Report",
    slot: "title",
    note: "Title of the crash report viewer.",
  },
  "report.includeOutput": {
    text: "Include Output Log",
    slot: "label",
    note: "Checkbox in the crash report viewer: copy the Output lines of that run with the report.",
  },
  "report.includeOutput.none": {
    text: "This report has no Output log.",
    slot: "tooltip",
    note: "Tooltip of the grayed Include Output Log checkbox: the report has no Output lines.",
  },
  "report.includeSystem": {
    text: "Include System Info",
    slot: "label",
    note: "Checkbox in the crash report viewer: copy the system facts (OS, graphics, runtime versions) with the report.",
  },
  "report.includeSystem.hint": {
    text: "OS, graphics and runtime versions",
    slot: "tooltip",
    note: "Tooltip of Include System Info: what the system facts are.",
  },
  "report.copy": {
    text: "Copy as Text",
    slot: "button",
    note: "Crash report viewer button: copies the report, as plain text, to the clipboard.",
  },
  "report.close": {
    text: "Close",
    slot: "button",
    note: "Crash report viewer's main button.",
  },
  "report.loading": {
    text: "Loading",
    slot: "status",
    note: "Crash report viewer while the report is read.",
  },
  "report.unreadable.what": {
    text: "Couldn't read this report.",
    slot: "errorWhat",
    note: "Crash report viewer, first sentence, when the report file couldn't be read.",
  },
  "report.unreadable.fix": {
    text: "It may have been deleted.",
    slot: "errorFix",
    note: "Follows 'Couldn't read this report.'",
  },
  "report.copied": {
    text: "Report copied",
    slot: "toast",
    note: "Toast after the crash report was copied.",
  },
  "report.copyFailed": {
    text: "Couldn't copy the report",
    slot: "toast",
    note: "Error toast when the crash report couldn't be copied.",
  },
  "report.section.what": {
    text: "What Happened",
    slot: "title",
    note: "Crash report viewer section: the error message, when and where.",
  },
  "report.section.stack": {
    text: "Stack",
    slot: "title",
    note: "Crash report viewer section: the error's stack trace.",
  },
  "report.section.setup": {
    text: "System",
    slot: "title",
    note: "Crash report viewer section: the app's version, the OS and the runtime versions.",
  },
  "report.section.edits": {
    text: "Recent Edits",
    slot: "title",
    note: "Crash report viewer section: the last edits before the crash.",
  },
  "report.section.output": {
    text: "Output of That Run",
    slot: "title",
    note: "Crash report viewer section: the Output panel's lines of the session that crashed.",
  },
  "report.section.log": {
    text: "Recent Log",
    slot: "title",
    note: "Crash report viewer section: the diagnostics log's last lines.",
  },
  "report.stack": {
    text: "Stack Trace",
    slot: "aria",
    note: "Accessible name of the scrolling box with the stack trace.",
  },
  "report.edits": {
    text: "Recent Edits",
    slot: "aria",
    note: "Accessible name of the scrolling box with the recent edits.",
  },
  "report.outputLines": {
    text: "Output Lines",
    slot: "aria",
    note: "Accessible name of the scrolling box with the Output lines.",
  },
  "report.logLines": {
    text: "Recent Log Lines",
    slot: "aria",
    note: "Accessible name of the scrolling box with the diagnostics log lines.",
  },
  "report.none.edits": {
    text: "No edits before this",
    slot: "emptyTitle",
    note: "Recent Edits section when nothing was edited before the crash.",
  },
  "report.none.output": {
    text: "Output was empty",
    slot: "emptyTitle",
    note: "Output section when the Output panel had no lines.",
  },
  "report.none.log": {
    text: "Nothing was logged",
    slot: "emptyTitle",
    note: "Recent Log section when the log had no lines.",
  },
  "report.fact.when": {
    text: "When",
    slot: "label",
    note: "Crash report viewer, a fact's name; its value is the date and time of the crash.",
  },
  "report.fact.kind": {
    text: "Kind",
    slot: "label",
    note: "Crash report viewer, a fact's name; its value is what kind of failure.",
  },
  "report.fact.where": {
    text: "Where",
    slot: "label",
    note: "Crash report viewer, a fact's name; its value is which part of Kinetic failed.",
  },
  "report.fact.kinetic": {
    text: "Kinetic",
    slot: "label",
    note: "Crash report viewer, a fact's name; its value is Kinetic's version (product name, usually not translated).",
  },
  "report.fact.system": {
    text: "System",
    slot: "label",
    note: "Crash report viewer, a fact's name; its value is the operating system and processor.",
  },
  "report.fact.electron": {
    text: "Electron",
    slot: "label",
    note: "Crash report viewer, a fact's name; its value is the Electron version (a product name, not translated).",
  },
  "report.fact.chromium": {
    text: "Chromium",
    slot: "label",
    note: "Crash report viewer, a fact's name; its value is the Chromium version (a product name, not translated).",
  },
  "report.fact.node": {
    text: "Node",
    slot: "label",
    note: "Crash report viewer, a fact's name; its value is the Node.js version (a product name, not translated).",
  },
  "report.fact.graphics": {
    text: "Graphics",
    slot: "label",
    note: "Crash report viewer, a fact's name; its value is the graphics card and driver.",
  },
  "report.kind.exception": {
    text: "Unexpected error",
    slot: "status",
    note: "Crash report viewer, the value of Kind: an error nothing caught.",
  },
  "report.kind.rejection": {
    text: "Unhandled error in a background task",
    slot: "status",
    note: "Crash report viewer, the value of Kind: an error in work that ran in the background.",
  },
  "report.kind.rendererGone": {
    text: "A window process stopped",
    slot: "status",
    note: "Crash report viewer, the value of Kind: the process drawing a window stopped.",
  },
  "report.kind.workerError": {
    text: "Error in the render worker",
    slot: "status",
    note: "Crash report viewer, the value of Kind: the background process that renders frames failed.",
  },
  "report.kind.childProcessGone": {
    text: "A helper process stopped",
    slot: "status",
    note: "Crash report viewer, the value of Kind: a helper process (GPU, utility) stopped.",
  },
  "report.kind.native": {
    text: "Native crash",
    slot: "status",
    note: "Crash report viewer, the value of Kind: a crash below JavaScript.",
  },
  "report.part.main": {
    text: "Kinetic",
    slot: "status",
    note: "Crash report viewer, the value of Where: the app itself.",
  },
  "report.part.ui": {
    text: "Kinetic window",
    slot: "status",
    note: "Crash report viewer, the value of Where: the window's page.",
  },
  "report.part.cli": {
    text: "Command line",
    slot: "status",
    note: "Crash report viewer, the value of Where: the kinetic command.",
  },
  "report.part.host": {
    text: "Render window",
    slot: "status",
    note: "Crash report viewer, the value of Where: the hidden window that renders videos.",
  },
  "report.part.worker": {
    text: "Render worker",
    slot: "status",
    note: "Crash report viewer, the value of Where: the background process that renders frames.",
  },
  // A project that didn't open, on the start screen (E16; main sends the cause)
  "start.failed.what": {
    text: "Couldn't open {folder}.",
    slot: "errorWhat",
    note: "Start screen, under the Open button or in a recent project's row, when a project didn't open (E16); {folder} is the folder's name.",
  },
  "start.failed.noProjectJson": {
    text: "Pick a folder with a project.json file.",
    slot: "errorFix",
    note: "After 'Couldn't open {folder}.' (E16): the folder has no project.json.",
  },
  "start.failed.missing": {
    text: "Check that the folder still exists.",
    slot: "errorFix",
    note: "After 'Couldn't open {folder}.': the folder is gone.",
  },
  "start.failed.unreadable": {
    text: "Check that Kinetic can read the folder.",
    slot: "errorFix",
    note: "After 'Couldn't open {folder}.': the folder or a file in it can't be read (permissions, a link that loops).",
  },
  "start.failed.errors": {
    text: "Fix the errors that Output lists.",
    slot: "errorFix",
    note: "After 'Couldn't open {folder}.': the project's files have errors; Output lists each one.",
  },
} as const satisfies Record<string, StringEntry>;
