/** Exporting from the app: while it runs, when it is done and when it failed (the status bar and its
    popover, the toasts). */
import type { StringEntry } from "../types.js";

export const exportStatus = {
  "export.now": {
    text: "Exporting {name}",
    slot: "status",
    note: "Tooltip of the bar and percent in the status bar while a video is exported, the title of the small window it opens, and said once by a screen reader when the export starts. {name}: 'teaser.mp4'.",
  },
  "export.now.aria": {
    text: "Exporting {name}: {percent}%",
    slot: "aria",
    note: "Accessible name of the status bar's button while a video is exported. {name}: 'teaser.mp4', {percent}: 0 to 100.",
  },
  "export.left": {
    text: "About {min} min left",
    slot: "description",
    note: "Under the bar of a running export. {min}: minutes, a whole number from 1.",
  },
  "export.left.soon": {
    text: "Less than 1 min left",
    slot: "description",
    note: "Under the bar of a running export, in its last minute.",
  },
  "export.checking": {
    text: "Checking",
    slot: "description",
    note: "In place of the time left, once every frame is written: the finished file is being read back.",
  },
  "export.stop": {
    text: "Cancel Export",
    slot: "button",
    note: "Stops the running export. Nothing of the unfinished video is kept.",
  },
  "export.canceled": {
    text: "Export canceled",
    slot: "toast",
    note: "After the user canceled an export; no video was made.",
  },
  "export.stopped": {
    text: "Export stopped",
    slot: "toast",
    note: "When quitting stopped a running export and Kinetic then stayed open after all.",
  },
  "export.done": {
    text: "Exported {name}",
    slot: "toast",
    note: "When an export is done. {name}: 'teaser.mp4'.",
  },
  "export.done.beside": {
    text: "Exported as {name}: {asked} was taken",
    slot: "toast",
    note: "When an export is done but another file had taken its name meanwhile. {name}: the name it has, 'teaser 2.mp4'. {asked}: the name the user chose, 'teaser.mp4'.",
  },
  "export.done.flawed": {
    text: "Exported {name} with problems",
    slot: "toast",
    note: "When an export is done but the video isn't all it should be: clips couldn't be drawn, or frames or the sound aren't the project's. The small window says which. {name}: 'teaser.mp4'.",
  },
  "export.done.status": {
    text: "Exported {name}",
    slot: "status",
    note: "Tooltip and accessible name of the check mark in the status bar, and the title of the small window it opens. {name}: 'teaser.mp4'.",
  },
  "export.done.beside.status": {
    text: "Exported as {name}: {asked} was taken",
    slot: "status",
    note: "Like the tooltip 'Exported teaser.mp4', when another file had taken the name meanwhile. {name}: the name it has, 'teaser 2.mp4'. {asked}: the name the user chose, 'teaser.mp4'.",
  },
  "export.done.flawed.status": {
    text: "Exported {name} with problems",
    slot: "status",
    note: "Tooltip and accessible name of the warning mark in the status bar when a finished video isn't all it should be, and the title of the small window that says why. {name}: 'teaser.mp4'.",
  },
  "export.done.facts": {
    text: "Exported, {time}, {size}",
    slot: "description",
    note: "In the small window about a finished export, under the video's name. {time}: its length ('10 s'), {size}: the file's size ('7.6 MB').",
  },
  "export.done.facts.flawed": {
    text: "Exported with problems, {time}, {size}",
    slot: "description",
    note: "In place of 'Exported, 10 s, 7.6 MB' when the video isn't all it should be; the lines under it say why. {time}: its length, {size}: the file's size.",
  },
  "export.done.taken": {
    text: "The name {asked} was taken",
    slot: "notice",
    note: "In the small window about a finished export whose file has another name than the one the user chose. {asked}: 'teaser.mp4'.",
  },
  "export.done.clips": {
    text: "{count, plural, one {# clip couldn't be drawn} other {# clips couldn't be drawn}}",
    slot: "notice",
    note: "In the small window about a finished export: clips with a red box in their place in the video, because their code failed, or an image or font isn't set or can't be used.",
  },
  "export.done.frames": {
    text: "{count, plural, one {# frame doesn't match the project} other {# frames don't match the project}}",
    slot: "notice",
    note: "In the small window about a finished export: frames of the file that aren't as they were drawn.",
  },
  "export.done.frames.unchecked": {
    text: "The frames weren't compared with the project",
    slot: "description",
    note: "In the small window about a finished export, under its length and size: each frame of the file couldn't be compared with the one Kinetic drew, mostly because the video is long or large. A fact, not a problem.",
  },
  "export.done.sound.unchecked": {
    text: "The sound wasn't compared with the project",
    slot: "description",
    note: "In the small window about a finished export, under its length and size: the file's sound couldn't be read back. A fact, not a problem: the sound may be fine.",
  },
  "export.done.cut": {
    text: "The loudest parts of the sound were cut off at full level",
    slot: "description",
    note: "In the small window about a finished export, under its length and size: some samples of the project's sound were louder than a file can hold. Few enough to be told as a fact, not a problem.",
  },
  "export.done.loud": {
    text: "The sound is too loud and distorted",
    slot: "notice",
    note: "In the small window about a finished export: many samples of the project's sound were louder than a file can hold and were cut off, which is heard as distortion.",
  },
  "export.done.silent": {
    text: "Nothing can be heard in the video",
    slot: "notice",
    note: "In the small window about a finished export: the video has a sound track, but it is silent or far too quiet to hear, and the project's own sound isn't.",
  },
  "export.done.silent.same": {
    text: "Nothing can be heard, as in the project",
    slot: "description",
    note: "In the small window about a finished export, under its length and size: the video has a sound track that is silent, and so is the project's own sound. A fact, not a problem.",
  },
  "export.done.unlike": {
    text: "{count, plural, one {The sound doesn't match the project in # place} other {The sound doesn't match the project in # places}}",
    slot: "notice",
    note: "In the small window about a finished export: stretches of the video where the file's sound isn't the project's: missing, late, on the wrong side or at the wrong level.",
  },
  "export.done.broken": {
    text: "{count, plural, one {# audio clip goes silent partway: its file can't be read to the end} other {# audio clips go silent partway: their files can't be read to the end}}",
    slot: "notice",
    note: "In the small window about a finished export: audio clips that are silent in the video from some frame on.",
  },
  "export.done.more": {
    text: "More about this video is in Output",
    slot: "notice",
    note: "In the small window about a finished export, when Output has more, such as which audio clip goes silent and at which frame.",
  },
  "export.size.mb": {
    text: "{mb} MB",
    slot: "description",
    note: "A file's size in megabytes: '7.6 MB'.",
  },
  "export.size.gb": {
    text: "{gb} GB",
    slot: "description",
    note: "A file's size in gigabytes: '1.8 GB'.",
  },
  "export.show": {
    text: "Show in Folder",
    slot: "button",
    note: "Shows the finished video in the system's file manager.",
  },
  "export.play": {
    text: "Play Video",
    slot: "button",
    note: "Opens the finished video in the system's video player.",
  },
  "export.gone": {
    text: "The video was moved, changed or deleted.",
    slot: "errorWhat",
    note: "After Show in Folder or Play Video, when the file isn't the exported one any more. The next sentence says what to do.",
  },
  "export.gone.fix": {
    text: "Export it again.",
    slot: "errorFix",
    note: 'Follows "The video was moved, changed or deleted."',
  },
  "export.noPlayer": {
    text: "No app could open the video.",
    slot: "errorWhat",
    note: "After Play Video, when the system has no player for it. The next sentence says what to do.",
  },
  "export.noPlayer.fix": {
    text: "Show it in its folder instead.",
    slot: "errorFix",
    note: 'Follows "No app could open the video." Names what Show in Folder does.',
  },
  "export.failed": {
    text: "Couldn't export {name}.",
    slot: "errorWhat",
    note: "Toast when an export fails while it runs; the next sentence says what to do. {name}: 'teaser.mp4'.",
  },
  "export.failed.status": {
    text: "Couldn't export {name}",
    slot: "status",
    note: "Tooltip and accessible name of the warning mark in the status bar after an export failed, and the title of the small window it opens. {name}: 'teaser.mp4'.",
  },
  "export.again": {
    text: "Export Again…",
    slot: "button",
    note: "In the small window about a failed export: opens the Export Video dialog.",
  },
  "export.failed.space": {
    text: "The drive has too little space.",
    slot: "errorWhat",
    note: "Why a running export failed: the drive is full, or has only the 500 MB left that Kinetic keeps free. The next sentence says what to do.",
  },
  "export.failed.space.fix": {
    text: "Free up space, then export again.",
    slot: "errorFix",
    note: 'Follows "The drive has too little space."',
  },
  "export.failed.gone": {
    text: "The drive or folder is missing.",
    slot: "errorWhat",
    note: "Why a running export failed: the drive it wrote to was unplugged, or the video's folder was moved or deleted. The next sentence says what to do.",
  },
  "export.failed.gone.fix": {
    text: "Connect the drive again, or try another folder.",
    slot: "errorFix",
    note: 'Follows "The drive or folder is missing.", or alone "Couldn\'t export teaser.mp4."',
  },
  "export.failed.open": {
    text: "The video being replaced is open in another app or locked.",
    slot: "errorWhat",
    note: "Why a running export failed: the new video was ready, but the older one of that name can't be replaced while another app has it open or the system has it locked. The next sentence says what to do.",
  },
  "export.failed.open.fix": {
    text: "Close it if it's open, or try another name.",
    slot: "errorFix",
    note: 'Follows "The video being replaced is open in another app or locked.", or alone "Couldn\'t export teaser.mp4." \'It\' is the video that is there already.',
  },
  "export.failed.write": {
    text: "Kinetic couldn't save the video.",
    slot: "errorWhat",
    note: "Why a running export failed when it isn't known more exactly: the folder can't be written to any more, or the drive has a fault. The next sentence says what to do.",
  },
  "export.failed.write.fix": {
    text: "Close it if it's open, or try another folder.",
    slot: "errorFix",
    note: "Follows \"Kinetic couldn't save the video.\", or alone \"Couldn't export teaser.mp4.\" 'It' is the video that is there already.",
  },
  "export.failed.taken": {
    text: "Another file is in the way.",
    slot: "errorWhat",
    note: "Why a running export failed: a file it needs beside the video, or every name like the video's, is in use. The next sentence says what to do.",
  },
  "export.failed.taken.fix": {
    text: "Try another name.",
    slot: "errorFix",
    note: 'Follows "Another file is in the way."',
  },
  "export.failed.encoder": {
    text: "The video can't be made at this size.",
    slot: "errorWhat",
    note: "Why a running export failed: no encoder takes the project's width and height, or one of them is odd, which no MP4 can have. The next sentence says what to do.",
  },
  "export.failed.encoder.fix": {
    text: "Try a smaller size in even numbers.",
    slot: "errorFix",
    note: "Follows \"The video can't be made at this size.\" The size is the project's width and height.",
  },
  "export.failed.soundEncoder": {
    text: "This computer can't make the video's sound.",
    slot: "errorWhat",
    note: "Why a running export failed: neither the computer's own sound encoder nor Kinetic's passed a short test. The next sentence says what to do.",
  },
  "export.failed.soundEncoder.fix": {
    text: "Try again, or mute every audio track to export without sound.",
    slot: "errorFix",
    note: "Follows \"This computer can't make the video's sound.\", or alone \"Couldn't export teaser.mp4.\" The mute is each audio track's own button in the Timeline.",
  },
  "export.failed.sounds": {
    text: "The export can't use all of the project's sounds.",
    slot: "errorWhat",
    note: "Why a running export failed: sound files are gone, changed meanwhile, can't be played, or their drive doesn't answer. The next sentence says what to do.",
  },
  "export.failed.sounds.fix": {
    text: "See why in Output.",
    slot: "errorFix",
    note: "Follows \"The export can't use all of the project's sounds.\" Output names each sound and what helps.",
  },
  "export.failed.other": {
    text: "The export stopped.",
    slot: "errorWhat",
    note: "Why a running export failed, when Kinetic has no better words. The next sentence says what to do.",
  },
  "export.failed.other.fix": {
    text: "See why in Output.",
    slot: "errorFix",
    note: 'Follows "The export stopped."',
  },
} satisfies Record<string, StringEntry>;
