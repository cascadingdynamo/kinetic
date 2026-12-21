import type { StringEntry } from "../types.js";

/** English strings, area: the Code Editor window (its file tabs, Go to File, the name dialog, its saves and their refusals) and its commands. Merged with the other areas in ./index.ts. */
export const codeEditor = {
  "codeEditor.title": {
    text: "Code Editor",
    slot: "title",
    note: "Title of the Code Editor window (its title bar and the task bar), where the project's component files are edited.",
  },
  "command.code.edit": {
    text: "Edit in Code Editor",
    slot: "menu",
    note: "Command and menu item (View), and the name and tooltip of the pencil button in the Code panel's header: opens the Code Editor window with the file the Code panel shows (else the selected clip's component file), or brings it to the front with that file.",
  },
  "command.codeEditor.goToFile": {
    text: "Go to File…",
    slot: "menu",
    note: "Command in the Code Editor window (Ctrl+P): opens a list of the project's code files (the components folder) to open one in the editor.",
  },
  "codeEditor.goToFile.button": {
    text: "Go to File",
    slot: "button",
    note: "Text of the button at the end of the Code Editor's file tabs, beside its shortcut (Ctrl+P): opens the list of the project's code files.",
  },
  "command.codeEditor.newFile": {
    text: "New Code File…",
    slot: "menu",
    note: "Command in the Code Editor window: asks for a name and makes an empty code file in the project's components folder, then opens it.",
  },
  "command.codeEditor.renameFile": {
    text: "Rename Code File…",
    slot: "menu",
    note: "Command in the Code Editor window: asks for a new name for the file shown and renames it (its tab follows).",
  },
  "command.codeEditor.deleteFile": {
    text: "Delete Code File",
    slot: "menu",
    note: "Command in the Code Editor window: deletes the file shown from the components folder and closes its tab. Undo brings it back.",
  },
  "command.codeEditor.closeFile": {
    text: "Close File",
    slot: "menu",
    note: "Command in the Code Editor window (Ctrl+W): closes the tab of the file shown; its typing is saved first, and it asks first when that save is refused.",
  },
  "command.codeEditor.keepOnTop": {
    text: "Keep on Top",
    slot: "menu",
    note: "Command in the Code Editor window, checked while on, and the name and tooltip of the toggle at the end of its file tabs: keeps the Code Editor window above the other windows. Off when the window opens.",
  },
  "codeEditor.tabs": {
    text: "Open Files",
    slot: "aria",
    note: "Accessible name of the Code Editor's row of file tabs (one tab per open file).",
  },
  "codeEditor.tab.unsaved": {
    text: "{file}: not saved yet",
    slot: "tooltip",
    note: "Tooltip of a Code Editor file tab whose typing isn't in the file yet (it saves when typing pauses). {file} is the file's name, like Title.ts.",
  },
  "codeEditor.state.saved": {
    text: "Saved",
    slot: "status",
    note: "The Code Editor's status bar badge while the file shown holds all the typing.",
  },
  "codeEditor.state.saving": {
    text: "Saving",
    slot: "status",
    note: "The Code Editor's status bar badge while typing in the file shown is not in the file yet: it saves half a second after typing stops.",
  },
  "codeEditor.state.failed": {
    text: "Not saved",
    slot: "status",
    note: "The Code Editor's status bar badge when the last save of the file shown was refused (a full disk, say): the typing stays in the editor and the next pause tries again.",
  },
  "codeEditor.empty": {
    text: "No file open",
    slot: "emptyTitle",
    note: "The Code Editor window with no file tab open. A Go to file button sits under it.",
  },
  "codeEditor.gone": {
    text: "File not found",
    slot: "emptyTitle",
    note: "The Code Editor's code area when the file of the active tab was deleted or moved (by Undo, or another program). Undo can bring it back.",
  },
  "codeEditor.files.label": {
    text: "Code Files",
    slot: "aria",
    note: "Accessible name of the Code Editor's Go to file list (the project's component files).",
  },
  "codeEditor.files.find": {
    text: "Find a Code File",
    slot: "aria",
    note: "Accessible name of the search field at the top of the Code Editor's Go to file list.",
  },
  "codeEditor.files.placeholder": {
    text: "File name",
    slot: "placeholder",
    note: "Placeholder of the search field at the top of the Code Editor's Go to file list.",
  },
  "codeEditor.files.asar": {
    text: "Rename it without “.asar” so that Kinetic can use it.",
    slot: "tooltip",
    note: "Why a grayed out row of the Code Editor's Go to file list can't be chosen: its name ends in .asar. '.asar' is a file ending: keep it as is.",
  },
  "codeEditor.files.noMatch": {
    text: "No matching files",
    slot: "emptyTitle",
    note: "Under the Go to file search field when no code file's path holds the typed text.",
  },
  "codeEditor.files.found": {
    text: "{count, plural, one {# file} other {# files}}",
    slot: "status",
    note: "Said to screen readers while the Go to file search field holds text: how many code files match.",
  },
  "codeEditor.name.newTitle": {
    text: "New Code File",
    slot: "title",
    note: "Title of the dialog in the Code Editor window that asks for a new code file's name.",
  },
  "codeEditor.name.renameTitle": {
    text: "Rename Code File",
    slot: "title",
    note: "Title of the dialog in the Code Editor window that asks for a code file's new name.",
  },
  "codeEditor.name.label": {
    text: "Name",
    slot: "label",
    note: "Label of the name field in the New Code File and Rename Code File dialogs: the file's path in the project, like components/Title.ts.",
  },
  "codeEditor.name.create": {
    text: "Create",
    slot: "button",
    note: "Primary button of the New Code File dialog: makes the empty file and opens it.",
  },
  "codeEditor.name.rename": {
    text: "Rename",
    slot: "button",
    note: "Primary button of the Rename Code File dialog: renames the file.",
  },
  "codeEditor.name.cancel": {
    text: "Cancel",
    slot: "button",
    note: "Button of the New Code File and Rename Code File dialogs: closes the dialog, nothing changed.",
  },
  "codeEditor.name.exists.what": {
    text: "“{name}” already exists.",
    slot: "errorWhat",
    note: "Under the name field of New Code File or Rename Code File when a file already has that name. {name} is the typed path.",
  },
  "codeEditor.name.exists.fix": {
    text: "Choose another name.",
    slot: "errorFix",
    note: "Follows '“{name}” already exists' under the name field.",
  },
  "codeEditor.name.bad.what": {
    text: "Code files live in the components folder.",
    slot: "errorWhat",
    note: "Under the name field of New Code File or Rename Code File when the typed path is outside components/, has parts a name can't have, or is project.json.",
  },
  "codeEditor.name.bad.fix": {
    text: "Use a path like components/Title.ts.",
    slot: "errorFix",
    note: "Follows 'Code files live in the components folder' under the name field.",
  },
  "codeEditor.name.kind.what": {
    text: "Code files end in .ts, .tsx, .js, .json, .css, .md or .txt.",
    slot: "errorWhat",
    note: "Under the name field of New Code File or Rename Code File when the typed name has another ending.",
  },
  "codeEditor.name.kind.fix": {
    text: "Add one of those endings.",
    slot: "errorFix",
    note: "Follows the list of endings under the name field.",
  },
  "codeEditor.name.failed": {
    text: "Couldn't change the files; see Output",
    slot: "notice",
    note: "In the footer of New Code File or Rename Code File when the disk refused the change (full, read-only, locked). Output has the system's message.",
  },
  "codeEditor.reload.changed": {
    text: "The file changed on disk.",
    slot: "errorWhat",
    note: "Reason for keeping the draft in Output when the changed bytes could not be recorded.",
  },
  "codeEditor.reload.failed": {
    text: "Couldn't reload the file.",
    slot: "errorWhat",
    note: "Reason in Output when a file could not be read again after an outside change.",
  },
  "codeEditor.outside": {
    text: "Showing “{file}” from disk. Undo to restore your typing",
    slot: "toast",
    note: "In the Code Editor when another editor changed the same lines. {file} is the file name.",
  },
  "codeEditor.saveFailed.changed": {
    text: "Couldn't save “{file}”: another program changed it",
    slot: "toast",
    note: "Toast when the Code Editor's save of a file is refused because another program saved the file since it was read. The typing stays in the editor. {file} is the file's name, like Title.ts.",
  },
  "codeEditor.saveFailed.missing": {
    text: "Couldn't save “{file}”: it no longer exists",
    slot: "toast",
    note: "Toast when the Code Editor's save is refused because the file was deleted or moved. The typing stays in the editor. {file} is the file's name, like Title.ts.",
  },
  "codeEditor.saveFailed.diskFull": {
    text: "Couldn't save “{file}”: the disk is full",
    slot: "toast",
    note: "Toast when the Code Editor's save is refused because the disk is full. The typing stays in the editor; the next pause in typing tries again. {file} is the file's name, like Title.ts.",
  },
  "codeEditor.saveFailed.readOnly": {
    text: "Couldn't save “{file}”: it is read-only",
    slot: "toast",
    note: "Toast when the Code Editor's save is refused because the file or its folder is read-only. The typing stays in the editor. {file} is the file's name, like Title.ts.",
  },
  "codeEditor.saveFailed.busy": {
    text: "Couldn't save “{file}”: another program has it locked",
    slot: "toast",
    note: "Toast when the Code Editor's save is refused because another program holds the file. The typing stays in the editor; the next pause in typing tries again. {file} is the file's name, like Title.ts.",
  },
  "codeEditor.saveFailed.other": {
    text: "Couldn't save “{file}”; see Output",
    slot: "toast",
    note: "Toast when the Code Editor's save is refused for another reason (a disk error); Output has the system's message. The typing stays in the editor. {file} is the file's name, like Title.ts.",
  },
  "codeEditor.openFailed": {
    text: "Couldn't open “{file}” in the Code Editor; see Output",
    slot: "toast",
    note: "Toast when the Code Editor can't read a file it was asked to open (too large, not text, a disk error); Output says why. {file} is the file's name, like Title.ts.",
  },
  "codeEditor.unsaved.close.title": {
    text: "Close without saving?",
    slot: "confirm",
    note: "Title of the question in the Code Editor window when it is closed while a save of the typing was refused (a full or read-only disk, a locked file).",
  },
  "codeEditor.unsaved.body": {
    text: "{count, plural, one {Your typing in {file} isn't in the file. Closing the window drops it.} other {Your typing in # files isn't in them. Closing the window drops it.}}",
    slot: "description",
    note: "Line under 'Close without saving?' when the Code Editor window closes while a save of the typing was refused. {count}: how many files hold typing not saved; {file}: the file's name (one file), like Title.ts.",
  },
  "codeEditor.unsaved.tab.title": {
    text: "Close “{file}” without saving?",
    slot: "confirm",
    note: "Title of the question in the Code Editor window when a file's tab is closed (Ctrl+W, its X, a middle click) while a save of its typing was refused. {file} is the file's name, like Title.ts.",
  },
  "codeEditor.unsaved.tab.body": {
    text: "Your typing in it isn't in the file. Closing the tab drops it.",
    slot: "description",
    note: "Line under 'Close “{file}” without saving?'.",
  },
  "codeEditor.unsaved.tab.action": {
    text: "Close Without Saving",
    slot: "button",
    note: "Danger button of 'Close “{file}” without saving?': drops the typing not saved and closes the tab. Next to Cancel.",
  },
  "codeEditor.unsaved.delete.title": {
    text: "Delete “{file}” without saving?",
    slot: "confirm",
    note: "Title of the question in the Code Editor window when Delete Code File is chosen while a save of the file's typing was refused. {file} is the file's name, like Title.ts.",
  },
  "codeEditor.unsaved.delete.body": {
    text: "Your typing in it isn't in the file. Undo brings the file back without that typing.",
    slot: "description",
    note: "Line under 'Delete “{file}” without saving?'. Undo (the shared history) brings back the file as it was on the disk.",
  },
  "codeEditor.unsaved.delete.action": {
    text: "Delete Without Saving",
    slot: "button",
    note: "Danger button of 'Delete “{file}” without saving?': deletes the file and drops the typing not saved. Next to Cancel.",
  },
  "codeEditor.changed.keep": {
    text: "Keep My Version",
    slot: "button",
    note: "Button in the Code Editor's status bar while saves of the file shown are refused because another program changed it: saves the typing over the other program's version (one history entry, so Undo brings that version back).",
  },
  "codeEditor.changed.disk": {
    text: "Use the File on Disk",
    slot: "button",
    note: "Button in the Code Editor's status bar while saves of the file shown are refused because another program changed it: drops the typing and shows the file as the other program saved it (asks first).",
  },
  "codeEditor.changed.disk.title": {
    text: "Drop your typing in “{file}”?",
    slot: "confirm",
    note: "Title of the question after 'Use the File on Disk' in the Code Editor. {file} is the file's name, like Title.ts.",
  },
  "codeEditor.changed.disk.body": {
    text: "The editor shows the file as the other program saved it. Your typing isn't kept.",
    slot: "description",
    note: "Line under 'Drop your typing in “{file}”?'.",
  },
  "codeEditor.changed.disk.action": {
    text: "Use the File on Disk",
    slot: "button",
    note: "Danger button of 'Drop your typing in “{file}”?': drops the typing and shows the file on the disk. Next to Cancel.",
  },
  "codeEditor.tab.gone": {
    text: "{file}: file not found",
    slot: "tooltip",
    note: "Tooltip of a Code Editor file tab whose file was deleted or moved (its name is struck through). {file} is the file's path, like components/Title.ts.",
  },
  "codeEditor.more.count": {
    text: "{count, plural, one {# more file} other {# more files}}",
    slot: "tooltip",
    note: "Name and tooltip of the button at the end of the Code Editor's file tabs when some tabs have no room: opens the list of those files.",
  },
  "codeEditor.more.list": {
    text: "More Open Files",
    slot: "aria",
    note: "Accessible name of the list of the Code Editor's file tabs that have no room in the row.",
  },
  "codeEditor.tab.close": {
    text: "Close {file}",
    slot: "aria",
    note: "Accessible name of the X on a row of the Code Editor's list of tabs with no room: closes that file's tab. {file} is the file's name, like Title.ts.",
  },
  "codeEditor.unsaved.close.action": {
    text: "Close Without Saving",
    slot: "button",
    note: "Danger button of the Code Editor's 'Close without saving?': drops the typing not saved and closes the window. Next to Cancel.",
  },
  "command.code.edit.does": {
    text: "Opens the file in the Code Editor window",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Edit in Code Editor.",
  },
  "command.codeEditor.goToFile.does": {
    text: "Lists the project's code files to open one",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Go to File….",
  },
  "command.codeEditor.newFile.does": {
    text: "Asks for a name and makes an empty code file",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on New Code File….",
  },
  "command.codeEditor.renameFile.does": {
    text: "Asks for a new name for the file shown",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Rename Code File….",
  },
  "command.codeEditor.deleteFile.does": {
    text: "Deletes the file shown from the project",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Delete Code File.",
  },
  "command.codeEditor.closeFile.does": {
    text: "Closes the tab of the file shown; asks first when its last save was refused",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Close File.",
  },
} as const satisfies Record<string, StringEntry>;
