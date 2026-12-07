import type { StringEntry } from "../types.js";

/** English strings, area: the Video section of Settings' Project tab (ui/settings/video.tsx). Merged with the other areas in ./index.ts. */
export const videoSettings = {
  "settings.video.size.title": {
    text: "Size",
    slot: "label",
    note: "Settings window, Project tab, Video section: row label of the video's width and height.",
  },
  "settings.video.fps.title": {
    text: "Frame Rate",
    slot: "label",
    note: "Settings window, Project tab, Video section: row label of the video's frames per second.",
  },
  "settings.video.length.title": {
    text: "Length",
    slot: "label",
    note: "Settings window, Project tab, Video section: row label of the video's length (how long the project plays and exports).",
  },
  "settings.video.length.description": {
    text: "The project ends where its final clip ends, on any track.",
    slot: "description",
    note: "Tooltip of the Length row (Video section): what Match Length to Final Clip does. The clip that ends latest in time sets the end, on any track (video or audio).",
  },
  "settings.video.length.fit": {
    text: "Match Length to Final Clip",
    slot: "label",
    note: "Settings, Video section, Length row: the first of two choices. The project's length follows its clips: it ends where the clip that ends latest in time ends, on any track. \"Final\" means latest in time, not the clip added most recently. Owner's wording; the default for new projects.",
  },
  "settings.video.length.set": {
    text: "Set a Length",
    slot: "label",
    note: "Settings, Video section, Length row: the second of two choices. The project is as long as the time typed in the box beside it, whatever its clips do (an exact length, a held ending).",
  },
  "settings.video.length.error": {
    text: "Not a length.",
    slot: "errorWhat",
    note: "Error tip under the Length box (Video section) when the typed text is not a time.",
  },
  "settings.video.length.fix": {
    text: "Type a time, like 12.5s or 0:12.15.",
    slot: "errorFix",
    note: "Second half of the error tip under the Length box: a length can be typed as seconds with an s (12.5s) or as minutes:seconds.frames (0:12.15); a bare number is read in the box's own unit.",
  },
  "settings.video.background.title": {
    text: "Background",
    slot: "label",
    note: "Settings window, Project tab, Video section: row label of the video's background color.",
  },
  "settings.video.width": {
    text: "Width",
    slot: "label",
    note: "Settings window, Project tab, Video section: accessible name of the first number box in the Size row, the video's width in pixels (not shown: the row's label Size is).",
  },
  "settings.video.height": {
    text: "Height",
    slot: "label",
    note: "Settings window, Project tab, Video section: accessible name of the second number box in the Size row, the video's height in pixels (not shown: the row's label Size is).",
  },
  "settings.video.unit.px": {
    text: "px",
    slot: "label",
    note: "Unit after the video's width and after its height in the Size row of the Video section: pixels. The owner chose px as the unit: keep it.",
  },
  "settings.video.unit.seconds": {
    text: "s",
    slot: "label",
    note: "Unit after the Length box (Video section) when it shows seconds: the abbreviation for seconds, lower case.",
  },
  "settings.video.unit.frames": {
    text: "fr",
    slot: "label",
    note: "Unit after the Length box (Video section) when the time format is frames: the abbreviation for frames, lower case.",
  },
  "settings.video.unit.fps": {
    text: "fps",
    slot: "label",
    note: "Unit after the number box in the Frame Rate row of the Video section: frames per second.",
  },
  "settings.video.size.error": {
    text: "Not a size.",
    slot: "errorWhat",
    note: "Error tip under a number box of the Size row (Video section) when the typed text is not a number of pixels.",
  },
  "settings.video.fps.error": {
    text: "Not a frame rate.",
    slot: "errorWhat",
    note: "Error tip under the Frame Rate box (Video section) when the typed text is not a number of frames per second.",
  },
  "settings.video.error.fix": {
    text: "Type a number from {min} to {max}.",
    slot: "errorFix",
    note: "Second half of the error tip under a Size or Frame Rate box (Video section): {min} and {max} are the smallest and largest value it takes (16 and 7680 pixels, 1 and 240 fps). A number outside them is brought inside, a size rounded up to an even number and a frame rate to a whole one, with no tip.",
  },
  "settings.video.size.value": {
    text: "{width} × {height} px",
    slot: "status",
    note: "The video's size in words, which Settings search finds in the Video section: {width} and {height} in pixels (1080 × 1920).",
  },
  "settings.video.fps.value": {
    text: "{fps, number} fps",
    slot: "status",
    note: "The video's frame rate in words, which Settings search finds in the Video section: {fps} frames per second.",
  },
  "settings.video.duration.value": {
    text: "{frames, plural, one {# frame} other {# frames}} ({time})",
    slot: "status",
    note: "The video's length, read-only in the Video section: {frames} is the number of frames, {time} the same as a time in the user's time format (15.00s or 00:00:15:00).",
  },
  "settings.video.duration.alone": {
    text: "{frames, plural, one {# frame} other {# frames}}",
    slot: "status",
    note: "The video's length, read-only in the Video section, when the user's time format is frames (a time would only repeat the count): {frames} is the number of frames.",
  },
} as const satisfies Record<string, StringEntry>;
