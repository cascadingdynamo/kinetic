import type { StringEntry } from "../types.js";

/** English strings, area: the code views (the Code viewer; the Code Editor window's own words are in ./code-editor.ts): CodeMirror's own words, the Code panel's, and the toasts of a refused Undo or Redo of a code change. Merged with the other areas in ./index.ts. */
export const code = {
  "code.view.foldLine": {
    text: "Fold lines",
    slot: "tooltip",
    note: "Code view: tooltip of the marker beside a line that starts a block (a function, an object), in the gutter left of the code. Clicking hides the block's lines.",
  },
  "code.view.unfoldLine": {
    text: "Show folded lines",
    slot: "tooltip",
    note: "Code view: tooltip of the marker beside a line whose block is folded (its lines hidden). Clicking shows them again.",
  },
  "code.view.foldedCode": {
    text: "Folded Code",
    slot: "aria",
    note: "Code view: accessible name of the small mark that stands in for folded (hidden) lines inside the code.",
  },
  "code.view.unfold": {
    text: "Show folded lines",
    slot: "tooltip",
    note: "Code view: tooltip of the small mark that stands in for folded (hidden) lines inside the code. Clicking it shows them.",
  },
  "code.view.foldedLines": {
    text: "Folded lines",
    slot: "console",
    note: "Code view: start of what a screen reader says after lines are folded, followed by a line range: 'Folded lines 4 to 12.' CodeMirror joins the parts.",
  },
  "code.view.unfoldedLines": {
    text: "Unfolded lines",
    slot: "console",
    note: "Code view: start of what a screen reader says after folded lines are shown again, followed by a line range: 'Unfolded lines 4 to 12.' CodeMirror joins the parts.",
  },
  "code.view.lineRangeTo": {
    text: "to",
    slot: "console",
    note: "Code view: the word between two line numbers in a range a screen reader says ('Folded lines 4 to 12.'). One word, lower case.",
  },
  "code.view.selectionDeleted": {
    text: "Selection deleted",
    slot: "console",
    note: "Code view: what a screen reader says after the selected code is deleted.",
  },
  // The Code panel (panels/code/): a read-only viewer of the selected clip's component
  "code.viewer.readOnly": {
    text: "Read only",
    slot: "status",
    note: "Code panel: the short name beside a padlock in the panel's header, and the same words as its tooltip and accessible name: the code shown can't be changed here (the Code Editor window changes it). Keep it short: about 10 characters show, longer words end in an ellipsis.",
  },
  "code.viewer.unpin": {
    text: "Unpin",
    slot: "button",
    note: "Code panel: button under 'File not found' when the pinned file is gone. The panel goes back to showing the selected clip's code.",
  },
  "code.viewer.notFound": {
    text: "File not found",
    slot: "emptyTitle",
    note: "Code panel: the file it is pinned to was deleted or moved. An Unpin button follows.",
  },
  "code.viewer.nothing": {
    text: "No clip selected",
    slot: "emptyTitle",
    note: "Code panel: shown when no clip is selected; the panel shows the selected clip's component code.",
  },
  "code.viewer.builtIn": {
    text: "Built-in component",
    slot: "emptyTitle",
    note: "Code panel: the selected clip uses one of the app's own components, which has no code file in the project.",
  },
  "code.viewer.noCode": {
    text: "No code file",
    slot: "emptyTitle",
    note: "Code panel: no file in the project's components folder defines the selected clip's component (or the clip is an audio clip).",
  },
  "code.viewer.unreadable": {
    text: "Can't show this file",
    slot: "emptyTitle",
    note: "Code panel: the component's file is there but can't be shown. A line under it says why, when the cause is known.",
  },
  "code.viewer.why.tooLarge": {
    text: "The file is over {mb} MB.",
    slot: "emptyHint",
    note: "Code panel, under 'Can't show this file': the file is larger than code files may be. {mb} is the limit in megabytes (1).",
  },
  "code.viewer.why.notText": {
    text: "The file holds binary data, not text.",
    slot: "emptyHint",
    note: "Code panel, under 'Can't show this file': the file isn't text (it isn't UTF-8, or holds NUL bytes), so it isn't code.",
  },
  "code.viewer.why.noAccess": {
    text: "The file's permissions don't let Kinetic read it.",
    slot: "emptyHint",
    note: "Code panel, under 'Can't show this file': the system's file permissions don't let the app read the file.",
  },
  "code.viewer.why.busy": {
    text: "Another program has the file locked.",
    slot: "emptyHint",
    note: "Code panel, under 'Can't show this file': another program has the file open and locked (Windows). A Try Again button follows.",
  },
  "code.viewer.why.disk": {
    text: "Reading the file failed with a disk error.",
    slot: "emptyHint",
    note: "Code panel, under 'Can't show this file': the system reported an error while reading the file (a disk or drive fault). A Try Again button follows.",
  },
  "code.viewer.why.outside": {
    text: "The file is a link to a file outside components/.",
    slot: "emptyHint",
    note: "Code panel, under 'Can't show this file': the file is a link (symlink) that leads out of the project's components folder; only files inside it are shown. 'components/' is the folder's name: keep it as is.",
  },
  "code.viewer.why.folder": {
    text: "“{name}” is a folder, not a file.",
    slot: "emptyHint",
    note: "Code panel, under 'Can't show this file': the path names a folder whose name looks like a code file's. {name} is its name, like Title.ts.",
  },
  "code.viewer.why.noFolder": {
    text: "The components/ folder is a link to a missing folder.",
    slot: "emptyHint",
    note: "Code panel, under 'Can't show this file': the project's components folder is a link (symlink) to a folder that isn't there (a drive not connected, a moved folder). 'components/' is the folder's name: keep it as is.",
  },
  "code.viewer.why.asar": {
    text: "Its path goes through a name ending in “.asar”. Rename that.",
    slot: "emptyHint",
    note: "Code panel, under 'Can't show this file': the file lies in, or is a link into, a file or folder with a name ending in .asar, which Kinetic can't use. '.asar' is a file ending: keep it as is.",
  },
  "code.viewer.why.noView": {
    text: "Kinetic couldn't load its code display.",
    slot: "emptyHint",
    note: "Code panel, under 'Can't show this file': the part of the app that draws code failed to load (a damaged install). A Try Again button follows.",
  },
  "code.viewer.retry": {
    text: "Try Again",
    slot: "button",
    note: "Code panel: button under 'Can't show this file' when the cause may pass (another program had the file locked, a disk error, the code display didn't load, or no cause is known). Reads the file again.",
  },
  "command.code.pin": {
    text: "Pin Code File",
    slot: "menu",
    note: "Command and menu item (View), checked while on, and the name and tooltip of the pin button in the Code panel's header (pressed while on): the Code panel keeps showing the file it shows now, whatever clip is selected. Off again, it follows the selected clip.",
  },
  // Undo and Redo of code changes (ui/history.ts): a refused one's toast names the file and the cause
  "history.code.undoStale.changed": {
    text: "Can't undo: another program changed “{file}” after the edit",
    slot: "toast",
    note: "Toast when Undo of a change to a code file is refused because another program saved the file after the edit (its text isn't what the history holds). {file} is the file's path in the project, like components/Title.ts. The change can't be undone or redone any more: Undo and Redo go past it from now on. Output has main's full message.",
  },
  "history.code.undoStale.missing": {
    text: "Can't undo: “{file}” no longer exists",
    slot: "toast",
    note: "Toast when Undo of a change to a code file is refused because the file was deleted or moved. {file} is the file's path in the project, like components/Title.ts. The change can't be undone or redone any more: Undo and Redo go past it from now on. Output has main's full message.",
  },
  "history.code.undoStale.exists": {
    text: "Can't undo: a file named “{name}” already exists",
    slot: "toast",
    note: "Toast when Undo of a change to a code file is refused because it would make a file (or rename one) under a name another file has now. {name} is that name, a path in the project like components/Title.ts. The change can't be undone or redone any more: Undo and Redo go past it from now on. Output has main's full message.",
  },
  "history.code.undoStale.other": {
    text: "Can't undo the edit to “{file}”; see Output",
    slot: "toast",
    note: "Toast when Undo of a change to a code file is refused for a rarer reason about the files as they are now (a link, a path that changed kind). {file} is the file's path in the project, like components/Title.ts. The change can't be undone or redone any more: Undo and Redo go past it from now on. Output has main's full message.",
  },
  "history.code.undoFailed.diskFull": {
    text: "Couldn't undo the edit to “{file}”: the disk is full",
    slot: "toast",
    note: "Toast when Undo of a change to a code file can't be written because the disk is full. {file} is the file's path in the project, like components/Title.ts. Nothing changed; the change stays in the history, so Undo or Redo can try again once the cause is gone. Output has main's full message.",
  },
  "history.code.undoFailed.readOnly": {
    text: "Couldn't undo: “{file}” or its folder is read-only",
    slot: "toast",
    note: "Toast when Undo of a change to a code file can't be written because the file or its folder is read-only. {file} is the file's path in the project, like components/Title.ts. Nothing changed; the change stays in the history, so Undo or Redo can try again once the cause is gone. Output has main's full message.",
  },
  "history.code.undoFailed.noAccess": {
    text: "Couldn't undo: Kinetic isn't allowed to read “{file}”",
    slot: "toast",
    note: "Toast when Undo of a change to a code file can't be done because the system's file permissions don't let the app read the file. {file} is the file's path in the project, like components/Title.ts. Nothing changed; the change stays in the history, so Undo or Redo can try again once the cause is gone. Output has main's full message.",
  },
  "history.code.undoFailed.busy": {
    text: "Couldn't undo: another program has “{file}” locked",
    slot: "toast",
    note: "Toast when Undo of a change to a code file can't be written because another program has the file open and locked (Windows). {file} is the file's path in the project, like components/Title.ts. Nothing changed; the change stays in the history, so Undo or Redo can try again once the cause is gone. Output has main's full message.",
  },
  "history.code.undoFailed.disk": {
    text: "Couldn't undo: disk error on “{file}”; see Output",
    slot: "toast",
    note: "Toast when Undo of a change to a code file fails with an error from the disk or drive; the Output panel has the system's error. {file} is the file's path in the project, like components/Title.ts. Nothing changed; the change stays in the history, so Undo or Redo can try again once the cause is gone. Output has main's full message.",
  },
  "history.code.undoFailed.noProject": {
    text: "Couldn't undo: no project is open",
    slot: "toast",
    note: "Toast when Undo of a change to a code file comes after the project closed. Nothing changed; the change stays in the history, so Undo or Redo can try again once the cause is gone. Output has main's full message.",
  },
  "history.code.undoFailed.noFolder": {
    text: "Couldn't undo: components/ links to a missing folder",
    slot: "toast",
    note: "Toast when Undo of a change to a code file can't be done because the project's components folder is a link (symlink) to a folder that isn't there (a drive not connected). 'components/' is the folder's name: keep it as is. Nothing changed; the change stays in the history, so Undo or Redo can try again once the cause is gone. Output has main's full message.",
  },
  "history.code.redoStale.changed": {
    text: "Can't redo: another program changed “{file}” after the undo",
    slot: "toast",
    note: "Toast when Redo of a change to a code file is refused because another program saved the file after the undo (its text isn't what the history holds). {file} is the file's path in the project, like components/Title.ts. The change can't be undone or redone any more: Undo and Redo go past it from now on. Output has main's full message.",
  },
  "history.code.redoStale.missing": {
    text: "Can't redo: “{file}” no longer exists",
    slot: "toast",
    note: "Toast when Redo of a change to a code file is refused because the file was deleted or moved. {file} is the file's path in the project, like components/Title.ts. The change can't be undone or redone any more: Undo and Redo go past it from now on. Output has main's full message.",
  },
  "history.code.redoStale.exists": {
    text: "Can't redo: a file named “{name}” already exists",
    slot: "toast",
    note: "Toast when Redo of a change to a code file is refused because it would make a file (or rename one) under a name another file has now. {name} is that name, a path in the project like components/Title.ts. The change can't be undone or redone any more: Undo and Redo go past it from now on. Output has main's full message.",
  },
  "history.code.redoStale.other": {
    text: "Can't redo the edit to “{file}”; see Output",
    slot: "toast",
    note: "Toast when Redo of a change to a code file is refused for a rarer reason about the files as they are now (a link, a path that changed kind). {file} is the file's path in the project, like components/Title.ts. The change can't be undone or redone any more: Undo and Redo go past it from now on. Output has main's full message.",
  },
  "history.code.redoFailed.diskFull": {
    text: "Couldn't redo the edit to “{file}”: the disk is full",
    slot: "toast",
    note: "Toast when Redo of a change to a code file can't be written because the disk is full. {file} is the file's path in the project, like components/Title.ts. Nothing changed; the change stays in the history, so Undo or Redo can try again once the cause is gone. Output has main's full message.",
  },
  "history.code.redoFailed.readOnly": {
    text: "Couldn't redo: “{file}” or its folder is read-only",
    slot: "toast",
    note: "Toast when Redo of a change to a code file can't be written because the file or its folder is read-only. {file} is the file's path in the project, like components/Title.ts. Nothing changed; the change stays in the history, so Undo or Redo can try again once the cause is gone. Output has main's full message.",
  },
  "history.code.redoFailed.noAccess": {
    text: "Couldn't redo: Kinetic isn't allowed to read “{file}”",
    slot: "toast",
    note: "Toast when Redo of a change to a code file can't be done because the system's file permissions don't let the app read the file. {file} is the file's path in the project, like components/Title.ts. Nothing changed; the change stays in the history, so Undo or Redo can try again once the cause is gone. Output has main's full message.",
  },
  "history.code.redoFailed.busy": {
    text: "Couldn't redo: another program has “{file}” locked",
    slot: "toast",
    note: "Toast when Redo of a change to a code file can't be written because another program has the file open and locked (Windows). {file} is the file's path in the project, like components/Title.ts. Nothing changed; the change stays in the history, so Undo or Redo can try again once the cause is gone. Output has main's full message.",
  },
  "history.code.redoFailed.disk": {
    text: "Couldn't redo: disk error on “{file}”; see Output",
    slot: "toast",
    note: "Toast when Redo of a change to a code file fails with an error from the disk or drive; the Output panel has the system's error. {file} is the file's path in the project, like components/Title.ts. Nothing changed; the change stays in the history, so Undo or Redo can try again once the cause is gone. Output has main's full message.",
  },
  "history.code.redoFailed.noProject": {
    text: "Couldn't redo: no project is open",
    slot: "toast",
    note: "Toast when Redo of a change to a code file comes after the project closed. Nothing changed; the change stays in the history, so Undo or Redo can try again once the cause is gone. Output has main's full message.",
  },
  "history.code.redoFailed.noFolder": {
    text: "Couldn't redo: components/ links to a missing folder",
    slot: "toast",
    note: "Toast when Redo of a change to a code file can't be done because the project's components folder is a link (symlink) to a folder that isn't there (a drive not connected). 'components/' is the folder's name: keep it as is. Nothing changed; the change stays in the history, so Undo or Redo can try again once the cause is gone. Output has main's full message.",
  },
} as const satisfies Record<string, StringEntry>;
