/** Exporting from the app: the dialog, and the questions around a running export. */
import type { StringEntry } from "../types.js";

export const exporting = {
  "command.file.export": {
    text: "Export Video…",
    slot: "menu",
    note: "Command (Ctrl+E) of the File menu, and the tooltip of the Preview's Export button: opens the dialog that makes an MP4 of the project.",
  },
  "command.file.export.does": {
    text: "Makes an MP4 of the project",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Export Video….",
  },
  "export.running": {
    text: "An export is running",
    slot: "description",
    note: "Why Export Video… can't run: only one export runs at a time.",
  },
  "export.empty": {
    text: "No clips to export",
    slot: "description",
    note: "Why Export Video… can't run in a project without clips. Like 'No clips to play'.",
  },
  "export.button": {
    text: "Export",
    slot: "button",
    note: "Button in the Preview's controls that opens the Export Video dialog, and that dialog's main button, which starts the export.",
  },
  "export.title": {
    text: "Export Video",
    slot: "title",
    note: "Title of the dialog that Export Video… opens.",
  },
  "export.cancel": {
    text: "Cancel",
    slot: "button",
    note: "Closes the Export Video dialog without exporting.",
  },
  "export.name": {
    text: "Name",
    slot: "label",
    note: "Field of the Export Video dialog: the video's file name. '.mp4' stands at its end.",
  },
  "export.folder": {
    text: "Folder",
    slot: "label",
    note: "Field of the Export Video dialog that shows the folder the video goes to. Choose… beside it changes it.",
  },
  "export.folder.choose": {
    text: "Choose…",
    slot: "button",
    note: "Beside the Folder field of the Export Video dialog: opens the system's folder dialog.",
  },
  "export.folder.title": {
    text: "Choose Folder",
    slot: "title",
    note: "Title of the system's folder dialog, opened from the Export Video dialog.",
  },
  "export.part": {
    text: "Part",
    slot: "title",
    note: "Label of a choice in the Export Video dialog: Whole Video or Marked Range.",
  },
  "export.part.aria": {
    text: "Part",
    slot: "aria",
    note: "Accessible name of the choice between Whole Video and Marked Range in the Export Video dialog; the same word as its label.",
  },
  "export.part.whole": {
    text: "Whole Video",
    slot: "label",
    note: "Choice under Part in the Export Video dialog.",
  },
  "export.part.marked": {
    text: "Marked Range",
    slot: "label",
    note: "Choice under Part in the Export Video dialog: only the frames between the in and out marks.",
  },
  "export.part.none": {
    text: "Mark a range with {in} and {out} first",
    slot: "tooltip",
    note: "Tooltip of Marked Range while no range is marked. {in} and {out}: the keys of Mark In and Mark Out.",
  },
  "export.time.seconds": {
    text: "{s} s",
    slot: "description",
    note: "A video's length under a minute, in seconds: '4 s', '9.97 s'.",
  },
  "export.time.minutes": {
    text: "{m} min {s} s",
    slot: "description",
    note: "A video's length from a minute on: '2 min 5 s'.",
  },
  "export.facts.whole": {
    text: "{time}, {frames, plural, one {# frame} other {# frames}}, {w} × {h} px, {fps} fps",
    slot: "description",
    note: "Line in the Export Video dialog for the whole video. {time}: its length ('10 s'), {w} and {h}: its size, {fps}: frames per second.",
  },
  "export.facts.marked": {
    text: "Frames {first}–{last}, {time}, {w} × {h} px, {fps} fps",
    slot: "description",
    note: "Line in the Export Video dialog for a marked range. {first} and {last}: its frames, both exported. The rest as for the whole video.",
  },
  "export.solo": {
    text: "Solo is ignored: the export includes every track that isn't hidden or muted",
    slot: "notice",
    note: "Warning in the Export Video dialog while a track is soloed, since the Preview then shows less than the video will.",
  },
  "export.space.short": {
    text: "Space may run short",
    slot: "notice",
    note: "In the Export Video dialog's footer, before the export starts: the drive may not have room for the whole video, but it can still be tried.",
  },
  "export.replace.title": {
    text: "Replace {name}?",
    slot: "confirm",
    note: "Question when a file with the video's name is in the folder. {name}: 'teaser.mp4'.",
  },
  "export.replace.body": {
    text: "The file that is there now will be lost.",
    slot: "description",
    note: "Under 'Replace teaser.mp4?'.",
  },
  "export.replace.action": {
    text: "Replace",
    slot: "button",
    note: "Danger button of 'Replace teaser.mp4?'.",
  },
  "export.name.bad": {
    text: "A file can't have this name.",
    slot: "errorWhat",
    note: "Under the Name field of the Export Video dialog. The next sentence says what to do.",
  },
  "export.name.bad.fix": {
    text: "Try another name.",
    slot: "errorFix",
    note: 'Follows "A file can\'t have this name." The name can be empty, start with a dot, hold a slash, or be one that Windows keeps for itself.',
  },
  "export.name.long": {
    text: "This name is too long.",
    slot: "errorWhat",
    note: "Under the Name field of the Export Video dialog. The next sentence says what to do.",
  },
  "export.name.long.fix": {
    text: "Try a shorter one.",
    slot: "errorFix",
    note: 'Follows "This name is too long."',
  },
  "export.problem.running": {
    text: "An export is running.",
    slot: "errorWhat",
    note: "In the Export Video dialog's footer, why the export didn't start. The next sentence says what to do.",
  },
  "export.problem.running.fix": {
    text: "Wait until it is done.",
    slot: "errorFix",
    note: 'Follows "An export is running."',
  },
  "export.problem.unsaved": {
    text: "The project isn't saved yet.",
    slot: "errorWhat",
    note: "In the Export Video dialog's footer, why the export didn't start. The next sentence says what to do.",
  },
  "export.problem.unsaved.fix": {
    text: "Try again soon.",
    slot: "errorFix",
    note: 'Follows "The project isn\'t saved yet."',
  },
  "export.problem.code": {
    text: "A code file isn't saved.",
    slot: "errorWhat",
    note: "In the Export Video dialog's footer, why the export didn't start: a save of typing in the Code Editor was refused (a read-only folder, or another program changed the file). The next sentence says what to do.",
  },
  "export.problem.code.fix": {
    text: "Save or close it in the Code Editor.",
    slot: "errorFix",
    note: "Follows \"A code file isn't saved.\" Code Editor is the window's name: keep the two the same.",
  },
  "export.problem.folder": {
    text: "The folder isn't there.",
    slot: "errorWhat",
    note: "In the Export Video dialog's footer, why the export didn't start. The next sentence says what to do.",
  },
  "export.problem.folder.fix": {
    text: "Choose another folder.",
    slot: "errorFix",
    note: 'Follows "The folder isn\'t there."',
  },
  "export.problem.write": {
    text: "Can't write to this folder.",
    slot: "errorWhat",
    note: "In the Export Video dialog's footer, why the export didn't start. The next sentence says what to do.",
  },
  "export.problem.write.fix": {
    text: "Choose another.",
    slot: "errorFix",
    note: 'Follows "Can\'t write to this folder."',
  },
  "export.problem.taken": {
    text: "A folder has this name.",
    slot: "errorWhat",
    note: "In the Export Video dialog's footer, why the export didn't start. The next sentence says what to do.",
  },
  "export.problem.taken.fix": {
    text: "Try another name.",
    slot: "errorFix",
    note: 'Follows "A folder has this name."',
  },
  "export.problem.inUse": {
    text: "The project uses this file.",
    slot: "errorWhat",
    note: "In the Export Video dialog's footer, why the export didn't start. The next sentence says what to do.",
  },
  "export.problem.inUse.fix": {
    text: "Try another name.",
    slot: "errorFix",
    note: 'Follows "The project uses this file."',
  },
  "export.problem.notHere": {
    text: "Can't save here.",
    slot: "errorWhat",
    note: "In the Export Video dialog's footer, why the export didn't start: the folder is Kinetic's own, or a link in the project leads out of it. The next sentence says what to do.",
  },
  "export.problem.notHere.fix": {
    text: "Try another name or folder.",
    slot: "errorFix",
    note: 'Follows "Can\'t save here."',
  },
  "export.problem.unchecked": {
    text: "Couldn't check the files.",
    slot: "errorWhat",
    note: "In the Export Video dialog's footer, why the export didn't start: the project's files or the folder couldn't be read just then, as while project.json is being saved, so Kinetic can't tell whether the video would replace a file the project needs. The next sentence says what to do.",
  },
  "export.problem.unchecked.fix": {
    text: "See why in Output.",
    slot: "errorFix",
    note: 'Follows "Couldn\'t check the files."',
  },
  "export.problem.empty": {
    text: "There are no clips.",
    slot: "errorWhat",
    note: "In the Export Video dialog's footer, why the export didn't start. The next sentence says what to do.",
  },
  "export.problem.empty.fix": {
    text: "Add a clip first.",
    slot: "errorFix",
    note: 'Follows "There are no clips."',
  },
  "export.problem.blocked": {
    text: "The project has errors.",
    slot: "errorWhat",
    note: "In the Export Video dialog's footer, why the export didn't start. The next sentence says what to do.",
  },
  "export.problem.blocked.fix": {
    text: "See why in Output.",
    slot: "errorFix",
    note: 'Follows "The project has errors." Not Live Checks: a slow drive, or another project open by now, leaves it without them.',
  },
  "export.problem.range": {
    text: "The marks don't fit.",
    slot: "errorWhat",
    note: "In the Export Video dialog's footer, why the export didn't start. The next sentence says what to do.",
  },
  "export.problem.range.fix": {
    text: "Mark the range again.",
    slot: "errorFix",
    note: 'Follows "The marks don\'t fit."',
  },
  "export.problem.closed": {
    text: "The project was closed.",
    slot: "errorWhat",
    note: "In the Export Video dialog's footer, why the export didn't start. The next sentence says what to do.",
  },
  "export.problem.closed.fix": {
    text: "Open it again.",
    slot: "errorFix",
    note: 'Follows "The project was closed."',
  },
  "export.problem.other": {
    text: "The export didn't start.",
    slot: "errorWhat",
    note: "In the Export Video dialog's footer, why the export didn't start. The next sentence says what to do.",
  },
  "export.problem.other.fix": {
    text: "See why in Output.",
    slot: "errorFix",
    note: 'Follows "The export didn\'t start."',
  },
  "export.problem.space": {
    text: "Not enough space.",
    slot: "errorWhat",
    note: "In the Export Video dialog's footer, why the export can't start: the drive is too full. The next sentence says what to do.",
  },
  "export.problem.space.fix": {
    text: "Free some space.",
    slot: "errorFix",
    note: 'Follows "Not enough space." when the missing amount isn\'t known.',
  },
  "export.problem.space.fixGB": {
    text: "Free up {gb} GB.",
    slot: "errorFix",
    note: 'Follows "Not enough space." {gb}: how many gigabytes are missing.',
  },
  "export.problem.space.fixMB": {
    text: "Free up {mb} MB.",
    slot: "errorFix",
    note: 'Follows "Not enough space." {mb}: how many megabytes are missing.',
  },
  "export.notSaved": {
    text: "The project has changes that aren't saved, so nothing was exported",
    slot: "console",
    note: "Why an export didn't start: changes on screen couldn't be saved yet, and the video is made from the saved project.",
  },
  "export.soundUnchecked": {
    text: "The video's sound wasn't checked: a short test of the sound encoder gave no clear answer. Listen to the video before you use it",
    slot: "console",
    note: "Warning after an export that was saved, in Output, a terminal and an AI agent's answer. Before an export Kinetic encodes a moment of sound as a test; here that test took too long or couldn't be decoded, so nothing shows that the video's sound is right.",
  },
  "export.soundNotRead": {
    text: "The video's sound wasn't checked: it couldn't be read back from the file. Listen to the video before you use it",
    slot: "console",
    note: "Warning after an export that was saved, in Output, a terminal and an AI agent's answer. Kinetic decodes the finished file's sound once to compare it with what it mixed; here that failed or took too long. The video may be fine.",
  },
  "export.soundSilent": {
    text: "Nothing can be heard in the video, though it has a sound track. If that isn't meant, check the audio clips' files and volumes",
    slot: "console",
    note: "Warning after an export that was saved, in Output, a terminal and an AI agent's answer. Found by decoding the finished file: its sound is silent or far too quiet to hear.",
  },
  "export.soundUnlike": {
    text: "The video's sound isn't what was mixed in {count, plural, one {# place} other {# places}}, first at frame {frame, number}. Listen there, and export again if it is wrong",
    slot: "console",
    note: "Warning after an export that was saved, in Output, a terminal and an AI agent's answer. Found by decoding the finished file: sound is missing, late, on the wrong side or at the wrong level. {count} is how many stretches of the video, {frame} the project's frame where the first one starts.",
  },
  "export.codeNotSaved": {
    text: "A code file has changes that aren't saved, so no video or picture was made",
    slot: "console",
    note: "Why an export, or saving or copying a frame as a picture, didn't start: typing in the Code Editor couldn't be saved, and both are made from the saved files.",
  },
  "export.quit.title": {
    text: "Stop the export and quit?",
    slot: "confirm",
    note: "Title of the question when the user quits (or closes the window) while a video is being exported.",
  },
  "export.quit.body": {
    text: "The unfinished video won't be kept.",
    slot: "description",
    note: "Under 'Stop the export and quit?'. A video that was there before under the same name stays as it is.",
  },
  "export.quit.action": {
    text: "Stop and Quit",
    slot: "button",
    note: "Danger button of 'Stop the export and quit?'. Next to Keep Exporting.",
  },
  "export.quit.keep": {
    text: "Keep Exporting",
    slot: "button",
    note: "Safe button of 'Stop the export and quit?': the app stays open and the export goes on.",
  },
  "export.restart": {
    text: "Restart once the export is done",
    slot: "toast",
    note: "When the user asks to restart Kinetic (after changing a setting) while a video is being exported: nothing restarts.",
  },
} satisfies Record<string, StringEntry>;
