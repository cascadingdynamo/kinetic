/** Exporting from the app: the questions around a running export. */
import type { StringEntry } from "../types.js";

export const exporting = {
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
