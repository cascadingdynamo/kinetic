/** Save Frame as Picture… and Copy Frame as Picture: the frame on screen as a PNG. Why it can't be
    had is mostly worded as for a video (export.ts). */
import type { StringEntry } from "../types.js";

export const savingFrame = {
  "command.file.saveFrame": {
    text: "Save Frame as Picture…",
    slot: "menu",
    note: "Command of the File menu: saves the frame the Preview shows as a PNG picture. It opens the system's save dialog.",
  },
  "command.file.saveFrame.does": {
    text: "Saves the current frame as a PNG",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Save Frame as Picture….",
  },
  "command.file.copyFrame": {
    text: "Copy Frame as Picture",
    slot: "menu",
    note: "Command of the File menu: puts the frame the Preview shows on the clipboard as a picture, to paste it in another app.",
  },
  "command.file.copyFrame.does": {
    text: "Copies the current frame to the clipboard",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Copy Frame as Picture.",
  },
  "frame.dialog.title": {
    text: "Save Frame as Picture",
    slot: "title",
    note: "Title of the system's save dialog that Save Frame as Picture… opens.",
  },
  "frame.running": {
    text: "Another frame is being saved or copied",
    slot: "description",
    note: "Why Save Frame as Picture… and Copy Frame as Picture can't run: only one frame is drawn at a time.",
  },
  "frame.done": {
    text: "Saved {name}",
    slot: "toast",
    note: "When a frame was saved as a picture. {name}: 'My Film frame 120.png'.",
  },
  "frame.done.clips": {
    text: "{count, plural, one {Saved {name}, but # clip couldn't be drawn} other {Saved {name}, but # clips couldn't be drawn}}",
    slot: "toast",
    note: "When a frame was saved, but some clips are a red box in it, because their code failed, or an image or font isn't set or can't be used. {name}: 'My Film frame 120.png'.",
  },
  "frame.copied": {
    text: "Frame copied",
    slot: "toast",
    note: "After Copy Frame as Picture, once the picture is on the clipboard.",
  },
  "frame.copied.clips": {
    text: "{count, plural, one {Frame copied, but # clip couldn't be drawn} other {Frame copied, but # clips couldn't be drawn}}",
    slot: "toast",
    note: "When a frame was copied, but some clips are a red box in it, because their code failed, or an image or font isn't set or can't be used.",
  },
  "frame.copyFailed": {
    text: "Couldn't copy the frame.",
    slot: "errorWhat",
    note: "Toast when Copy Frame as Picture failed for a reason Kinetic has no better words for: drawing it, or the system's clipboard. The next sentence says what to do.",
  },
  "frame.failed": {
    text: "The frame wasn't saved.",
    slot: "errorWhat",
    note: "Toast when Save Frame as Picture… failed for a reason Kinetic has no better words for. The next sentence says what to do.",
  },
  "frame.failed.fix": {
    text: "See why in Output.",
    slot: "errorFix",
    note: 'Follows "The frame wasn\'t saved." and "Couldn\'t copy the frame."',
  },
  "frame.gone": {
    text: "The picture was moved, changed or deleted.",
    slot: "errorWhat",
    note: "After Show in Folder, when the file isn't the saved frame any more. The next sentence says what to do.",
  },
  "frame.gone.fix": {
    text: "Save the frame again.",
    slot: "errorFix",
    note: 'Follows "The picture was moved, changed or deleted."',
  },
} satisfies Record<string, StringEntry>;
