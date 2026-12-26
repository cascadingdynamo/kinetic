/** Importing files: the command, the drop, its progress and what went wrong. */
import type { StringEntry } from "../types.js";

export const importing = {
  "command.file.import": {
    text: "Import Files…",
    slot: "menu",
    note: "Command (Ctrl+I), item of the Add menus, the button in the Timeline's empty state and the History row: opens the system's file dialog and copies the chosen pictures, sounds and fonts into the project.",
  },
  "command.file.import.does": {
    text: "Copies pictures, sounds and fonts into the project",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Import Files….",
  },
  "command.file.find": {
    text: "Find File…",
    slot: "menu",
    note: "Command, in the command palette only while a file of the project is missing, the History row, and an item of the right-click menu of a missing file in the Assets panel: asks for the missing file in the system's file dialog. Other missing files that moved along with it are found too.",
  },
  "command.file.find.does": {
    text: "Asks for the missing file “{file}” in the file picker",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Find File…. {file}: the missing file chosen in the Assets panel, or else the project's first one, such as logo.png.",
  },
  "import.choose": {
    text: "Import Files",
    slot: "title",
    note: "Title of the system's file dialog that Import Files… opens.",
  },
  "import.find.title": {
    text: "Find “{file}”",
    slot: "title",
    note: "Title of the system's file dialog that Find File… opens (on a Mac, the line at its top). {file}: the missing file's name, such as logo.png.",
  },
  "import.replace.title": {
    text: "Replace “{file}”",
    slot: "title",
    note: "Title of the system's file dialog that Replace File… opens (on a Mac, the line at its top). {file}: the name of the asset's file now, such as logo.png.",
  },
  "import.drop.title": {
    text: "Import {count, plural, one {File} other {# Files}}",
    slot: "title",
    note: "Large overlay while files are dragged over the window with a project open. {count}: how many.",
  },
  "import.drop.announce": {
    text: "Release to import {count, plural, one {the file} other {# files}}.",
    slot: "description",
    note: "Read by screen readers while files are dragged over the window. {count}: how many.",
  },
  "import.drop.either": {
    text: "Release to import the file or open the folder.",
    slot: "description",
    note: "Read by screen readers while one item is dragged over the window and nothing tells yet whether it is a file or a project folder.",
  },
  "import.noPath.what": {
    text: "Couldn't find the file on disk.",
    slot: "errorWhat",
    note: "Error toast, first sentence: what was dropped on the window is no file on this computer, such as a picture dragged out of a web page.",
  },
  "import.noPath.fix": {
    text: "Save it as a file, then import that.",
    slot: "errorFix",
    note: "Follows “Couldn't find the file on disk.”",
  },
  "import.percent": {
    text: "Importing {percent}%",
    slot: "status",
    note: "Status bar while files are copied into the project. {percent}: how far it is, 0 to 100.",
  },
  "import.progress": {
    text: "Importing files",
    slot: "status",
    note: "Tooltip of “Importing 42%” in the status bar, and said once by a screen reader when it appears.",
  },
  "import.convertingPercent": {
    text: "Converting {percent}%",
    slot: "status",
    note: "Status bar in place of “Importing 42%” while HEIC photos are converted, before the files are copied. {percent}: how many of the files are done, 0 to 99.",
  },
  "import.converting": {
    text: "Converting HEIC photos",
    slot: "status",
    note: "Tooltip of “Converting 42%” in the status bar, and said once by a screen reader when it appears.",
  },
  "import.cancel": {
    text: "Cancel Import",
    slot: "aria",
    note: "Accessible name and tooltip of the × beside “Importing 42%” in the status bar. Nothing is added then.",
  },
  "import.stop": {
    text: "Cancel Import",
    slot: "button",
    note: "Beside “Importing 42%” in the small window the status bar opens while a video is exported too. Nothing is added then.",
  },
  "import.clipsAdded": {
    text: "Added {count, plural, other {# clips}}",
    slot: "status",
    note: "Said by a screen reader when imported files became clips on the Timeline; not shown. {count}: how many (2 or more).",
  },
  "import.done": {
    text: "Imported {count, plural, one {# file} other {# files}}",
    slot: "toast",
    note: "Toast after files were copied into the project without being placed on the Timeline. {count}: how many are new.",
  },
  "import.already": {
    text: "{count, plural, one {The file is} other {# files are}} in the project already",
    slot: "toast",
    note: "Toast after an import that added nothing, as the project has every file. {count}: how many.",
  },
  "import.found": {
    text: "{count, plural, one {# file found} other {# files found}}",
    slot: "toast",
    note: "Toast after Find File…. {count}: how many missing files are back, the one the user picked and those Kinetic found where they moved along with it.",
  },
  "import.replaced": {
    text: "“{file}” replaced",
    slot: "toast",
    note: "Toast after Replace File…: the asset has another file, and so has every clip that uses it. {file}: the name of the file it had, shortened when long.",
  },
  "import.canceled": {
    text: "Import canceled",
    slot: "toast",
    note: "Toast after the user canceled an import; nothing was added.",
  },
  "import.moving": {
    text: "{count, plural, one {# picture shows} other {# pictures show}} only the first frame",
    slot: "toast",
    note: "Warning toast after importing animated GIF or WebP files, which Kinetic shows as still pictures. {count}: how many.",
  },
  "import.failed.whatOne": {
    text: "Couldn't import {file}.",
    slot: "errorWhat",
    note: "Error toast, first sentence: one file couldn't be imported. {file}: its name, shortened when long. The next sentence says why or what to do.",
  },
  "import.failed.what": {
    text: "Couldn't import {count, plural, one {the file} other {# files}}.",
    slot: "errorWhat",
    note: "Error toast, first sentence: files couldn't be imported. {count}: how many. The next sentence says why or what to do.",
  },
  "import.find.failed": {
    text: "Couldn't use {file}.",
    slot: "errorWhat",
    note: "Error toast, first sentence: the file picked for a missing one (Find File…), or instead of one (Replace File…), can't take its place. {file}: the picked file's name, shortened when long. The next sentence says why or what to do.",
  },
  "import.otherKind.image": {
    text: "Choose a picture.",
    slot: "errorFix",
    note: "Follows “Couldn't use song.wav.”: the file to find or replace is a picture.",
  },
  "import.otherKind.audio": {
    text: "Choose a sound.",
    slot: "errorFix",
    note: "Follows “Couldn't use logo.png.”: the file to find or replace is a sound.",
  },
  "import.otherKind.font": {
    text: "Choose a font.",
    slot: "errorFix",
    note: "Follows “Couldn't use logo.png.”: the file to find or replace is a font.",
  },
  "import.mixed.fix": {
    text: "Output has the reason for each.",
    slot: "errorFix",
    note: "Follows “Couldn't import 3 files.” when they failed for different reasons. Output is the panel with that name.",
  },
  "import.other.fix": {
    text: "Output has the reason.",
    slot: "errorFix",
    note: "Follows “Couldn't import photo.jpg.” for a rare cause. Output is the panel with that name.",
  },
  "import.readOnly.fix": {
    text: "The project is read-only.",
    slot: "errorFix",
    note: "Follows “Couldn't import 3 files.”: the open project was made by a newer Kinetic, so it can't be changed.",
  },
  "import.closed.fix": {
    text: "The project was closed first.",
    slot: "errorFix",
    note: "Follows “Couldn't import 3 files.”: the user closed the project, or opened another, during the import.",
  },
  "import.folder.fix": {
    text: "It's a folder. Choose the files in it.",
    slot: "errorFix",
    note: "Follows “Couldn't import Photos.”: a folder was dropped together with files.",
  },
  "import.notFound.fix": {
    text: "The file is missing. Check its folder.",
    slot: "errorFix",
    note: "Follows “Couldn't import photo.jpg.”: it was moved, deleted or its drive pulled out.",
  },
  "import.unreadable.fix": {
    text: "Kinetic can't read the file. Check its permissions.",
    slot: "errorFix",
    note: "Follows “Couldn't import photo.jpg.”: the system refused to open or read it.",
  },
  "import.changed.fix": {
    text: "Another program was still writing. Try again.",
    slot: "errorFix",
    note: "Follows “Couldn't import photo.jpg.”: the file, or its copy in the project, changed during the import.",
  },
  "import.assetChanged.fix": {
    text: "An asset changed. Choose the file again.",
    slot: "errorFix",
    note: "An asset changed or disappeared during Find File or Replace File. The import or the first save failed and the change was rolled back.",
  },
  "import.assetChanged.retry": {
    text: "An asset changed. Choose “Retry Save” or undo the unsaved change.",
    slot: "errorFix",
    note: "An asset changed during a retry of Find File or Replace File. The change stays unsaved. Keep the command name “Retry Save”.",
  },
  "import.tooLarge.fix": {
    text: "The file is too large.",
    slot: "errorFix",
    note: "Follows “Couldn't import photo.png.”: a picture or font over 1 GB, or a file the project's drive can't hold.",
  },
  "import.damaged.fix": {
    text: "The file is damaged or incomplete.",
    slot: "errorFix",
    note: "Follows “Couldn't import photo.jpg.”: it is empty or its contents make no sense.",
  },
  "import.heic.fix": {
    text: "This computer can't read HEIC photos. Save it as JPEG.",
    slot: "errorFix",
    note: "Follows “Couldn't import IMG_1.heic.” HEIC is the iPhone's photo format, which only a Mac can convert.",
  },
  "import.svg.fix": {
    text: "Kinetic can't read SVG. Save it as PNG.",
    slot: "errorFix",
    note: "Follows “Couldn't import logo.svg.”",
  },
  "import.raw.fix": {
    text: "Kinetic can't read TIFF or camera raw. Save it as JPEG or PNG.",
    slot: "errorFix",
    note: "Follows “Couldn't import photo.tif.”",
  },
  "import.video.fix": {
    text: "Kinetic can't use video files yet.",
    slot: "errorFix",
    note: "Follows “Couldn't import clip.mp4.”",
  },
  "import.fontCollection.fix": {
    text: "It is a font collection. Choose a file with one font.",
    slot: "errorFix",
    note: "Follows “Couldn't import Helvetica.ttc.”",
  },
  "import.unreadableSound.fix": {
    text: "Kinetic can't read this sound. Save it as WAV or MP3.",
    slot: "errorFix",
    note: "Follows “Couldn't import song.aiff.”",
  },
  "import.unsupported.fix": {
    text: "Kinetic reads pictures, sounds and fonts.",
    slot: "errorFix",
    note: "Follows “Couldn't import notes.txt.”: a kind of file Kinetic can't use.",
  },
  "import.diskFull.fix": {
    text: "The disk is full. Free some space, then try again.",
    slot: "errorFix",
    note: "Follows “Couldn't import 3 files.”: how much is missing isn't known.",
  },
  "import.diskFull.fixGB": {
    text: "The disk is full. Free {gb} GB, then try again.",
    slot: "errorFix",
    note: "Follows “Couldn't import 3 files.” {gb}: how many gigabytes are missing, such as 1.2.",
  },
  "import.diskFull.fixMB": {
    text: "The disk is full. Free {mb} MB, then try again.",
    slot: "errorFix",
    note: "Follows “Couldn't import 3 files.” {mb}: how many megabytes are missing.",
  },
} as const satisfies Record<string, StringEntry>;
