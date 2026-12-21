import type { StringEntry } from "../types.js";

export const snapshots = {
  "command.file.snapshots": {
    text: "Snapshots…",
    slot: "menu",
    note: "File menu item. Opens the saved copies of the current project.",
  },
  "command.file.snapshots.does": {
    text: "Previews and restores earlier versions of the project and its code",
    slot: "description",
    note: "Command palette hint for Snapshots.",
  },
  "snapshots.title": {
    text: "Snapshots",
    slot: "title",
    note: "Dialog title for the current project's saved copies.",
  },
  "snapshots.numbered": {
    text: "Copy {number} ({time})",
    slot: "title",
    note: "Rows with a shared date and time {time}. {number} starts at 1 for the earliest copy at that time.",
  },
  "snapshots.error.reopen": {
    text: "The project still won't open. Try another snapshot.",
    slot: "errorWhat",
    note: "After recovery, the restored project did not open. The list has been refreshed.",
  },
  "snapshots.list": {
    text: "Saved Copies, Newest First",
    slot: "aria",
    note: "List of snapshots, ordered from newest to oldest.",
  },
  "snapshots.preview": {
    text: "Snapshot Preview",
    slot: "aria",
    note: "Frame drawn from the selected snapshot at the playhead.",
  },
  "snapshots.restore": {
    text: "Restore",
    slot: "button",
    note: "Replaces the project and its code with the selected snapshot.",
  },
  "snapshots.cancel": {
    text: "Cancel",
    slot: "button",
    note: "Closes the dialog without restoring.",
  },
  "snapshots.find": {
    text: "Find a Snapshot",
    slot: "aria",
    note: "Name for the date search field.",
  },
  "snapshots.search": {
    text: "Date or time",
    slot: "placeholder",
    note: "Searches the times printed on the snapshots.",
  },
  "snapshots.edits": {
    text: "{count, plural, one {# edit since the previous snapshot} other {# edits since the previous snapshot}}",
    slot: "status",
    note: "Badge on a snapshot. {count} is the number of edits since the previous copy.",
  },
  "snapshots.empty": {
    text: "No snapshots yet",
    slot: "emptyTitle",
    note: "This project has no saved copies.",
  },
  "snapshots.noMatch": {
    text: "No matching snapshots",
    slot: "emptyTitle",
    note: "No snapshot contains the date or time being searched for.",
  },
  "snapshots.loading": {
    text: "Loading snapshots",
    slot: "emptyTitle",
    note: "Shown until the copies arrive or the selected preview is drawn.",
  },
  "snapshots.noPreview": {
    text: "Preview unavailable",
    slot: "emptyTitle",
    note: "The selected snapshot has no drawable frame.",
  },
  "snapshots.recover": {
    text: "Restore the snapshot from {time}?",
    slot: "confirm",
    note: "Recovery question. {time} is the date and time of the selected snapshot.",
  },
  "snapshots.recover.body": {
    text: "Kinetic backs up the current files, then replaces the project and its code.",
    slot: "description",
    note: "Recovery writes the selected project and code before reopening the folder.",
  },
  "snapshots.error.changed": {
    text: "Files changed. Reopen Snapshots to review them.",
    slot: "errorWhat",
    note: "Either the snapshot or live bytes changed after the preview.",
  },
  "snapshots.error.invalid": {
    text: "Couldn't read this snapshot.",
    slot: "errorWhat",
    note: "A damaged or missing snapshot cannot be loaded.",
  },
  "snapshots.error.asar": {
    text: "Can't restore: Kinetic can't use {item} in this copy.",
    slot: "errorWhat",
    note: "The snapshot holds a folder with a name ending in .asar, which Kinetic refuses. {item} is its path, such as components/lib.asar. Restore stays off.",
  },
  "snapshots.error.asar.kept": {
    text: "Nothing was deleted. You can copy its files from {folder}.",
    slot: "emptyHint",
    note: "In the preview's place, with the sentence above in the dialog's footer: the snapshot itself is still there. {folder} is its folder inside the project folder, such as .kinetic/snapshots/000001-2026-12-21T05-33-53-390Z.",
  },
  "snapshots.error.backup": {
    text: "Couldn't back up the current files. Nothing changed.",
    slot: "errorWhat",
    note: "A backup failed before the restore started.",
  },
  "snapshots.error.write": {
    text: "Couldn't restore the snapshot.",
    slot: "errorWhat",
    note: "The restore failed. Additional details are in Output.",
  },
  "snapshots.error.rollback": {
    text: "Recovery stopped midway. Check the backup.",
    slot: "errorWhat",
    note: "Critical failure after a partial restore could not be reversed.",
  },
  "snapshots.error.unsaved": {
    text: "Save your changes before restoring.",
    slot: "errorWhat",
    note: "The Code Editor or project has changes not yet saved.",
  },
  "snapshots.error.list": {
    text: "Couldn't list snapshots.",
    slot: "errorWhat",
    note: "Reading the project's saved copies failed.",
  },
} as const satisfies Record<string, StringEntry>;
